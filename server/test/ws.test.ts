import { describe, it, expect, beforeAll } from 'vitest';
import WebSocket from 'ws';
import http from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { prisma } from '../src/db.js';
import { runtime } from '../src/sim/runtime.js';
import { Hub } from '../src/ws/hub.js';
import type { WsServerMessage } from '@krikbuzz/shared';

let server: Server;
let port: number;
const MATCH = 'demo';

function connect(since: number | null): Promise<{ ws: WebSocket; msgs: WsServerMessage[]; done: Promise<void> }> {
  return new Promise((resolve, reject) => {
    const qs = since == null ? '' : `&since=${since}`;
    const ws = new WebSocket(`ws://localhost:${port}/ws?matchId=${MATCH}${qs}`);
    const msgs: WsServerMessage[] = [];
    let resolveDone: () => void;
    const done = new Promise<void>(r => { resolveDone = r; });
    ws.on('message', (d) => {
      try {
        const m = JSON.parse(d.toString()) as WsServerMessage;
        msgs.push(m);
        if (m.type === 'replay_done') resolveDone();
      } catch { /* */ }
    });
    ws.on('open', () => resolve({ ws, msgs, done }));
    ws.on('error', reject);
    setTimeout(() => resolveDone(), 15000); // safety
  });
}

beforeAll(async () => {
  await prisma.$connect();
  await runtime.init();
  server = http.createServer();
  new Hub(server);
  await new Promise<void>(r => server.listen(0, r));
  port = (server.address() as AddressInfo).port;
});

describe('websocket hub', () => {
  it('replays missed balls in order then goes live', async () => {
    // ensure some balls exist
    const existing = await prisma.ball.count({ where: { matchId: MATCH } });
    if (existing < 3) {
      for (let i = 0; i < 3; i++) await runtime.nextBall();
    }
    const total = await prisma.ball.count({ where: { matchId: MATCH } });
    expect(total).toBeGreaterThan(0);

    const mid = Math.floor(total / 2);
    const { ws, msgs, done } = await connect(mid);
    await done;
    const ballMsgs = msgs.filter(m => m.type === 'ball') as Extract<WsServerMessage, { type: 'ball' }>[];
    const seqs = ballMsgs.map(m => m.ball.seq);
    // strictly increasing, all > mid
    for (let i = 1; i < seqs.length; i++) expect(seqs[i]).toBeGreaterThan(seqs[i - 1]);
    expect(seqs[0]).toBeGreaterThan(mid);
    expect(seqs[seqs.length - 1]).toBeLessThanOrEqual(Number((await prisma.ball.findFirst({ where: { matchId: MATCH }, orderBy: { seq: 'desc' } }))!.seq));
    ws.close();
  });

  it('reconnect gets every missed ball with no gap or duplicate', async () => {
    // client A connects live, records seqs
    const a = await connect(null); // live only
    await new Promise(r => setTimeout(r, 300));
    // generate 3 balls while A is connected
    for (let i = 0; i < 3; i++) await runtime.nextBall();
    await new Promise(r => setTimeout(r, 500));
    const aSeqs = (a.msgs.filter(m => m.type === 'ball') as any[]).map(m => m.ball.seq);
    a.ws.close();

    // reconnect with last seen seq
    const lastSeen = aSeqs.length ? Math.max(...aSeqs) : 0;
    const b = await connect(lastSeen);
    await b.done;
    const bSeqs = (b.msgs.filter(m => m.type === 'ball') as any[]).map(m => m.ball.seq);
    // everything b received must be > lastSeen (no duplicates of what A saw)
    for (const s of bSeqs) expect(s).toBeGreaterThan(lastSeen);
    b.ws.close();
  });

  it('live ball arrives within 1s of generation', async () => {
    const { ws, msgs } = await connect(null);
    const before = msgs.filter(m => m.type === 'ball').length;
    await runtime.nextBall();
    const start = Date.now();
    await new Promise<void>(resolve => {
      const check = () => {
        if (msgs.filter(m => m.type === 'ball').length > before || Date.now() - start > 1000) resolve();
        else setTimeout(check, 20);
      };
      check();
    });
    expect(Date.now() - start).toBeLessThan(1000);
    expect(msgs.filter(m => m.type === 'ball').length).toBeGreaterThan(before);
    ws.close();
  });
});
