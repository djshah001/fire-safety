import type { Request, Response } from 'express';
import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { env } from '../../config/env.js';
import { notificationDeliveries, purchaseOrderDispatches } from '../../infrastructure/database/schema/index.js';
import { errorHandler } from '../../core/http/errorHandler.js';
import { createPlatformRouter } from './platform.routes.js';
import { platformRepository } from './platform.repository.js';
import { platformService } from './platform.service.js';
import {
  constantTimeEquals,
  createVerifyMessagingWebhook,
  resolveWebhookSecret,
  type WebhookSecretConfig,
} from './webhookAuth.js';

const SECRET = 'a'.repeat(32);

function run(
  config: WebhookSecretConfig,
  headers: Record<string, string>,
  provider = 'msg91',
  token?: string,
) {
  const middleware = createVerifyMessagingWebhook(() => config);
  const req = {
    params: token ? { provider, token } : { provider },
    get: (name: string) => headers[name.toLowerCase()],
  } as unknown as Request;
  const json = vi.fn();
  const res = { status: vi.fn().mockReturnThis(), json } as unknown as Response;
  const next = vi.fn();
  middleware(req, res, next);
  return { res, next, json };
}

describe('messaging webhook authentication', () => {
  it('rejects every call (503) when no secret is configured', () => {
    const { res, next } = run({}, { 'x-webhook-secret': SECRET });
    expect(res.status).toHaveBeenCalledWith(503);
    expect(next).not.toHaveBeenCalled();
  });

  it('rejects missing and wrong credentials (401) and accepts header, bearer, or URL path token', () => {
    const config = { MESSAGING_WEBHOOK_SECRET_MSG91: SECRET };
    expect(run(config, {}).res.status).toHaveBeenCalledWith(401);
    expect(run(config, { 'x-webhook-secret': 'b'.repeat(32) }).res.status).toHaveBeenCalledWith(401);
    expect(run(config, { 'x-webhook-secret': SECRET }).next).toHaveBeenCalledOnce();
    expect(run(config, { authorization: `Bearer ${SECRET}` }).next).toHaveBeenCalledOnce();
    expect(run(config, {}, 'msg91', SECRET).next).toHaveBeenCalledOnce();
  });

  it('does not let one provider secret authenticate another provider', () => {
    const config = { MESSAGING_WEBHOOK_SECRET_MSG91: SECRET };
    expect(run(config, { 'x-webhook-secret': SECRET }, 'other').res.status).toHaveBeenCalledWith(503);
  });

  it('ignores secrets shorter than 32 characters and compares in constant time', () => {
    expect(resolveWebhookSecret('msg91', { MESSAGING_WEBHOOK_SECRET: 'x'.repeat(31) })).toBeUndefined();
    expect(constantTimeEquals('x', 'xx')).toBe(false);
    expect(constantTimeEquals(SECRET, SECRET)).toBe(true);
  });

  it('webhook route rejects invalid/unconfigured secret without invoking platformService and calls handler when valid', async () => {
    const recordSpy = vi
      .spyOn(platformService, 'handleMessagingWebhook')
      .mockResolvedValue({ matched: true, updatedDeliveries: 1, updatedDispatches: 0 });
    const app = express();
    app.use(express.json());
    app.use('/api/v1', createPlatformRouter());
    app.use(errorHandler);

    const prevGeneric = env.MESSAGING_WEBHOOK_SECRET;
    const prevMsg91 = env.MESSAGING_WEBHOOK_SECRET_MSG91;
    try {
      (env as Record<string, unknown>).MESSAGING_WEBHOOK_SECRET = undefined;
      (env as Record<string, unknown>).MESSAGING_WEBHOOK_SECRET_MSG91 = undefined;
      const res503 = await request(app)
        .post('/api/v1/webhooks/messaging/msg91')
        .set('x-webhook-secret', SECRET)
        .send({ messageId: 'm1', status: 'delivered' });
      expect(res503.status).toBe(503);
      expect(recordSpy).not.toHaveBeenCalled();

      (env as Record<string, unknown>).MESSAGING_WEBHOOK_SECRET_MSG91 = SECRET;
      const res401 = await request(app)
        .post('/api/v1/webhooks/messaging/msg91')
        .set('x-webhook-secret', 'wrong'.padEnd(32, 'x'))
        .send({ messageId: 'm1', status: 'delivered' });
      expect(res401.status).toBe(401);
      expect(recordSpy).not.toHaveBeenCalled();

      const res200Header = await request(app)
        .post('/api/v1/webhooks/messaging/msg91')
        .set('x-webhook-secret', SECRET)
        .send({ messageId: 'm1', status: 'delivered' });
      expect(res200Header.status).toBe(200);
      expect(recordSpy).toHaveBeenCalledTimes(1);

      const res200PathToken = await request(app)
        .post(`/api/v1/webhooks/messaging/msg91/${SECRET}`)
        .send({ messageId: 'm2', status: 'delivered' });
      expect(res200PathToken.status).toBe(200);
      expect(recordSpy).toHaveBeenCalledTimes(2);
    } finally {
      (env as Record<string, unknown>).MESSAGING_WEBHOOK_SECRET = prevGeneric;
      (env as Record<string, unknown>).MESSAGING_WEBHOOK_SECRET_MSG91 = prevMsg91;
      recordSpy.mockRestore();
    }
  });

  it('enforces monotonic webhook delivery status transitions in repository', async () => {
    const state = {
      deliveries: [
        { id: 'd1', provider: 'msg91', providerMessageId: 'msg-1', status: 'sent' as string },
      ],
      dispatches: [
        {
          id: 'disp-1',
          companyId: 'c1',
          purchaseOrderId: 'po-1',
          provider: 'msg91',
          providerMessageId: 'msg-1',
          status: 'sent' as string,
        },
      ],
      audits: [] as Array<Record<string, unknown>>,
    };

    const inspectSqlTokens = (node: unknown, out: string[] = []): string[] => {
      if (node == null) return out;
      if (typeof node === 'string' || typeof node === 'number') {
        out.push(String(node));
      } else if (Array.isArray(node)) {
        for (const item of node) inspectSqlTokens(item, out);
      } else if (typeof node === 'object') {
        const obj = node as Record<string, unknown>;
        if ('value' in obj && (typeof obj.value === 'string' || Array.isArray(obj.value))) {
          inspectSqlTokens(obj.value, out);
        }
        if ('queryChunks' in obj) inspectSqlTokens(obj.queryChunks, out);
      }
      return out;
    };

    const mockExecutor = {
      transaction: async <T>(cb: (tx: unknown) => Promise<T>): Promise<T> => {
        const tx = {
          update: (table: unknown) => ({
            set: (vals: Record<string, unknown>) => ({
              where: (cond: unknown) => ({
                returning: async () => {
                  const tokens = inspectSqlTokens(cond);
                  const blockedDelivered = tokens.includes('delivered');
                  const blockedFailed = tokens.includes('failed');
                  if (table === notificationDeliveries) {
                    const row = state.deliveries[0]!;
                    if ((blockedDelivered && row.status === 'delivered') || (blockedFailed && row.status === 'failed')) {
                      return [];
                    }
                    row.status = String(vals.status);
                    return [{ id: row.id }];
                  }
                  if (table === purchaseOrderDispatches) {
                    const row = state.dispatches[0]!;
                    if ((blockedDelivered && row.status === 'delivered') || (blockedFailed && row.status === 'failed')) {
                      return [];
                    }
                    row.status = String(vals.status);
                    return [{ id: row.id, companyId: row.companyId, purchaseOrderId: row.purchaseOrderId }];
                  }
                  return [];
                },
              }),
            }),
          }),
          insert: () => ({
            values: async (val: Record<string, unknown>) => {
              state.audits.push(val);
              return [];
            },
          }),
        };
        return cb(tx);
      },
    };

    // 1. sent -> delivered succeeds
    const r1 = await platformRepository.recordMessagingWebhook(
      'msg91',
      { messageId: 'msg-1', status: 'delivered' },
      { status: 'delivered' },
      mockExecutor as never,
    );
    expect(r1).toMatchObject({ matched: true, updatedDeliveries: 1, updatedDispatches: 1 });
    expect(state.deliveries[0]!.status).toBe('delivered');

    // 2. delivered -> delivered is idempotent (does not regress or error)
    const r2 = await platformRepository.recordMessagingWebhook(
      'msg91',
      { messageId: 'msg-1', status: 'delivered' },
      { status: 'delivered' },
      mockExecutor as never,
    );
    expect(r2).toMatchObject({ matched: false, updatedDeliveries: 0, updatedDispatches: 0 });
    expect(state.deliveries[0]!.status).toBe('delivered');

    // 3. delivered cannot regress to sent or failed
    await platformRepository.recordMessagingWebhook(
      'msg91',
      { messageId: 'msg-1', status: 'sent' },
      { status: 'sent' },
      mockExecutor as never,
    );
    await platformRepository.recordMessagingWebhook(
      'msg91',
      { messageId: 'msg-1', status: 'failed' },
      { status: 'failed' },
      mockExecutor as never,
    );
    expect(state.deliveries[0]!.status).toBe('delivered');
    expect(state.dispatches[0]!.status).toBe('delivered');

    // 4. failed cannot regress to sent
    state.deliveries[0]!.status = 'failed';
    state.dispatches[0]!.status = 'failed';
    await platformRepository.recordMessagingWebhook(
      'msg91',
      { messageId: 'msg-1', status: 'sent' },
      { status: 'sent' },
      mockExecutor as never,
    );
    expect(state.deliveries[0]!.status).toBe('failed');
    expect(state.dispatches[0]!.status).toBe('failed');
  });
});
