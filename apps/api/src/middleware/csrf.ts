import type { NextFunction, Request, Response } from 'express';
import { forbidden } from '../lib/errors.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Cookie-authenticated APIs must reject cross-site form posts. Browsers cannot
 * attach custom headers to cross-origin requests without a CORS preflight, which
 * our CORS policy only allows for the configured frontend origin.
 */
export function requireCsrfHeader(req: Request, _res: Response, next: NextFunction) {
  if (SAFE_METHODS.has(req.method)) return next();
  // Service-key calls carry no cookie, so there is nothing for a cross-site form to ride on.
  if (req.get('x-api-key') !== undefined) return next();
  if (req.get('X-Requested-With') !== 'XMLHttpRequest') {
    throw forbidden('Missing request verification header', 'CSRF_REJECTED');
  }
  next();
}
