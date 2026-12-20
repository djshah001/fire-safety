import { createHash } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { AppError } from '../../core/errors/appError.js';
import type { DatabaseExecutor } from '../../infrastructure/database/db.js';
import { idempotencyRecords } from '../../infrastructure/database/schema/index.js';

const DEFAULT_IDEMPOTENCY_TTL_DAYS = 7;

function sortKeysRecursively(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortKeysRecursively);
  }
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, entry]) => entry !== undefined)
      .sort(([left], [right]) => left.localeCompare(right));
    return Object.fromEntries(entries.map(([key, entry]) => [key, sortKeysRecursively(entry)]));
  }
  return value;
}

export function hashIdempotencyPayload(payload: unknown): string {
  return createHash('sha256')
    .update(JSON.stringify(sortKeysRecursively(payload)))
    .digest('hex');
}

export async function executeWithIdempotency<TBody extends Record<string, unknown>>(params: {
  tx: DatabaseExecutor;
  companyId: string;
  actorUserId: string;
  action: string;
  idempotencyKey: string;
  payloadHash: string;
  ttlDays?: number;
  statusCode?: number;
  run: () => Promise<TBody>;
}): Promise<{ replayed: boolean; statusCode: number; body: TBody }> {
  const {
    tx,
    companyId,
    actorUserId,
    action,
    idempotencyKey,
    payloadHash,
    ttlDays = DEFAULT_IDEMPOTENCY_TTL_DAYS,
    statusCode = 200,
    run,
  } = params;

  const trimmedKey = idempotencyKey.trim();
  if (!trimmedKey || trimmedKey.length > 100) {
    throw new AppError(
      'VALIDATION_ERROR',
      'idempotencyKey must be between 1 and 100 characters.',
      422,
    );
  }

  const now = new Date();
  const expiresAt = new Date(now.getTime() + ttlDays * 24 * 60 * 60 * 1_000);

  const tryReserve = async () => {
    const [inserted] = await tx
      .insert(idempotencyRecords)
      .values({
        companyId,
        actorUserId,
        action,
        idempotencyKey: trimmedKey,
        payloadHash,
        expiresAt,
      })
      .onConflictDoNothing()
      .returning();
    return inserted ?? null;
  };

  let reservation = await tryReserve();
  if (!reservation) {
    const [existing] = await tx
      .select()
      .from(idempotencyRecords)
      .where(
        and(
          eq(idempotencyRecords.companyId, companyId),
          eq(idempotencyRecords.action, action),
          eq(idempotencyRecords.idempotencyKey, trimmedKey),
        ),
      )
      .limit(1);

    if (existing && existing.expiresAt.getTime() <= now.getTime()) {
      await tx
        .delete(idempotencyRecords)
        .where(eq(idempotencyRecords.id, existing.id));
      reservation = await tryReserve();
    }

    if (!reservation) {
      if (!existing || existing.payloadHash !== payloadHash) {
        throw new AppError(
          'IDEMPOTENCY_CONFLICT',
          'This idempotencyKey was already used with a different request payload.',
          409,
        );
      }
      if (!existing.responseBody || existing.responseStatus === null) {
        throw new AppError(
          'IDEMPOTENCY_CONFLICT',
          'A matching request is already in progress. Retry shortly.',
          409,
        );
      }
      return {
        replayed: true,
        statusCode: existing.responseStatus,
        body: existing.responseBody as TBody,
      };
    }
  }

  const body = await run();
  await tx
    .update(idempotencyRecords)
    .set({
      responseStatus: statusCode,
      responseBody: body,
    })
    .where(eq(idempotencyRecords.id, reservation.id));

  return {
    replayed: false,
    statusCode,
    body,
  };
}
