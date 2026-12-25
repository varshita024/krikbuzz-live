#!/usr/bin/env tsx
/**
 * Load test: N WebSocket clients on the live link.
 * Reports missed balls, p50/p95/max delivery delay, and first/last client spread.
 *
 * Usage: tsx scripts/loadtest.ts [baseUrl] [clients] [seconds]
 *   default: ws://localhost:3000  50 clients  30s
 */
import WebSocket from 'ws';

const BASE = process.argv[2] || 'ws://localhost:3000';
const CLIENTS = parseInt(process.argv[3] || '50', 10);
const SECONDS = parseInt(process.argv[4] || '30', 10);

interface Stats {
  received: number;
  missed: number;
  delays: number[];
  firstAt: number;
  lastAt: number;
  seqs: Set<number>;
}

const stats: Stats[] = [];
const allSeqs = new Set<number>();
let ballsSeen = 0;

function percentile(arr: number[], p: number): number {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
}

async function main() {
  console.log(`Load test: ${CLIENTS} clients -> ${BASE} for ${SECONDS}s`);

  // Live-only: start each client from the current lastSeq so we measure fan-out delay,
  // not replay time. Get it from the scorecard snapshot endpoint.
  const httpBase = BASE.replace(/^ws/, 'http');
  let since = 0;
  try {
    const res = await fetch(`${httpBase}/api/matches/demo`);
    const j = (await res.json()) as any;
    since = j?.lastSeq ?? j?.scoreboard?.lastSeq ?? 0;
  } catch { /* fall back to full replay */ }
  console.log(`starting at seq ${since}`);

  const sockets: WebSocket[] = [];

  for (let i = 0; i < CLIENTS; i++) {
    const st: Stats = { received: 0, missed: 0, delays: [], firstAt: 0, lastAt: 0, seqs: new Set() };
    stats.push(st);
    const ws = new WebSocket(`${BASE}/ws?matchId=demo&since=${since}`);
    sockets.push(ws);
    ws.on('message', (d) => {
      try {
        const m = JSON.parse(d.toString());
        if (m.type !== 'ball') return;
        const b = m.ball;
        const now = Date.now();
        st.received++;
        st.seqs.add(b.seq);
        allSeqs.add(b.seq);
        if (!st.firstAt) st.firstAt = now;
        st.lastAt = now;
        // delay = now - ball createdAt
        const created = Date.parse(b.createdAt.includes('T') ? b.createdAt : b.createdAt.replace(' ', 'T') + 'Z');
        if (!isNaN(created)) st.delays.push(now - created);
      } catch { /* */ }
    });
    ws.on('error', () => {});
  }

  // let replay finish, then measure live window
  await new Promise(r => setTimeout(r, 5000));
  ballsSeen = allSeqs.size;
  console.log(`replay done-ish: ${ballsSeen} unique seqs across clients`);

  const measureStart = Date.now();
  await new Promise(r => setTimeout(r, SECONDS * 1000));

  // close all
  for (const ws of sockets) ws.close();
  await new Promise(r => setTimeout(r, 500));

  // compute per-client expected seqs: every client should have seen every seq in [min,max] it was connected for
  const allDelays = stats.flatMap(s => s.delays);
  const firsts = stats.map(s => s.firstAt).filter(Boolean);
  const lasts = stats.map(s => s.lastAt).filter(Boolean);

  // missed: for each client, gaps in its seq set within the global range it received
  let totalMissed = 0;
  const minSeq = Math.min(...[...allSeqs]);
  const maxSeq = Math.max(...[...allSeqs]);
  for (const s of stats) {
    if (s.received === 0) { totalMissed += maxSeq - minSeq + 1; continue; }
    const sorted = [...s.seqs].sort((a, b) => a - b);
    // count missing seqs between first and last received
    let expect = sorted[0];
    for (const seq of sorted) {
      while (expect < seq) { totalMissed++; expect++; }
      expect = seq + 1;
    }
    s.missed = totalMissed; // per-client approx (reported globally below)
  }

  console.log('\n=== RESULTS ===');
  console.log(`clients: ${CLIENTS}, duration: ${SECONDS}s`);
  console.log(`unique balls seen (all clients): ${allSeqs.size}`);
  console.log(`total missed deliveries (gap analysis): ${totalMissed}`);
  console.log(`delay p50: ${percentile(allDelays, 50).toFixed(0)}ms`);
  console.log(`delay p95: ${percentile(allDelays, 95).toFixed(0)}ms`);
  console.log(`delay max: ${allDelays.length ? Math.max(...allDelays).toFixed(0) : 0}ms`);
  console.log(`first->last client spread: ${firsts.length && lasts.length ? (Math.max(...lasts) - Math.min(...firsts)) : 0}ms`);
  console.log(`clients with 0 balls: ${stats.filter(s => s.received === 0).length}`);
  console.log(`measure window: ${((Date.now() - measureStart) / 1000).toFixed(1)}s`);
  process.exit(0);
}

main().catch(e => { console.error(e); process.exit(1); });
