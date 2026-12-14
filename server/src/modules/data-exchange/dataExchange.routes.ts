import { Router, type NextFunction, type Request, type Response } from 'express';
import { AppError } from '../../core/errors/appError.js';
import { requireEnabledModule } from '../../core/http/moduleGate.js';
import { isAdministrator } from '../../core/security/administrator.js';
import { createPrivateUpload } from '../../infrastructure/storage/localFileStorage.js';
import { hasPermission, requireAuthentication, requireCsrf } from '../auth/auth.middleware.js';
import { getPrincipal } from '../auth/auth.types.js';
import { dataExchangeController } from './dataExchange.controller.js';
import { moduleParamsSchema } from './dataExchange.schema.js';
import { getDataExchangeModule } from './registry/index.js';

const upload = createPrivateUpload({
  policy: 'dataExchangeImport',
});

function resolveModuleAndGate(action: 'template' | 'import' | 'export') {
  return (request: Request, response: Response, next: NextFunction) => {
    try {
      const parsed = moduleParamsSchema.safeParse(request.params);
      if (!parsed.success) {
        next(new AppError('NOT_FOUND', 'Unknown data exchange module.', 404));
        return;
      }
      const def = getDataExchangeModule(parsed.data.module);
      const continueAuthCheck = (gateErr?: unknown) => {
        if (gateErr) {
          next(gateErr);
          return;
        }
        const principal = getPrincipal(request);
        if (principal.mustChangePassword) {
          next(new AppError('FORBIDDEN', 'Change the temporary password before using this feature.', 403));
          return;
        }
        if (def.requireAdministrator && !isAdministrator(principal)) {
          next(new AppError('FORBIDDEN', 'System administrator access is required for this module.', 403));
          return;
        }
        if (def.supportsImport === false && action !== 'export') {
          next(
            new AppError(
              'METHOD_NOT_ALLOWED',
              `${def.displayName} is export-only and does not support templates or imports.`,
              405,
            ),
          );
          return;
        }
        const allowed =
          action === 'import'
            ? hasPermission(principal, def.importPermission)
            : action === 'export'
              ? hasPermission(principal, def.exportPermission)
              : hasPermission(principal, def.exportPermission) ||
                hasPermission(principal, def.importPermission);
        if (!allowed) {
          next(new AppError('FORBIDDEN', 'You do not have permission for this data exchange action.', 403));
          return;
        }
        next();
      };

      if (def.moduleGate) {
        requireEnabledModule(def.moduleGate)(request, response, continueAuthCheck);
      } else {
        continueAuthCheck();
      }
    } catch (error) {
      next(error);
    }
  };
}

export function createDataExchangeRouter() {
  const router = Router();
  router.use(requireAuthentication);

  router.get(
    '/:module/template',
    resolveModuleAndGate('template'),
    dataExchangeController.downloadTemplate,
  );

  router.post(
    '/:module/import',
    requireCsrf,
    resolveModuleAndGate('import'),
    upload.single('file'),
    dataExchangeController.importWorkbook,
  );

  router.post(
    '/:module/import/error-report',
    requireCsrf,
    resolveModuleAndGate('import'),
    upload.single('file'),
    dataExchangeController.downloadErrorReport,
  );

  router.get(
    '/:module/export',
    resolveModuleAndGate('export'),
    dataExchangeController.exportData,
  );

  return router;
}
