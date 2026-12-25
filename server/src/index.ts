import http from 'node:http';
import webpush from 'web-push';
import { loadEnv } from './env.js';
import { prisma } from './db.js';
import { seedAdmin } from './auth.js';
import { runtime } from './sim/runtime.js';
import { createApp } from './app.js';
import { Hub } from './ws/hub.js';
import { queueCommentary } from './llm/commentary.js';
import { redis } from './ws/redis.js';
import { log } from './log.js';
import type { BallFacts } from '@krikbuzz/shared';

const env = loadEnv();

async function main() {
  await prisma.$connect();
  await seedAdmin();
  await runtime.init();
  log.info({ match: 'demo', cycle: runtime.state?.match.cycle }, 'match runtime ready');

  // wire ball events -> commentary queue (non-blocking)
  runtime.onEvent((msg) => {
    if (msg.type === 'ball') {
      const b = msg.ball;
      queueCommentary(b.seq, {
        batter: b.batter, nonStriker: b.nonStriker, bowler: b.bowler,
        runsBat: b.runsBat, extras: b.extras, extraType: b.extraType,
        isLegal: b.isLegal,
        wicketType: (b.wicketType as BallFacts['wicketType']) ?? null,
        wicketPlayer: b.wicketPlayer, fielder: b.fielder,
      });
      void pushOnWicket(b.wicketType, b.wicketPlayer, b.batter, b.bowler);
    }
  });

  const server = http.createServer();
  const hub = new Hub(server);
  const app = createApp(hub);
  server.on('request', app);

  if (env.SIM_ENABLED) {
    let ticking = false;
    const tick = async () => {
      if (ticking) return;
      ticking = true;
      try {
        if (await redis.isLeader()) {
          await runtime.nextBall();
        }
      } catch (e) {
        log.error({ err: e }, 'simulator tick failed');
      } finally {
        ticking = false;
        setTimeout(tick, env.BALL_INTERVAL_MS);
      }
    };
    setTimeout(tick, 1000);
    log.info({ intervalMs: env.BALL_INTERVAL_MS }, 'simulator started');
  }

  server.listen(env.PORT, () => {
    log.info({ port: env.PORT }, 'Krikbuzz Live listening');
  });

  const shutdown = async () => {
    log.info('shutting down');
    server.close();
    await redis.release();
    await prisma.$disconnect();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

// ---- web push on wickets (bonus) ----
const vapidReady = !!(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY);
if (vapidReady) {
  webpush.setVapidDetails(env.VAPID_SUBJECT, env.VAPID_PUBLIC_KEY!, env.VAPID_PRIVATE_KEY!);
}
const lastPush = new Map<string, number>();
async function pushOnWicket(wicketType: string | null, player: string | null, batter: string, bowler: string) {
  if (!vapidReady || !wicketType) return;
  try {
    const subs = await prisma.pushSubscription.findMany({ take: 5000 });
    const payload = JSON.stringify({
      title: 'WICKET! 🔴',
      body: `${player ?? batter} dismissed ${wicketType} off ${bowler}`,
      url: '/',
    });
    const now = Date.now();
    for (const sub of subs) {
      const last = lastPush.get(sub.userId) ?? 0;
      if (now - last < 60_000) continue; // at most 1/min per fan
      try {
        await webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, payload);
        lastPush.set(sub.userId, now);
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) await prisma.pushSubscription.delete({ where: { id: sub.id } }).catch(() => {});
      }
    }
  } catch { /* push is best-effort */ }
}

main().catch((e) => { log.error({ err: e }, 'fatal'); process.exit(1); });
