import type { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import { isProduction } from '../config/env.js';
import { AppError } from '../lib/errors.js';

interface PgError {
  code?: string;
  constraint?: string;
  detail?: string;
}

const isPgError = (error: unknown): error is PgError =>
  typeof error === 'object' && error !== null && typeof (error as PgError).code === 'string' &&
  /^[0-9A-Z]{5}$/.test((error as PgError).code ?? '');

export function notFoundHandler(req: Request, res: Response) {
  res.status(404).json({ error: { code: 'NOT_FOUND', message: `Route ${req.method} ${req.path} not found` } });
}

export function errorHandler(error: unknown, _req: Request, res: Response, _next: NextFunction) {
  if (error instanceof AppError) {
    res.status(error.status).json({ error: { code: error.code, message: error.message, details: error.details } });
    return;
  }

  if (error instanceof multer.MulterError) {
    const message = error.code === 'LIMIT_FILE_SIZE' ? 'File is too large' : error.message;
    res.status(400).json({ error: { code: 'UPLOAD_ERROR', message } });
    return;
  }

  if (isPgError(error)) {
    if (error.code === '23505') {
      res.status(409).json({ error: { code: 'DUPLICATE', message: 'A record with these details already exists', details: { constraint: error.constraint } } });
      return;
    }
    if (error.code === '23503') {
      res.status(409).json({ error: { code: 'REFERENCE_CONFLICT', message: 'This record is linked to other records and cannot be changed this way', details: { constraint: error.constraint } } });
      return;
    }
    if (error.code === '23514' || error.code === '22P02' || error.code === '23502') {
      res.status(422).json({ error: { code: 'INVALID_DATA', message: 'The submitted data violates a business rule', details: { constraint: error.constraint } } });
      return;
    }
  }

  if (typeof error === 'object' && error !== null && (error as { type?: string }).type === 'entity.parse.failed') {
    res.status(400).json({ error: { code: 'BAD_JSON', message: 'Malformed JSON body' } });
    return;
  }

  // Client errors raised by Express/body-parser themselves (malformed URL escape, body too large, …).
  const status = typeof error === 'object' && error !== null ? Number((error as { status?: unknown }).status) : NaN;
  if (status >= 400 && status < 500) {
    res.status(status).json({ error: { code: status === 413 ? 'PAYLOAD_TOO_LARGE' : 'BAD_REQUEST', message: status === 413 ? 'The request is too large' : 'The request could not be understood' } });
    return;
  }

  const msg = error instanceof Error ? error.message : String(error);
  const pgliteCorrupt =
    !isProduction &&
    (msg.includes('Aborted()') ||
      msg.includes('version of attribute is not increasing') ||
      msg.includes('PGlite failed to initialize properly'));

  console.error(error);
  res.status(500).json({
    error: {
      code: pgliteCorrupt ? 'DATABASE_CORRUPT' : 'INTERNAL_ERROR',
      message: pgliteCorrupt
        ? 'The local development database needs a reset. Stop the dev server, run npm run db:reset from the repo root, then start npm run dev again.'
        : 'Something went wrong. Please try again.',
      details: isProduction ? undefined : String(error instanceof Error ? error.stack : error),
    },
  });
}
