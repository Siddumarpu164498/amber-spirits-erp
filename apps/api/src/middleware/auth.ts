import type { NextFunction, Request, Response } from 'express';
import { env } from '../config/env.js';
import { safeEqual, sha256 } from '../lib/crypto.js';
import { forbidden, unauthorized } from '../lib/errors.js';
import { hasPermission, loadAuthContextBySessionHash, loadAuthContextForServiceUser } from '../services/access.service.js';
import type { AuthContext } from '../types/auth.js';

interface AuthenticateOptions {
  /** Allow access while the user still has to replace a temporary password. */
  allowPendingPasswordChange?: boolean;
}

export function authenticate(options: AuthenticateOptions = {}) {
  return async (req: Request, _res: Response, next: NextFunction) => {
    // Machine access: `X-API-Key` matching SERVICE_API_KEY acts as SERVICE_API_KEY_USER (role/branch limits apply).
    const apiKey = req.get('x-api-key');
    if (apiKey !== undefined) {
      if (!env.SERVICE_API_KEY || !env.SERVICE_API_KEY_USER || !safeEqual(apiKey, env.SERVICE_API_KEY)) {
        throw unauthorized('Invalid API key');
      }
      const serviceAuth = await loadAuthContextForServiceUser(env.SERVICE_API_KEY_USER);
      if (!serviceAuth) throw unauthorized('The service key user is missing or inactive');
      req.auth = serviceAuth;
      return next();
    }

    const token: unknown = req.cookies?.[env.SESSION_COOKIE_NAME];
    if (typeof token !== 'string' || token.length === 0) throw unauthorized();

    const auth = await loadAuthContextBySessionHash(sha256(token));
    if (!auth) throw unauthorized('Your session has expired. Please sign in again.');

    if (auth.user.mustChangePassword && !options.allowPendingPasswordChange) {
      throw forbidden('You must change your password before continuing.', 'PASSWORD_CHANGE_REQUIRED');
    }

    req.auth = auth;
    next();
  };
}

export function getAuth(req: Request): AuthContext {
  if (!req.auth) throw unauthorized();
  return req.auth;
}

export function requirePermission(...permissions: string[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    const auth = getAuth(req);
    if (!permissions.every((permission) => hasPermission(auth, permission))) throw forbidden();
    next();
  };
}

export function requireAnyPermission(...permissions: string[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    const auth = getAuth(req);
    if (!permissions.some((permission) => hasPermission(auth, permission))) throw forbidden();
    next();
  };
}
