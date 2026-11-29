import { Router, type NextFunction, type Request, type Response } from 'express';
import { getPrincipal } from '../auth/auth.types.js';
import { requireAuthentication } from '../auth/auth.middleware.js';
import { sendData } from '../../core/http/response.js';
import {
  approvalsQuerySchema,
  messagingWebhookBodySchema,
  messagingWebhookParamsSchema,
  searchQuerySchema,
} from './platform.schemas.js';
import { platformService } from './platform.service.js';

export function createPlatformRouter() {
  const router = Router();

  // Messaging provider delivery webhook (exempt from session auth)
  router.post(
    '/webhooks/messaging/:provider',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const { provider } = messagingWebhookParamsSchema.parse(req.params);
        const body = messagingWebhookBodySchema.parse(req.body ?? {});
        const result = await platformService.handleMessagingWebhook(
          provider,
          body,
          (req.body ?? {}) as Record<string, unknown>,
        );
        sendData(req, res, { accepted: true, provider, ...result });
      } catch (err) {
        next(err);
      }
    },
  );

  router.use(requireAuthentication);

  router.get('/search', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { q, types } = searchQuerySchema.parse(req.query);
      const result = await platformService.search(getPrincipal(req), q, types);
      sendData(req, res, result);
    } catch (err) {
      next(err);
    }
  });

  router.get('/approvals/pending', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { module, limit } = approvalsQuerySchema.parse(req.query);
      const result = await platformService.listPendingApprovals(
        getPrincipal(req),
        module,
        limit,
      );
      sendData(req, res, result);
    } catch (err) {
      next(err);
    }
  });

  router.get('/dashboard/summary', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await platformService.getDashboardSummary(getPrincipal(req));
      sendData(req, res, result);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
