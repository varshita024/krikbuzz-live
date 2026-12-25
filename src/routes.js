'use strict';
const express = require('express');
const db = require('./db');
const auth = require('./auth');
const llm = require('./llm');
const { oversText } = require('./engine');

const chatRate = new Map(); // userId -> [timestamps]

function buildRoutes(ctx) {
  const { engines } = ctx;
  const r = express.Router();
  const engine = (id) => engines.get(id) || engines.get('demo');

  const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

  /* ---------- health ---------- */
  r.get('/health', (req, res) => res.json({ status: 'ok' }));

  /* ---------- auth ---------- */
  r.post('/auth/signup', wrap(async (req, res) => {
    const { email, password, name } = req.body || {};
    const user = auth.signup(email, password, name);
    const token = auth.createSession(user.id);
    res.status(201).json({ token, user });
  }));

  r.post('/auth/login', wrap(async (req, res) => {
    const { email, password } = req.body || {};
    const user = auth.login(email, password);
    const token = auth.createSession(user.id);
    res.json({ token, user });
  }));

  r.get('/auth/me', auth.requireAuth, (req, res) => res.json({ user: req.user }));

  /* ---------- matches ---------- */
  r.get('/matches', (req, res) => {
    const rows = db.prepare('SELECT * FROM matches').all();
    res.json({ matches: rows.map(m => ({ ...m, scoreboard: engine(m.id).scoreboard() })) });
  });

  r.get('/matches/:id/balls', (req, res) => {
    const since = parseInt(req.query.since || '0', 10) || 0;
    const limit = Math.min(parseInt(req.query.limit || '500', 10) || 500, 1000);
    const balls = db.prepare('SELECT * FROM balls WHERE match_id=? AND seq>? ORDER BY seq LIMIT ?').all(req.params.id, since, limit);
    res.json({ balls });
  });

  /* ---------- predictions ---------- */
  r.post('/matches/:id/predictions', auth.requireAuth, wrap(async (req, res) => {
    const { innings, over, bucket } = req.body || {};
    if (!['0-5', '6-10', '11+'].includes(bucket)) return res.status(400).json({ error: 'Invalid bucket' });
    const eng = engine(req.params.id);
    const open = eng.nextPrediction();
    if (!open) return res.status(409).json({ error: 'No over open for predictions' });
    if (open.innings !== innings || open.over !== over) {
      return res.status(409).json({ error: `Predictions are only open for over ${open.over + 1} of innings ${open.innings}` });
    }
    try {
      db.prepare(`INSERT INTO predictions (match_id,user_id,innings,over,bucket) VALUES (?,?,?,?,?)`)
        .run(req.params.id, req.user.id, innings, over, bucket);
    } catch (e) {
      if (String(e.message).includes('UNIQUE')) return res.status(409).json({ error: 'Already predicted for this over' });
      throw e;
    }
    const lb = leaderboard(req.params.id);
    ctx.hub.broadcast(req.params.id, { type: 'leaderboard', leaderboard: lb });
    res.status(201).json({ ok: true });
  }));

  r.get('/matches/:id/leaderboard', (req, res) => {
    res.json({ leaderboard: leaderboard(req.params.id) });
  });

  /* ---------- chat ---------- */
  r.post('/matches/:id/chat', auth.requireAuth, wrap(async (req, res) => {
    const text = String(req.body?.text || '').trim();
    // rate limit: 5 per 10s per user
    const now = Date.now();
    const arr = (chatRate.get(req.user.id) || []).filter(t => now - t < 10000);
    if (arr.length >= 5) return res.status(429).json({ error: 'Slow down — max 5 messages per 10 seconds' });
    arr.push(now); chatRate.set(req.user.id, arr);

    const mod = await llm.moderate(text);
    if (!mod.ok) return res.status(422).json({ error: 'Message blocked by moderation', reason: mod.reason });

    const info = db.prepare(`INSERT INTO chat (match_id,user_id,name,text) VALUES (?,?,?,?)`)
      .run(req.params.id, req.user.id, req.user.name, text);
    const msg = { id: Number(info.lastInsertRowid), matchId: req.params.id, userId: req.user.id, name: req.user.name, text, createdAt: new Date().toISOString() };
    ctx.hub.broadcast(req.params.id, { type: 'chat', message: msg });
    res.status(201).json({ message: msg });
  }));

  r.get('/matches/:id/chat', (req, res) => {
    const since = parseInt(req.query.since || '0', 10) || 0;
    const rows = db.prepare('SELECT * FROM chat WHERE match_id=? AND id>? ORDER BY id LIMIT 100').all(req.params.id, since);
    res.json({ messages: rows.map(c => ({ id: c.id, matchId: c.match_id, userId: c.user_id, name: c.name, text: c.text, createdAt: c.created_at })) });
  });

  /* ---------- ask ---------- */
  r.post('/matches/:id/ask', auth.requireAuth, wrap(async (req, res) => {
    const question = String(req.body?.question || '').trim();
    if (!question || question.length > 300) return res.status(400).json({ error: 'Question required (max 300 chars)' });
    const stats = engine(req.params.id).statsForAsk();
    const answer = await llm.ask(stats, question);
    res.json({ answer });
  }));

  /* ---------- admin simulate ---------- */
  r.post('/matches/:id/simulate', auth.requireAuth, auth.requireAdmin, wrap(async (req, res) => {
    const eng = engine(req.params.id);
    const ball = await eng.nextBall();
    if (!ball) return res.status(409).json({ error: 'Match not live' });
    ctx.hub.broadcast(req.params.id, { type: 'scoreboard', scoreboard: eng.scoreboard() });
    res.json({ ball });
  }));

  /* ---------- errors ---------- */
  r.use((err, req, res, next) => {
    const status = err.status || 500;
    if (status === 500) console.error(err);
    res.status(status).json({ error: err.message || 'Internal error' });
  });

  return r;
}

function leaderboard(matchId) {
  return db.prepare(`
    SELECT u.name, u.id AS userId, COALESCE(SUM(p.points),0) AS points, COUNT(*) AS predictions
    FROM predictions p JOIN users u ON u.id = p.user_id
    WHERE p.match_id = ?
    GROUP BY p.user_id ORDER BY points DESC, predictions ASC LIMIT 50`).all(matchId);
}

module.exports = { buildRoutes, leaderboard };
