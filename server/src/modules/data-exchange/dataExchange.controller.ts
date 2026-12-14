import { readFile, rm } from 'node:fs/promises';
import type { Request, Response } from 'express';
import { AppError } from '../../core/errors/appError.js';
import { getRequestId } from '../../core/http/requestContext.js';
import { sendData } from '../../core/http/response.js';
import { getPrincipal } from '../auth/auth.types.js';
import { XLSX_MIME_TYPE, importQuerySchema, moduleParamsSchema } from './dataExchange.schema.js';
import { dataExchangeService } from './dataExchange.service.js';

export const dataExchangeController = {
  async downloadTemplate(request: Request, response: Response) {
    const { module } = moduleParamsSchema.parse(request.params);
    const { buffer, fileName } = await dataExchangeService.getTemplate(
      getPrincipal(request),
      module,
    );
    response
      .status(200)
      .setHeader('Content-Type', XLSX_MIME_TYPE)
      .setHeader('Content-Disposition', `attachment; filename="${fileName}"`)
      .send(buffer);
  },

  async importWorkbook(request: Request, response: Response) {
    const { module } = moduleParamsSchema.parse(request.params);
    const { dryRun, confirmAdminGrant } = importQuerySchema.parse(request.query);
    if (!request.file) {
      throw new AppError('VALIDATION_ERROR', 'Choose an .xlsx workbook to upload.', 422);
    }

    try {
      const buffer = await readFile(request.file.path);
      const stagedFile = { ...request.file, buffer };
      if (dryRun) {
        const result = await dataExchangeService.dryRunImport(
          getPrincipal(request),
          module,
          stagedFile,
          { confirmAdminGrant },
        );
        sendData(request, response, result);
        return;
      }

      const result = await dataExchangeService.commitImport(
        getPrincipal(request),
        module,
        stagedFile,
        getRequestId(request),
        { confirmAdminGrant },
      );
      sendData(request, response, result);
    } finally {
      await rm(request.file.path, { force: true }).catch(() => undefined);
    }
  },

  async downloadErrorReport(request: Request, response: Response) {
    const { module } = moduleParamsSchema.parse(request.params);
    const { confirmAdminGrant } = importQuerySchema.parse(request.query);
    if (!request.file) {
      throw new AppError('VALIDATION_ERROR', 'Re-upload the .xlsx workbook to generate the error report.', 422);
    }
    try {
      const buffer = await readFile(request.file.path);
      const { buffer: reportBuf, fileName } = await dataExchangeService.generateErrorReport(
        getPrincipal(request),
        module,
        { ...request.file, buffer },
        { confirmAdminGrant },
      );
      response
        .status(200)
        .setHeader('Content-Type', XLSX_MIME_TYPE)
        .setHeader('Content-Disposition', `attachment; filename="${fileName}"`)
        .setHeader('X-Content-Type-Options', 'nosniff')
        .setHeader('Cache-Control', 'private, no-store')
        .send(reportBuf);
    } finally {
      await rm(request.file.path, { force: true }).catch(() => undefined);
    }
  },

  async exportData(request: Request, response: Response) {
    const { module } = moduleParamsSchema.parse(request.params);
    await dataExchangeService.exportData(
      getPrincipal(request),
      module,
      request.query,
      response,
      getRequestId(request),
    );
  },
};
