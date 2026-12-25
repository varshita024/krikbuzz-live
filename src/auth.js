'use strict';
const crypto = require('crypto');
const db = require('./db');

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };
const SESSION_DAYS = 30;

function hashPassword(password, salt) {
  return crypto.scryptSync(password, salt, SCRYPT.keylen, SCRYPT).toString('hex');
}

function signup(email, password, name) {
  email = String(email || '').trim().toLowerCase();
  name = String(name || '').trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw httpError(400, 'Invalid email');
  if (typeof password !== 'string' || password.length < 6) throw httpError(400, 'Password must be at least 6 characters');
  if (!name || name.length > 40) throw httpError(400, 'Name is required (max 40 chars)');
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = hashPassword(password, salt);
  try {
    const res = db.prepare('INSERT INTO users (email, password_hash, salt, name) VALUES (?,?,?,?)')
      .run(email, hash, salt, name);
    return { id: Number(res.lastInsertRowid), email, name, role: 'fan' };
  } catch (e) {
    if (String(e.message).includes('UNIQUE')) throw httpError(409, 'Email already registered');
    throw e;
  }
}

function login(email, password) {
  email = String(email || '').trim().toLowerCase();
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  if (!user) throw httpError(401, 'Invalid email or password');
  const hash = hashPassword(String(password || ''), user.salt);
  const a = Buffer.from(hash, 'hex');
  const b = Buffer.from(user.password_hash, 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw httpError(401, 'Invalid email or password');
  return publicUser(user);
}

function publicUser(u) {
  return { id: u.id, email: u.email, name: u.name, role: u.role };
}

function createSession(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const expires = new Date(Date.now() + SESSION_DAYS * 864e5).toISOString();
  db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?,?,?)').run(token, userId, expires);
  return token;
}

function userForToken(token) {
  if (!token) return null;
  const row = db.prepare(`
    SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token = ? AND s.expires_at > datetime('now')`).get(token);
  return row ? publicUser(row) : null;
}

function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  const user = userForToken(token);
  if (!user) return res.status(401).json({ error: 'Authentication required' });
  req.user = user;
  next();
}

function requireAdmin(req, res, next) {
  if (!req.user || req.user.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
  next();
}

function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

module.exports = { signup, login, createSession, userForToken, requireAuth, requireAdmin, publicUser, httpError };
