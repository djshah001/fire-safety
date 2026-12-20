import { Router, type NextFunction, type Request, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { getPrincipal } from '../auth/auth.types.js';
import {
  requireAuthentication,
  requireCsrf,
  resolveOptionalPrincipal,
} from '../auth/auth.middleware.js';
import { getRequestId } from '../../core/http/requestContext.js';
import { sendData } from '../../core/http/response.js';
import { sendPrivateFile } from '../../infrastructure/storage/localFileStorage.js';
import { getPublicUploadPolicy } from '../../infrastructure/storage/uploads.config.js';
import {
  approvalsQuerySchema,
  dualApprovalDecisionBodySchema,
  dualApprovalParamsSchema,
  dualApprovalsQuerySchema,
  messagingWebhookBodySchema,
  messagingWebhookParamsSchema,
  searchQuerySchema,
} from './platform.schemas.js';
import { decideDualApproval, listDualApprovals } from './dualApproval.service.js';
import { platformService } from './platform.service.js';
import { verifyMessagingWebhook } from './webhookAuth.js';

// Providers retry from a handful of IPs; keep a dedicated, tighter budget than the global limiter.
const webhookLimiter = rateLimit({
  windowMs: 60_000,
  limit: 120,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
});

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

  // Public/shared cached company logo for LoginPage & AppShell (always serves current silo logo)
  router.get('/platform/logo', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const principal = await resolveOptionalPrincipal(req, res);
      const storageName = await platformService.getPublicLogoStorageName(principal?.companyId);
      if (!storageName) {
        res.status(404).end();
        return;
      }
      const hasVersion = typeof req.query.v === 'string' && req.query.v.trim().length > 0;
      await sendPrivateFile(req, res, {
        storageName,
        mimeType: 'image/webp',
        originalName: 'company-logo.webp',
        inline: true,
        cacheControl: hasVersion ? 'public, max-age=31536000, immutable' : 'public, max-age=300',
      });
    } catch (err) {
      next(err);
    }
  });

  const handleMessagingWebhook = async (req: Request, res: Response, next: NextFunction) => {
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
  };

  // Public/session-aware upload policy summary (non-sensitive UI allowlists & size limits)
  router.get('/uploads/policy', (_req: Request, res: Response) => {
    sendData(_req, res, getPublicUploadPolicy());
  });

  // Messaging provider delivery webhook: no session, so it MUST authenticate the caller itself.
  // Supports both header secret and path token (/webhooks/messaging/:provider/:token) for MSG91 DLR callbacks.
  router.post('/webhooks/messaging/:provider', webhookLimiter, verifyMessagingWebhook, handleMessagingWebhook);
  router.post('/webhooks/messaging/:provider/:token', webhookLimiter, verifyMessagingWebhook, handleMessagingWebhook);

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

  router.get('/approvals/dual-approvals', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { status } = dualApprovalsQuerySchema.parse(req.query);
      const items = await listDualApprovals(getPrincipal(req), status);
      sendData(req, res, { items });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/approvals/dual-approvals/:id/approve',
    requireCsrf,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const { id } = dualApprovalParamsSchema.parse(req.params);
        const { reason } = dualApprovalDecisionBodySchema.parse(req.body ?? {});
        const countersign = await decideDualApproval(
          getPrincipal(req),
          id,
          'approved',
          reason,
          getRequestId(req),
        );
        sendData(req, res, { countersign });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/approvals/dual-approvals/:id/reject',
    requireCsrf,
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const { id } = dualApprovalParamsSchema.parse(req.params);
        const { reason } = dualApprovalDecisionBodySchema.parse(req.body ?? {});
        const countersign = await decideDualApproval(
          getPrincipal(req),
          id,
          'rejected',
          reason,
          getRequestId(req),
        );
        sendData(req, res, { countersign });
      } catch (err) {
        next(err);
      }
    },
  );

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
