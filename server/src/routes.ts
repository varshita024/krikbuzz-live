import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { SignupSchema, LoginSchema, PredictionSchema, ChatSchema, AskSchema, SimulateSchema, type Ball } from '@krikbuzz/shared';
import { prisma } from './db.js';
import { signup, login, signToken, requireAuth, requireAdmin } from './auth.js';
import { runtime } from './sim/runtime.js';
import { scorecardForCycle, resultsForMatch } from './sim/history.js';
import { moderate } from './chat/moderation.js';
import { answerQuestion } from './llm/ask.js';
import type { Hub } from './ws/hub.js';
import { badRequest, conflict, unprocessable, tooMany, notFound } from './errors.js';
import { oversText } from '@krikbuzz/shared';
import { loadEnv } from './env.js';

const env = loadEnv();
const authLimiter = rateLimit({ windowMs: 60_000, limit: 20, standardHeaders: true, legacyHeaders: false });
const askLimiter = rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: true, legacyHeaders: false });

const chatHits = new Map<string, number[]>();
function chatRateOk(userId: string): boolean {
  const now = Date.now();
  const arr = (chatHits.get(userId) ?? []).filter(t => now - t < 10_000);
  if (arr.length >= 5) { chatHits.set(userId, arr); return false; }
  arr.push(now); chatHits.set(userId, arr);
  return true;
}

function parseBody<T>(schema: { safeParse: (v: unknown) => { success: boolean; data?: T; error?: unknown } }, body: unknown): T {
  const r = schema.safeParse(body);
  if (!r.success) throw badRequest('Validation failed');
  return r.data as T;
}

export function apiRouter(hub: Hub): Router {
  const r = Router();

  /* ---------- health (no DB/LLM dependency) ---------- */
  r.get('/health', (_req, res) => res.json({ status: 'ok' }));

  /* ---------- auth ---------- */
  r.post('/auth/signup', authLimiter, async (req, res, next) => {
    try {
      const body = parseBody(SignupSchema, req.body);
      const user = await signup(body.email, body.password, body.name); // role in body ignored
      res.status(201).json({ token: signToken(user), user });
    } catch (e) { next(e); }
  });

  r.post('/auth/login', authLimiter, async (req, res, next) => {
    try {
      const body = parseBody(LoginSchema, req.body);
      const user = await login(body.email, body.password);
      res.json({ token: signToken(user), user });
    } catch (e) { next(e); }
  });

  r.get('/auth/me', requireAuth, (req, res) => res.json({ user: req.user }));

  /* ---------- matches ---------- */
  r.get('/matches', async (_req, res, next) => {
    try {
      const rows = await prisma.match.findMany({ orderBy: { createdAt: 'asc' } });
      res.json({
        matches: rows.map(m => ({
          id: m.id, name: m.name, status: m.status, cycle: m.cycle,
          battingTeam: m.battingTeam, bowlingTeam: m.bowlingTeam,
          scoreboard: m.id === 'demo' ? runtime.scoreboard() : null,
        })),
      });
    } catch (e) { next(e); }
  });

  r.get('/matches/:id', async (req, res, next) => {
    try {
      const m = await prisma.match.findUnique({ where: { id: req.params.id } });
      if (!m) throw notFound('Match not found');
      const lastBall = await prisma.ball.findFirst({ where: { matchId: m.id }, orderBy: { seq: 'desc' } });
      res.json({
        id: m.id, name: m.name, status: m.status, cycle: m.cycle,
        battingTeam: m.battingTeam, bowlingTeam: m.bowlingTeam,
        scoreboard: m.id === 'demo' ? runtime.scoreboard() : null,
        lastSeq: lastBall ? Number(lastBall.seq) : 0,
      });
    } catch (e) { next(e); }
  });

  r.get('/matches/:id/results', async (req, res, next) => {
    try {
      const m = await prisma.match.findUnique({ where: { id: req.params.id } });
      if (!m) throw notFound('Match not found');
      res.json({ results: await resultsForMatch(m) });
    } catch (e) { next(e); }
  });

  r.get('/matches/:id/scorecard', async (req, res, next) => {
    try {
      if (req.params.id !== 'demo') throw notFound('Match not found');
      const cycleParam = parseInt(String(req.query.cycle ?? ''), 10);
      if (Number.isFinite(cycleParam)) {
        const m = await prisma.match.findUnique({ where: { id: 'demo' } });
        if (!m) throw notFound('Match not found');
        if (cycleParam === m.cycle) {
          // current cycle — fall through to live runtime below
        } else {
          const card = await scorecardForCycle(m, cycleParam);
          if (!card) throw notFound('No scorecard for that cycle');
          res.json(card);
          return;
        }
      }
      const s = runtime.state;
      if (!s) throw notFound('Match not found');
      const card = (st: import('@krikbuzz/shared').InningsState | null) => st ? {
        runs: st.runs, wickets: st.wickets, legalBalls: st.legalBalls, overs: oversText(st.legalBalls),
        runRate: st.legalBalls ? +(st.runs * 6 / st.legalBalls).toFixed(2) : 0,
        completed: st.completed, endReason: st.endReason ?? null,
        batting: [...st.batting.entries()].map(([name, f]) => ({ name, ...f })),
        bowling: [...st.bowling.entries()].map(([name, f]) => ({ name, ...f })),
        fallOfWickets: st.fallOfWickets,
      } : null;
      res.json({
        cycle: s.match.cycle,
        target: s.script.target,
        innings1: card(s.innings1),
        innings2: s.innings2 ? card(s.innings2) : null,
      });
    } catch (e) { next(e); }
  });

  r.get('/matches/:id/balls', async (req, res, next) => {
    try {
      const since = Math.max(0, parseInt(String(req.query.since ?? '0'), 10) || 0);
      const tail = Math.min(500, Math.max(0, parseInt(String(req.query.tail ?? '0'), 10) || 0));
      const rows = tail > 0
        ? (await prisma.ball.findMany({
            where: { matchId: req.params.id, seq: { gt: BigInt(since) } },
            orderBy: { seq: 'desc' },
            take: tail,
          })).reverse()
        : await prisma.ball.findMany({
            where: { matchId: req.params.id, seq: { gt: BigInt(since) } },
            orderBy: { seq: 'asc' },
            take: 2000,
          });
      res.json({ balls: rows.map(b => runtime.ballToWire(b as never)) });
    } catch (e) { next(e); }
  });

  /* ---------- predictions ---------- */
  r.post('/matches/:id/predictions', requireAuth, async (req, res, next) => {
    try {
      const body = parseBody(PredictionSchema, req.body);
      if (req.params.id !== 'demo') throw notFound('Match not found');
      const open = runtime.openOver();
      if (!open) throw conflict('No over is open for predictions');
      if (open.innings !== body.innings || open.over !== body.over) {
        throw conflict(`Predictions are open for over ${open.over} of innings ${open.innings}`);
      }
      // lock + insert checked together: openOver is derived from stored balls,
      // and the unique constraint makes duplicates impossible.
      try {
        await prisma.prediction.create({
          data: {
            userId: req.user!.id, matchId: req.params.id,
            cycle: runtime.state!.match.cycle,
            innings: body.innings, over: body.over, bucket: body.bucket,
          },
        });
      } catch (e) {
        if ((e as Error).message.includes('Unique')) throw conflict('Already predicted for this over');
        throw e;
      }
      const lb = await runtime.leaderboard(req.user!.id);
      hub.publish('demo', { type: 'leaderboard', leaderboard: lb });
      res.status(201).json({ ok: true });
    } catch (e) { next(e); }
  });

  r.get('/matches/:id/leaderboard', async (req, res, next) => {
    try {
      // caller rank if authenticated (optional auth)
      let callerId: string | null = null;
      try {
        const header = req.headers.authorization;
        if (header?.startsWith('Bearer ')) {
          const { verify } = await import('jsonwebtoken');
          const { loadEnv } = await import('./env.js');
          const p = verify(header.slice(7), loadEnv().JWT_SECRET) as { sub: string };
          callerId = p.sub;
        }
      } catch { /* anonymous */ }
      res.json({ leaderboard: await runtime.leaderboard(callerId) });
    } catch (e) { next(e); }
  });

  /* ---------- chat ---------- */
  r.get('/matches/:id/chat', async (req, res, next) => {
    try {
      const since = BigInt(Math.max(0, parseInt(String(req.query.since ?? '0'), 10) || 0));
      const rows = await prisma.chatMessage.findMany({
        where: { matchId: req.params.id, id: { gt: since } },
        orderBy: { id: 'asc' }, take: 100,
      });
      res.json({ messages: rows.map(c => ({ id: String(c.id), matchId: c.matchId, userId: c.userId, name: c.name, text: c.text, createdAt: c.createdAt.toISOString() })) });
    } catch (e) { next(e); }
  });

  r.post('/matches/:id/chat', requireAuth, async (req, res, next) => {
    try {
      const body = parseBody(ChatSchema, req.body);
      if (req.params.id !== 'demo') throw notFound('Match not found');
      if (!chatRateOk(req.user!.id)) throw tooMany('Slow down — max 5 messages per 10 seconds');
      const mod = await moderate(body.text);
      if (!mod.ok) throw unprocessable('Message blocked by moderation');
      const msg = await prisma.chatMessage.create({
        data: { matchId: 'demo', userId: req.user!.id, name: req.user!.name, text: body.text },
      });
      const wire = { id: String(msg.id), matchId: msg.matchId, userId: msg.userId, name: msg.name, text: msg.text, createdAt: msg.createdAt.toISOString() };
      hub.publish('demo', { type: 'chat', message: wire });
      res.status(201).json({ message: wire });
    } catch (e) { next(e); }
  });

  /* ---------- ask ---------- */
  r.post('/matches/:id/ask', requireAuth, askLimiter, async (req, res, next) => {
    try {
      const body = parseBody(AskSchema, req.body);
      if (req.params.id !== 'demo') throw notFound('Match not found');
      const answer = await answerQuestion('demo', body.question, req.user!.id);
      res.json({ answer });
    } catch (e) { next(e); }
  });

  /* ---------- admin simulate ---------- */
  r.post('/matches/:id/simulate', requireAuth, requireAdmin, async (req, res, next) => {
    try {
      if (req.params.id !== 'demo') throw notFound('Match not found');
      const parsed = SimulateSchema.safeParse(req.body ?? {});
      const count = parsed.success ? (parsed.data?.count ?? 1) : 1;
      const balls: Ball[] = [];
      for (let i = 0; i < count; i++) {
        const b = await runtime.nextBall();
        if (!b) break;
        balls.push(b);
      }
      if (!balls.length) throw conflict('Match is not live');
      res.json({ balls });
    } catch (e) { next(e); }
  });

  /* ---------- web push ---------- */
  r.get('/push/vapid-key', (_req, res) => {
    res.json({ key: env.VAPID_PUBLIC_KEY ?? null });
  });

  r.post('/push/subscribe', requireAuth, async (req, res, next) => {
    try {
      const { endpoint, keys } = req.body ?? {};
      if (!endpoint || !keys?.p256dh || !keys?.auth) throw badRequest('Invalid subscription');
      await prisma.pushSubscription.upsert({
        where: { endpoint },
        create: { userId: req.user!.id, endpoint, p256dh: keys.p256dh, auth: keys.auth },
        update: { userId: req.user!.id, p256dh: keys.p256dh, auth: keys.auth },
      });
      res.status(201).json({ ok: true });
    } catch (e) { next(e); }
  });

  r.post('/push/unsubscribe', requireAuth, async (req, res, next) => {
    try {
      const { endpoint } = req.body ?? {};
      await prisma.pushSubscription.deleteMany({ where: { endpoint: String(endpoint ?? ''), userId: req.user!.id } });
      res.json({ ok: true });
    } catch (e) { next(e); }
  });

  r.use((_req, res) => res.status(404).json({ error: 'Not found', code: 'not_found' }));
  return r;
}
