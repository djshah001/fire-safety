import type { RequestHandler } from 'express';
import { activeCompanyProfile, type CompanyProfile, type ModuleKey } from '../../config/profiles/index.js';
import { AppError } from '../errors/appError.js';

export function isModuleEnabled(
  moduleKey: ModuleKey,
  profile: CompanyProfile = activeCompanyProfile,
): boolean {
  return Boolean(profile.enabledModules[moduleKey]);
}

export const moduleGateHandlers = new WeakMap<RequestHandler, ModuleKey>();

export function requireEnabledModule(
  moduleKey: ModuleKey,
  profile: CompanyProfile = activeCompanyProfile,
): RequestHandler {
  const middleware: RequestHandler = (_request, _response, next) => {
    if (isModuleEnabled(moduleKey, profile)) {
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
  moduleGateHandlers.set(middleware, moduleKey);
  return middleware;
}
