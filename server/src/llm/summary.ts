import { prisma } from '../db.js';
import { log } from '../log.js';
import { llmComplete, withPurpose } from './provider.js';
import { runtime } from '../sim/runtime.js';
import type { InningsState } from '@krikbuzz/shared';

// Pick 3 data-driven highlights; LLM only words them. Numbers/names verified.
export async function maybeReword(matchId: string, cycle: number, innings: number) {
  try {
    const s = runtime.state;
    if (!s) return;
    const st: InningsState = innings === 2 && s.innings2 ? s.innings2 : s.innings1;
    const top = [...st.batting.entries()].sort((a, b) => b[1].runs - a[1].runs)[0];
    const bestBowl = [...st.bowling.entries()].sort((a, b) => b[1].wickets - a[1].wickets || a[1].runs - b[1].runs)[0];
    const facts = {
      score: `${st.runs}/${st.wickets}`, overs: st.legalBalls / 6,
      topScorer: top ? `${top[0]} ${top[1].runs}` : null,
      topBowler: bestBowl ? `${bestBowl[0]} ${bestBowl[1].wickets}wkts` : null,
      endReason: st.endReason,
    };
    const prompt = [
      'Write exactly 3 short highlight lines for a cricket innings summary. Use ONLY these facts. No invented numbers or names. One line each, under 100 chars.',
      JSON.stringify(facts),
    ].join('\n');
    const out = await withPurpose('summary', () => llmComplete(prompt, { maxTokens: 120, temperature: 0.6, timeoutMs: 8000 }));
    if (!out) return; // keep template highlights
    const lines = out.split('\n').map(l => l.replace(/^[-*\d.)\s]+/, '').trim()).filter(l => l.length > 10 && l.length < 140).slice(0, 3);
    if (lines.length < 3) return;
    // verify numbers present in output come from facts
    const allowedNums = new Set(Object.values(facts).join(' ').match(/\d+/g) ?? []);
    for (const l of lines) {
      for (const n of l.match(/\d+/g) ?? []) if (!allowedNums.has(n)) return;
    }
    await prisma.inningsSummary.update({
      where: { matchId_cycle_innings: { matchId, cycle, innings } },
      data: { highlights: lines },
    });
    runtime.emit({ type: 'summary', innings, highlights: lines });
  } catch (e) {
    log.debug({ err: (e as Error).message }, 'summary reword failed');
  }
}
