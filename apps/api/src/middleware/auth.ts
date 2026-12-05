import type { NextFunction, Request, Response } from 'express';
import { env } from '../config/env.js';
import { sha256 } from '../lib/crypto.js';
import { forbidden, unauthorized } from '../lib/errors.js';
import { hasPermission, loadAuthContextBySessionHash } from '../services/access.service.js';
import type { AuthContext } from '../types/auth.js';

interface AuthenticateOptions {
  /** Allow access while the user still has to replace a temporary password. */
  allowPendingPasswordChange?: boolean;
}

export function authenticate(options: AuthenticateOptions = {}) {
  return async (req: Request, _res: Response, next: NextFunction) => {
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
