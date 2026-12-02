import { Router, type NextFunction, type Request, type Response } from 'express';
import { getRequestId } from '../../core/http/requestContext.js';
import { getPrincipal } from '../auth/auth.types.js';
import {
  requireAuthentication,
  requireCsrf,
  requirePermission,
  resolveOptionalPrincipal,
} from '../auth/auth.middleware.js';
import { quotationBulkMarkupSchema, quotationParamsSchema } from '../engineering/quotation.schemas.js';
import { quotationService } from '../engineering/quotation.service.js';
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

  // Public/session-aware instance bootstrap (must remain outside requireAuthentication)
  router.get('/platform/bootstrap', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const principal = await resolveOptionalPrincipal(req, res);
      const result = await platformService.getBootstrap(principal);
      sendData(req, res, result);
    } catch (err) {
      next(err);
    }
  });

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

  router.get('/quotations/:revisionId', requirePermission('engineering.quotation.read'), async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { revisionId } = quotationParamsSchema.pick({ revisionId: true }).parse(req.params);
      sendData(req, res, await quotationService.getRevisionDetail(getPrincipal(req), revisionId));
    } catch (err) {
      next(err);
    }
  });

  router.patch('/quotations/:revisionId/bulk-markup', requireCsrf, requirePermission('engineering.quotation.write'), async (req: Request, res: Response, next: NextFunction) => {
    try {
      const principal = getPrincipal(req);
      const { revisionId } = quotationParamsSchema.pick({ revisionId: true }).parse(req.params);
      const jobId = await quotationService.resolveJobIdForRevision(principal, revisionId);
      const result = await quotationService.bulkMarkup(
        principal,
        jobId,
        revisionId,
        quotationBulkMarkupSchema.parse(req.body),
        getRequestId(req),
      );
      sendData(req, res, result);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
