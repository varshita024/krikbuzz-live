import type { Server } from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import type { IncomingMessage } from 'http';
import { prisma } from '../db.js';
import { log } from '../log.js';
import { runtime } from '../sim/runtime.js';
import type { WsServerMessage } from '@krikbuzz/shared';
import { redis } from './redis.js';

const PING_INTERVAL_MS = 30_000;
const MAX_BUFFERED = 1024 * 1024; // 1MB — drop badly backed-up sockets

interface Client {
  ws: WebSocket;
  matchId: string;
  syncing: boolean;
  buffer: WsServerMessage[];
  alive: boolean;
  lastSeenSeq: number;
}

export class Hub {
  private wss: WebSocketServer;
  private clients = new Set<Client>();
  private heartbeat: NodeJS.Timeout;

  constructor(server: Server) {
    this.wss = new WebSocketServer({ server, path: '/ws', maxPayload: 64 * 1024 });
    this.wss.on('connection', (ws, req) => void this.onConnection(ws, req));
    this.heartbeat = setInterval(() => this.ping(), PING_INTERVAL_MS);
    this.heartbeat.unref();
    // engine events -> fanout (through redis pub/sub when configured)
    runtime.onEvent((msg) => this.publish('demo', msg));
    void redis?.subscribe((matchId, msg) => this.fanoutLocal(matchId, msg));
  }

  private async onConnection(ws: WebSocket, req: IncomingMessage) {
    const url = new URL(req.url || '', 'http://localhost');
    const matchId = url.searchParams.get('matchId') || 'demo';
    const sinceParam = url.searchParams.get('since');
    const since = sinceParam == null ? null : Math.max(0, parseInt(sinceParam, 10) || 0);

    const client: Client = { ws, matchId, syncing: true, buffer: [], alive: true, lastSeenSeq: since ?? 0 };
    this.clients.add(client);

    ws.on('pong', () => { client.alive = true; });
    ws.on('message', (data) => {
      try {
        const msg = JSON.parse(data.toString());
        if (msg?.type === 'ping') this.send(client, { type: 'pong' });
      } catch { /* ignore */ }
    });
    ws.on('close', () => this.clients.delete(client));
    ws.on('error', () => this.clients.delete(client));

    // ---- replay-then-live handshake ----
    try {
      if (since != null) {
        // since=0 -> everything; since=N -> everything after N
        const rows = await prisma.ball.findMany({
          where: { matchId, seq: { gt: BigInt(since) } },
          orderBy: { seq: 'asc' },
          take: 5000,
        });
        const sentSeqs = new Set<bigint>();
        for (const b of rows) {
          sentSeqs.add(b.seq);
          client.lastSeenSeq = Math.max(client.lastSeenSeq, Number(b.seq));
          this.send(client, { type: 'ball', ball: runtime.ballToWire(b as never) });
        }
        this.send(client, { type: 'replay_done', from: since, sent: rows.length });
        // flush buffered live balls, skipping seqs already replayed
        const rest = client.buffer.filter(m => !(m.type === 'ball' && sentSeqs.has(BigInt(m.ball.seq))));
        client.buffer = [];
        for (const m of rest) this.send(client, m);
      } else {
        // no `since` -> live only; still flush buffer (which is everything that arrived during sync)
        const rest = client.buffer; client.buffer = [];
        for (const m of rest) this.send(client, m);
      }
    } catch (e) {
      log.warn({ err: e }, 'ws replay failed');
    }
    client.syncing = false;
    // send current scoreboard so the client can paint immediately
    this.send(client, { type: 'scoreboard', scoreboard: runtime.scoreboard() });
    this.send(client, { type: 'prediction_window', openOver: runtime.openOver() });
  }

  private send(client: Client, msg: WsServerMessage) {
    if (client.ws.readyState !== WebSocket.OPEN) return;
    if (client.ws.bufferedAmount > MAX_BUFFERED) {
      log.warn({ matchId: client.matchId }, 'dropping backed-up socket');
      client.ws.terminate();
      this.clients.delete(client);
      return;
    }
    client.ws.send(JSON.stringify(msg));
  }

  /** Route an event: syncing clients buffer, live clients get it now. */
  private fanoutLocal(matchId: string, msg: WsServerMessage) {
    for (const c of this.clients) {
      if (c.matchId !== matchId) continue;
      if (c.syncing) c.buffer.push(msg);
      else this.send(c, msg);
    }
  }

  publish(matchId: string, msg: WsServerMessage) {
    const p = redis?.publish(matchId, msg);
    if (!p) { this.fanoutLocal(matchId, msg); return; }
    p.then(ok => { if (!ok) this.fanoutLocal(matchId, msg); })
     .catch(() => this.fanoutLocal(matchId, msg));
  }

  private ping() {
    const now = Date.now();
    for (const c of this.clients) {
      if (!c.alive) { c.ws.terminate(); this.clients.delete(c); continue; }
      c.alive = false;
      try { c.ws.ping(); } catch { /* */ }
    }
    void now;
  }

  get size() { return this.clients.size; }
  close() { clearInterval(this.heartbeat); this.wss.close(); }
}
