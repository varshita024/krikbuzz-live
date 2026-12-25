import { createHash } from 'crypto';
import { prisma } from '../db.js';
import { log } from '../log.js';
import { llmComplete, withPurpose } from './provider.js';
import { runtime } from '../sim/runtime.js';
import type { BallFacts } from '@krikbuzz/shared';
import { templateCommentary } from '../sim/runtime.js';

interface QueuedBall { seq: number; facts: BallFacts }
const queue: QueuedBall[] = [];
const FLUSH_SIZE = 12;
let timer: NodeJS.Timeout | null = null;

const factsHash = (f: BallFacts) => createHash('sha1').update(JSON.stringify(f)).digest('hex');

/** Called by the runtime/simulator for every ball. Never blocks the feed. */
export function queueCommentary(seq: number, facts: BallFacts) {
  queue.push({ seq, facts });
  if (queue.length >= FLUSH_SIZE) void flush();
  else if (!timer) timer = setTimeout(() => void flush(), 8000);
}

async function flush() {
  if (timer) { clearTimeout(timer); timer = null; }
  const batch = queue.splice(0, FLUSH_SIZE);
  if (!batch.length) return;
  try {
    await withPurpose('commentary', () => generateBatch(batch));
  } catch (e) {
    log.debug({ err: (e as Error).message }, 'commentary batch failed');
  }
  if (queue.length) void flush();
}

function factsText(f: BallFacts): string {
  return `${f.batter} vs ${f.bowler}: bat ${f.runsBat}, extras ${f.extras} (${f.extraType ?? 'none'}), legal ${f.isLegal}, wicket ${f.wicketType ?? 'no'}${f.wicketPlayer ? ` (${f.wicketPlayer})` : ''}${f.fielder ? ` fielder ${f.fielder}` : ''}`;
}

const CRICKET_WORDS = new Set(['four', 'six', 'dot', 'wide', 'ball', 'huge', 'big', 'wicket', 'boundary', 'massive', 'great', 'brilliant', 'lovely', 'stunning', 'edge', 'single', 'two', 'three', 'runs', 'run', 'over', 'innings', 'crowd', 'crowds', 'stadium', 'fans', 'no', 'yes', 'what', 'that', 'this', 'and', 'the', 'a', 'an', 'of', 'to', 'in', 'is', 'it', 'his', 'her', 'off', 'for', 'with', 'from', 'by', 'at', 'on', 'beaten', 'drives', 'launches', 'finds', 'works', 'timed', 'pure', 'class', 'magic', 'wow', 'unbelievable', 'sensational', 'cracking', 'superb', 'excellent']);

/** Verify an LLM line: numbers and player names must come from the facts, one line, <140 chars. */
function verifyLine(line: string, f: BallFacts): boolean {
  if (!line || line.length > 140 || line.includes('\n')) return false;
  const nums = line.match(/\d+/g) ?? [];
  const factNums = new Set([String(f.runsBat), String(f.extras)]);
  for (const n of nums) if (!factNums.has(n)) return false;
  const factsStr = factsText(f).toLowerCase();
  const tokens = line.split(/\s+/);
  for (let i = 0; i < tokens.length; i++) {
    const w = tokens[i].replace(/[^A-Za-z]/g, '');
    if (!/^[A-Z][a-z]{2,}$/.test(w)) continue;
    if (i === 0) continue; // sentence-initial capital is free
    const lw = w.toLowerCase();
    if (CRICKET_WORDS.has(lw)) continue;
    if (!factsStr.includes(lw)) return false; // invented name -> reject
  }
  return true;
}

async function generateBatch(batch: QueuedBall[]) {
  // check cache first
  const results = new Map<number, string>();
  const missing: QueuedBall[] = [];
  for (const b of batch) {
    const hash = factsHash(b.facts);
    const hit = await prisma.commentaryCache.findUnique({ where: { hash } });
    if (hit) results.set(b.seq, hit.commentary);
    else missing.push(b);
  }
  if (missing.length) {
    const prompt = [
      'You write one-line cricket commentary. For EACH numbered ball below, write ONE line (max 120 chars, no stats beyond the facts, no player names except those given).',
      'Reply with JSON only: {"lines":["...","..."]} with exactly ' + missing.length + ' lines in order.',
      '',
      ...missing.map((b, i) => `${i + 1}. ${factsText(b.facts)}`),
    ].join('\n');
    const out = await llmComplete(prompt, { maxTokens: 120 * missing.length, temperature: 0.8, timeoutMs: 10000, json: true });
    let lines: string[] = [];
    if (out) {
      try {
        const parsed = JSON.parse(out);
        if (Array.isArray(parsed.lines)) lines = parsed.lines.map(String);
      } catch {
        lines = out.split('\n').map(s => s.replace(/^\d+[.)]\s*/, '').trim()).filter(Boolean);
      }
    }
    for (let i = 0; i < missing.length; i++) {
      const b = missing[i];
      let line = lines[i] ?? '';
      if (!verifyLine(line, b.facts)) {
        // fall back to template for this ball and do NOT cache bad output
        line = templateCommentary(b.facts);
      } else {
        const hash = factsHash(b.facts);
        await prisma.commentaryCache.upsert({
          where: { hash },
          create: { hash, commentary: line },
          update: {},
        }).catch(() => {});
      }
      results.set(b.seq, line);
      await prisma.ball.update({ where: { matchId_seq: { matchId: 'demo', seq: BigInt(b.seq) } }, data: { commentary: line } }).catch(() => {});
      runtime.emit({ type: 'commentary', seq: b.seq, commentary: line });
    }
  }
  // also emit cached lines
  for (const b of batch) {
    const line = results.get(b.seq);
    if (line) runtime.emit({ type: 'commentary', seq: b.seq, commentary: line });
  }
}
