import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import type { NextFunction, Request, Response } from 'express';
import { prisma } from './db.js';
import { loadEnv } from './env.js';
import { unauthorized, forbidden, conflict, HttpError } from './errors.js';
import type { User } from '@krikbuzz/shared';

const env = loadEnv();

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: 'fan' | 'admin';
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request { user?: AuthUser }
  }
}

export async function hashPassword(pw: string): Promise<string> {
  return bcrypt.hash(pw, env.BCRYPT_ROUNDS);
}
export async function verifyPassword(pw: string, hash: string): Promise<boolean> {
  return bcrypt.compare(pw, hash);
}

export function signToken(user: AuthUser): string {
  return jwt.sign({ sub: user.id, role: user.role }, env.JWT_SECRET, { expiresIn: env.JWT_TTL } as jwt.SignOptions);
}

export async function signup(email: string, password: string, name: string): Promise<AuthUser> {
  const existing = await prisma.user.findUnique({ where: { email: email.toLowerCase() } });
  if (existing) throw conflict('Email already registered');
  const created = await prisma.user.create({
    data: { email: email.toLowerCase(), name, passwordHash: await hashPassword(password), role: 'fan' },
  });
  return { id: created.id, email: created.email, name: created.name, role: 'fan' };
}

export async function login(email: string, password: string): Promise<AuthUser> {
  const user = await prisma.user.findUnique({ where: { email: email.toLowerCase() } });
  if (!user) throw unauthorized('Invalid email or password');
  const ok = await verifyPassword(password, user.passwordHash);
  if (!ok) throw unauthorized('Invalid email or password');
  return { id: user.id, email: user.email, name: user.name, role: user.role as 'fan' | 'admin' };
}

export async function seedAdmin() {
  if (!env.ADMIN_EMAIL || !env.ADMIN_PASSWORD) return;
  const email = env.ADMIN_EMAIL.toLowerCase();
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    await prisma.user.update({ where: { email }, data: { role: 'admin', passwordHash: await hashPassword(env.ADMIN_PASSWORD) } });
  } else {
    await prisma.user.create({
      data: { email, name: 'Krikbuzz Admin', role: 'admin', passwordHash: await hashPassword(env.ADMIN_PASSWORD) },
    });
  }
}

export async function requireAuth(req: Request, _res: Response, next: NextFunction) {
  try {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    if (!token) throw unauthorized();
    const payload = jwt.verify(token, env.JWT_SECRET) as { sub: string; role: string };
    const user = await prisma.user.findUnique({ where: { id: payload.sub } });
    if (!user) throw unauthorized('User no longer exists');
    req.user = { id: user.id, email: user.email, name: user.name, role: user.role as 'fan' | 'admin' };
    next();
  } catch (e) {
    next(e instanceof jwt.JsonWebTokenError || e instanceof jwt.TokenExpiredError ? unauthorized('Invalid or expired token') : e);
  }
}

export function requireAdmin(req: Request, _res: Response, next: NextFunction) {
  if (req.user?.role !== 'admin') return next(forbidden('Admin only'));
  next();
}

export function toUser(u: { id: string; email: string; name: string; role: string; createdAt: Date }): User {
  return { id: u.id, email: u.email, name: u.name, role: u.role as 'fan' | 'admin', createdAt: u.createdAt.toISOString() };
}

export { HttpError };
