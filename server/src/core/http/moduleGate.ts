import type { RequestHandler } from 'express';
import { activeCompanyProfile, type CompanyProfile, type ModuleKey } from '../../config/profiles/index.js';
import { AppError } from '../errors/appError.js';

export function requireEnabledModule(
  moduleKey: ModuleKey,
  profile: CompanyProfile = activeCompanyProfile,
): RequestHandler {
  return (_request, _response, next) => {
    if (profile.enabledModules[moduleKey]) {
      next();
      return;
    }
    next(
      new AppError(
        'MODULE_DISABLED',
        `Module "${moduleKey}" is not enabled for this company profile.`,
        404,
      ),
    );
  };
}
