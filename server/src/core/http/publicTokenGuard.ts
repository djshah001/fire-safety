import type { NextFunction, Request, Response } from 'express';
import { AppError } from '../errors/appError.js';

const TOKEN_FAIL_WINDOW_MS = 15 * 60 * 1_000;
const MAX_INVALID_TOKEN_ATTEMPTS = 15;
const failedTokenHits = new Map<string, { windowStartMs: number; count: number }>();

const PUBLIC_HEX_TOKEN_REGEX = /^[0-9a-f]{32,128}$/i;

export function assertPublicTokenSyntax(request: Request, _response: Response, next: NextFunction) {
  const token = String(request.params.token ?? '').trim();
  const ipKey = request.ip || 'unknown';
  const now = Date.now();
  const hit = failedTokenHits.get(ipKey);
  if (hit && now - hit.windowStartMs < TOKEN_FAIL_WINDOW_MS && hit.count >= MAX_INVALID_TOKEN_ATTEMPTS) {
    next(
      new AppError(
        'TOO_MANY_INVALID_TOKENS',
        'Too many invalid link attempts. Please wait before trying again.',
        429,
      ),
    );
    return;
  }

  if (!PUBLIC_HEX_TOKEN_REGEX.test(token)) {
    const nextCount =
      hit && now - hit.windowStartMs < TOKEN_FAIL_WINDOW_MS ? hit.count + 1 : 1;
    failedTokenHits.set(ipKey, {
      windowStartMs: hit && now - hit.windowStartMs < TOKEN_FAIL_WINDOW_MS ? hit.windowStartMs : now,
      count: nextCount,
    });
    next(new AppError('INVALID_PUBLIC_TOKEN', 'Invalid public access link.', 400));
    return;
  }

  next();
}
