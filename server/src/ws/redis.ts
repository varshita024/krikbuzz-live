import { Redis } from 'ioredis';
import type { WsServerMessage } from '@krikbuzz/shared';
import { loadEnv } from '../env.js';
import { log } from '../log.js';

const env = loadEnv();

type Handler = (matchId: string, msg: WsServerMessage) => void;

// Optional Redis layer: pub/sub fan-out across instances + simulator leader lock.
// Everything degrades gracefully when REDIS_URL is unset.
class RedisBus {
  pub: Redis | null = null;
  sub: Redis | null = null;
  private handlers = new Set<Handler>();
  private lockKey = 'krikbuzz:sim:leader';
  private lockToken = Math.random().toString(36).slice(2);
  private lockTtlMs = 4000;

  constructor() {
    if (!env.REDIS_URL) return;
    try {
      this.pub = new Redis(env.REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: 2 });
      this.sub = new Redis(env.REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: 2 });
      this.pub.on('error', (e) => log.warn({ err: e.message }, 'redis pub error'));
      this.sub.on('error', (e) => log.warn({ err: e.message }, 'redis sub error'));
      void this.pub.connect().catch(() => {});
      void this.sub.connect().then(() => {
        this.sub!.psubscribe('match:*', (err) => { if (err) log.warn({ err }, 'psubscribe failed'); });
        this.sub!.on('pmessage', (_pat: string, channel: string, msg: string) => {
          try {
            const matchId = channel.slice('match:'.length);
            const parsed = JSON.parse(msg) as WsServerMessage;
            for (const h of this.handlers) h(matchId, parsed);
          } catch { /* */ }
        });
      }).catch(() => {});
      log.info('redis bus enabled');
    } catch (e) {
      log.warn({ err: e }, 'redis unavailable, running single-node');
      this.pub = this.sub = null;
    }
  }

  subscribe(fn: Handler) { this.handlers.add(fn); }

  async publish(matchId: string, msg: WsServerMessage) {
    if (!this.pub) return false;
    try { await this.pub.publish(`match:${matchId}`, JSON.stringify(msg)); return true; }
    catch { return false; }
  }

  /** Renewable leader lock for the simulator. Returns true if this instance should simulate. */
  async isLeader(): Promise<boolean> {
    if (!this.pub) return true; // single node
    try {
      const res = await this.pub.set(this.lockKey, this.lockToken, 'PX', this.lockTtlMs, 'NX');
      if (res === 'OK') return true;
      const cur = await this.pub.get(this.lockKey);
      if (cur === this.lockToken) {
        await this.pub.pexpire(this.lockKey, this.lockTtlMs);
        return true;
      }
      return false;
    } catch { return true; }
  }

  async release() {
    if (!this.pub) return;
    try { if ((await this.pub.get(this.lockKey)) === this.lockToken) await this.pub.del(this.lockKey); } catch { /* */ }
  }
}

export const redis = new RedisBus();
