import { inspect } from 'node:util';
import { MessageChannel, Worker } from 'node:worker_threads';
import { AppError } from '../../../core/errors/appError.js';
import { logger } from '../../../core/logger/logger.js';
import {
  BOQ_EXCEL_WORKER_PROTOCOL,
  type WorkerExtractedRow,
  type WorkerParseRequest,
  type WorkerParseResponse,
  type WorkerResponse,
} from './boqImport.types.js';
import {
  WorkerParseError,
  detectHeaderAndColumnMapping,
  extractBoqRowsFromGrid,
  extractExcelCellDisplayText,
  parseSanitizedWorkbookBuffer,
} from './excel-worker.thread.js';
import { prepareSanitizedWorkbookBuffer } from './zip-prescan.js';

export type {
  WorkerExtractedRow,
  WorkerParseRequest,
  WorkerParseResponse,
  WorkerResponse,
};
export {
  detectHeaderAndColumnMapping,
  extractBoqRowsFromGrid,
  extractExcelCellDisplayText,
};

const WORKER_TIMEOUT_MS = 15_000;
const WORKER_MAX_OLD_SPACE_MB = 256;

/**
 * Main-thread helper that sanitizes `filePath` (when `buffer` is omitted) and
 * delegates parsing to the pure `parseSanitizedWorkbookBuffer` implementation.
 */
export async function parseWorkbookDirect(
  request: WorkerParseRequest,
): Promise<WorkerParseResponse> {
  const sanitizedBuffer = request.buffer
    ? Buffer.from(request.buffer)
    : request.filePath
      ? await prepareSanitizedWorkbookBuffer(request.filePath)
      : (() => {
          throw new AppError(
            'INTERNAL_ERROR',
            'Workbook source buffer or filePath is missing.',
            500,
          );
        })();

  try {
    return await parseSanitizedWorkbookBuffer({
      ...request,
      buffer: sanitizedBuffer,
    });
  } catch (err) {
    if (err instanceof WorkerParseError) {
      throw new AppError(err.code, err.message, err.statusCode);
    }
    throw err;
  }
}

function getWorkerEntryUrl(): { workerUrl: URL; workerExecArgv?: string[] } {
  const isTypeScriptRuntime = import.meta.url.endsWith('.ts');
  const workerFile = isTypeScriptRuntime
    ? './excel-worker.thread.ts'
    : './excel-worker.thread.js';
  const workerUrl = new URL(workerFile, import.meta.url);

  if (!isTypeScriptRuntime) {
    return { workerUrl, workerExecArgv: [] };
  }

  // If the host process (e.g. `tsx watch` / `tsx`) ALREADY loaded tsx in `process.execArgv`,
  // inherit the host's loader flags (minus debug/watch flags) instead of double-registering `--import tsx`.
  const hostAlreadyHasTsx = process.execArgv.some((arg) => /tsx/i.test(arg));
  if (hostAlreadyHasTsx) {
    const cleaned: string[] = [];
    for (let i = 0; i < process.execArgv.length; i += 1) {
      const flag = process.execArgv[i]!;
      if (
        flag === '--watch' ||
        flag.startsWith('--watch-') ||
        flag === '--inspect' ||
        flag.startsWith('--inspect=') ||
        flag.startsWith('--inspect-brk')
      ) {
        continue;
      }
      cleaned.push(flag);
    }
    return { workerUrl, workerExecArgv: cleaned };
  }

  // Otherwise (e.g. Vitest running `.ts` without tsx in process.execArgv), register tsx explicitly
  let tsxSpecifier = 'tsx';
  try {
    tsxSpecifier = import.meta.resolve('tsx');
  } catch {
    tsxSpecifier = 'tsx';
  }
  return { workerUrl, workerExecArgv: ['--import', tsxSpecifier] };
}

function isProtocolWorkerMessage(msg: unknown): msg is WorkerResponse {
  return (
    Boolean(msg) &&
    typeof msg === 'object' &&
    (msg as { protocol?: unknown }).protocol === BOQ_EXCEL_WORKER_PROTOCOL &&
    typeof (msg as { ok?: unknown }).ok === 'boolean'
  );
}

/**
 * Executes workbook parsing inside an isolated Node `worker_threads` Worker running
 * the pure standalone `excel-worker.thread` module (ZERO dotenv/logger/env/DB imports)
 * using a dedicated `MessageChannel` reply port (completely immune to loader/tsx noise
 * on `parentPort`), with `maxOldGenerationSizeMb: 256` heap limit and a 15-second timeout.
 */
export async function parseBoqWorkbookInWorker(
  request: WorkerParseRequest,
  timeoutMs = WORKER_TIMEOUT_MS,
): Promise<WorkerParseResponse> {
  let sanitizedBuffer: Buffer;
  if (request.buffer) {
    sanitizedBuffer = Buffer.from(request.buffer);
  } else if (request.filePath) {
    sanitizedBuffer = await prepareSanitizedWorkbookBuffer(request.filePath);
  } else {
    throw new AppError(
      'INTERNAL_ERROR',
      'Workbook source buffer or filePath is missing.',
      500,
    );
  }

  const { workerUrl, workerExecArgv } = getWorkerEntryUrl();

  return await new Promise<WorkerParseResponse>((resolve, reject) => {
    let settled = false;
    const { port1: replyPortMain, port2: replyPortWorker } = new MessageChannel();

    const worker = new Worker(workerUrl, {
      workerData: {
        ...request,
        buffer: sanitizedBuffer,
        replyPort: replyPortWorker,
      },
      transferList: [replyPortWorker],
      execArgv: workerExecArgv,
      resourceLimits: {
        maxOldGenerationSizeMb: WORKER_MAX_OLD_SPACE_MB,
      },
    });

    const cleanup = () => {
      clearTimeout(timer);
      replyPortMain.removeAllListeners();
      replyPortMain.close();
      void worker.terminate().catch(() => undefined);
    };

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      const workerMessage = `Workbook parsing exceeded the ${timeoutMs}ms timeout and was terminated.`;
      logger.error(
        {
          filePath: request.filePath,
          timeoutMs,
          workerUrl: workerUrl.href,
          workerMessage,
          workerStack: '',
          workerCode: 'EXCEL_PARSE_TIMEOUT',
          workerRaw: workerMessage,
          exitCode: null,
        },
        'BOQ Excel parser worker timed out and was terminated',
      );
      cleanup();
      reject(
        new AppError(
          'EXCEL_PARSE_TIMEOUT',
          'Workbook parsing exceeded the 15-second safety timeout. Simplify or split the workbook and retry.',
          422,
        ),
      );
    }, timeoutMs);

    const handleProtocolMessage = (msg: unknown) => {
      if (settled) return;

      // Ignore unrelated runtime/loader control messages (e.g. tsx watch dependency events)
      if (!isProtocolWorkerMessage(msg)) {
        logger.debug(
          {
            filePath: request.filePath,
            workerUrl: workerUrl.href,
            ignoredMessage: inspect(msg, { depth: 3 }),
          },
          'Ignored non-protocol message from BOQ Excel worker thread',
        );
        return;
      }

      settled = true;
      cleanup();

      if (msg.ok) {
        resolve(msg.result);
        return;
      }

      const errDetails = msg.error;
      const statusCode =
        Number.isInteger(errDetails?.statusCode) &&
        errDetails.statusCode >= 400 &&
        errDetails.statusCode <= 599
          ? errDetails.statusCode
          : 500;
      const workerMessage = String(
        errDetails?.message || errDetails?.name || 'Internal Excel parser error.',
      );
      const workerCode = String(
        errDetails?.code || (statusCode >= 500 ? 'EXCEL_WORKER_INTERNAL_ERROR' : 'VALIDATION_ERROR'),
      );

      logger.error(
        {
          filePath: request.filePath,
          workerUrl: workerUrl.href,
          statusCode,
          workerMessage,
          workerStack: String(errDetails?.stack ?? ''),
          workerCode,
          workerRaw: String(errDetails?.raw || inspect(msg, { depth: 4 })),
          exitCode: null,
        },
        'BOQ Excel parser worker failed to parse workbook',
      );

      reject(
        new AppError(
          statusCode >= 500 ? 'EXCEL_WORKER_INTERNAL_ERROR' : workerCode,
          statusCode >= 500
            ? 'Internal Excel parser error while processing the workbook.'
            : workerMessage,
          statusCode,
        ),
      );
    };

    // Listen on our dedicated MessageChannel (immune to tsx/loader parentPort noise)
    replyPortMain.on('message', handleProtocolMessage);
    // Also listen on worker.on('message') as a protocol-checked fallback
    worker.on('message', handleProtocolMessage);

    worker.on('error', (err) => {
      if (settled) return;
      settled = true;
      cleanup();

      const workerMessage =
        err instanceof Error
          ? String(err.message || err.name || 'Worker error')
          : String(err);
      const workerStack = err instanceof Error ? String(err.stack ?? '') : '';
      const workerCode =
        err && typeof err === 'object' && 'code' in err
          ? String((err as { code?: unknown }).code ?? 'EXCEL_WORKER_INTERNAL_ERROR')
          : 'EXCEL_WORKER_INTERNAL_ERROR';
      const workerRaw = inspect(err, { depth: 4 });

      logger.error(
        {
          filePath: request.filePath,
          workerUrl: workerUrl.href,
          workerExecArgv,
          workerMessage,
          workerStack,
          workerCode,
          workerRaw,
          exitCode: null,
        },
        'BOQ Excel parser worker thread emitted runtime error',
      );
      reject(
        new AppError(
          'EXCEL_WORKER_INTERNAL_ERROR',
          'Internal Excel parser worker failed to execute.',
          500,
        ),
      );
    });

    worker.on('exit', (exitCode) => {
      if (settled) return;
      settled = true;
      cleanup();

      const workerMessage = `Worker exited unexpectedly with exitCode=${exitCode}`;
      logger.error(
        {
          filePath: request.filePath,
          workerUrl: workerUrl.href,
          workerExecArgv,
          workerMessage,
          workerStack: '',
          workerCode: 'EXCEL_WORKER_INTERNAL_ERROR',
          workerRaw: workerMessage,
          exitCode,
        },
        'BOQ Excel parser worker exited before returning a result',
      );
      reject(
        new AppError(
          'EXCEL_WORKER_INTERNAL_ERROR',
          'Internal Excel parser worker exited unexpectedly.',
          500,
        ),
      );
    });
  });
}
