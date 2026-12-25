import type { NextFunction, Request, Response } from 'express';
import { log } from './log.js';

export class HttpError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
  }
}

export const badRequest = (m = 'Bad request') => new HttpError(400, m, 'bad_request');
export const unauthorized = (m = 'Authentication required') => new HttpError(401, m, 'unauthorized');
export const forbidden = (m = 'Forbidden') => new HttpError(403, m, 'forbidden');
export const notFound = (m = 'Not found') => new HttpError(404, m, 'not_found');
export const conflict = (m = 'Conflict') => new HttpError(409, m, 'conflict');
export const tooMany = (m = 'Too many requests') => new HttpError(429, m, 'rate_limited');
export const unprocessable = (m = 'Unprocessable') => new HttpError(422, m, 'unprocessable');

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction) {
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message, code: err.code });
    return;
  }
  // Zod errors
  if (err && typeof err === 'object' && 'issues' in err) {
    res.status(400).json({ error: 'Validation failed', code: 'validation', issues: (err as { issues: unknown }).issues });
    return;
  }
  logError(err);
  res.status(500).json({ error: 'Internal error', code: 'internal' });
}

function logError(err: unknown) {
  log.error({ err }, 'unhandled error');
}
