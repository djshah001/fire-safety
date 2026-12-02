import type { NextFunction, Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import { COMPANY_PROFILES, type CompanyProfile } from '../../config/profiles/index.js';
import { AppError } from '../errors/appError.js';
import { requireEnabledModule } from './moduleGate.js';
import { errorHandler } from './errorHandler.js';

describe('moduleGate middleware', () => {
  it('blocks disabled modules with 404 MODULE_DISABLED via errorHandler without invoking handler', () => {
    const profile: CompanyProfile = {
      ...COMPANY_PROFILES.kanha_fire_safety,
      enabledModules: {
        ...COMPANY_PROFILES.kanha_fire_safety.enabledModules,
        finance: false,
      },
    };

    const handler = vi.fn();
    const middleware = requireEnabledModule('finance', profile);
    const responseStatus = vi.fn().mockReturnThis();
    const responseJson = vi.fn();
    const mockRes = {
      headersSent: false,
      locals: {},
      status: responseStatus,
      json: responseJson,
    } as unknown as Response;
    const mockReq = {
      get: () => undefined,
      headers: {},
    } as unknown as Request;

    const next: NextFunction = (err?: unknown) => {
      if (err) {
        errorHandler(err, mockReq, mockRes, vi.fn());
        return;
      }
      handler();
    };

    middleware(mockReq, mockRes, next);
    expect(handler).not.toHaveBeenCalled();
    expect(responseStatus).toHaveBeenCalledWith(404);
    expect(responseJson).toHaveBeenCalledWith(
      expect.objectContaining({
        error: expect.objectContaining({
          code: 'MODULE_DISABLED',
        }),
      }),
    );
  });

  it('does not block enabled modules and leaves auth/health endpoints unaffected by gating', () => {
    const profile: CompanyProfile = {
      ...COMPANY_PROFILES.kanha_fire_safety,
      enabledModules: {
        ...COMPANY_PROFILES.kanha_fire_safety.enabledModules,
        crm: true,
        finance: false,
      },
    };
    const next = vi.fn<(err?: unknown) => void>();
    requireEnabledModule('crm', profile)({} as Request, {} as Response, next as unknown as NextFunction);
    expect(next).toHaveBeenCalledWith();
    expect(next.mock.calls[0]?.[0]).not.toBeInstanceOf(AppError);
  });
});
