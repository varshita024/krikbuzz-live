import type { BallFacts, WicketType } from '@krikbuzz/shared';
import { applyBall, newInningsState, setBattingQueue, MAX_OVERS_T20, MAX_WICKETS } from '@krikbuzz/shared';

// Deterministic mulberry32 PRNG — scripts are identical on every run/restart.
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface Squad {
  team: string;
  batting: string[];
  bowling: string[];
}

export const SQUADS: Record<'A' | 'B', Squad> = {
  A: {
    team: 'Mumbai Meteors',
    batting: ['Aarav Dev', 'Vihaan Rao', 'Arjun Menon', 'Kabir Sethi', 'Reyansh Bose', 'Dhruv Nair', 'Ishaan Kulkarni', 'Mythri Shah', 'Zoya Khan', 'Advik Joshi', 'Sara Ali'],
    bowling: ['Rohan Iyer', 'Kunal Patil', 'Dev Malhotra', 'Nikhil Rane', 'Farhan Qureshi'],
  },
  B: {
    team: 'Delhi Dynamos',
    batting: ['Rudra Sen', 'Yash Thakur', 'Om Sharma', 'Neil D\'Souza', 'Ayaan Khan', 'Kiara Reddy', 'Veer Malhotra', 'Anaya Iyer', 'Zayn Patel', 'Rhea Kapoor', 'Arnav Gill'],
    bowling: ['Samar Khan', 'Jatin Verma', 'Rizwan Sheikh', 'Tarun Das', 'Aditi Nambiar'],
  },
};

export interface ScriptBall {
  innings: 1 | 2;
  over: number; // 1-based
  facts: BallFacts;
}
export interface MatchScript {
  index: number;
  innings1: ScriptBall[];
  innings2: ScriptBall[];
  target: number;
  totalBalls: number;
}

const WICKET_TYPES: WicketType[] = ['bowled', 'caught', 'lbw', 'caught', 'runout', 'stumped'];
const FIELDERS = ['point', 'cover', 'mid-off', 'long-on', 'fine leg', 'third man', 'midwicket', 'square leg'];

function pickBowlerPlan(bowlers: string[]): string[] {
  // 5 bowlers x 4 overs, no bowler in consecutive overs
  const plan: string[] = [];
  for (let rep = 0; rep < 4; rep++) {
    for (const b of bowlers) plan.push(b);
  }
  return plan;
}

function genInnings(
  rng: () => number,
  inningsNo: 1 | 2,
  bat: Squad,
  bowl: Squad,
  target: number | null,
): ScriptBall[] {
  const balls: ScriptBall[] = [];
  const state = newInningsState(bat.batting[0], bat.batting[1], target);
  setBattingQueue(state, bat.batting.slice(2));
  const plan = pickBowlerPlan(bowl.bowling);
  let planIdx = 0;
  let deliveriesInOver = 0;

  while (!state.completed) {
    if (state.legalBalls >= MAX_OVERS_T20 * 6) break;
    const overNum = Math.min(MAX_OVERS_T20, Math.floor(state.legalBalls / 6) + 1);
    if (deliveriesInOver >= 6 && state.legalBalls % 6 === 0) deliveriesInOver = 0;

    const r = rng();
    // extras ~7% of deliveries
    if (r < 0.035) {
      // wide
      balls.push({
        innings: inningsNo, over: overNum,
        facts: {
          batter: state.striker, nonStriker: state.nonStriker, bowler: plan[planIdx % plan.length],
          runsBat: 0, extras: 1, extraType: 'wide', isLegal: false,
        },
      });
      applyBall(state, balls[balls.length - 1].facts);
      deliveriesInOver += 1;
      continue;
    }
    if (r < 0.05) {
      // no-ball: penalty + maybe bat runs; does not count as legal
      const batRuns = rng() < 0.5 ? [1, 2, 4, 6][Math.floor(rng() * 4)] : 0;
      balls.push({
        innings: inningsNo, over: overNum,
        facts: {
          batter: state.striker, nonStriker: state.nonStriker, bowler: plan[planIdx % plan.length],
          runsBat: batRuns, extras: 1, extraType: 'noball', isLegal: false,
        },
      });
      applyBall(state, balls[balls.length - 1].facts);
      deliveriesInOver += 1;
      continue;
    }
    if (r < 0.055) {
      // bye / leg bye (legal, counts as a ball)
      const bye = rng() < 0.5;
      balls.push({
        innings: inningsNo, over: overNum,
        facts: {
          batter: state.striker, nonStriker: state.nonStriker, bowler: plan[planIdx % plan.length],
          runsBat: 0, extras: rng() < 0.7 ? 1 : 2, extraType: bye ? 'bye' : 'legbye', isLegal: true,
        },
      });
      applyBall(state, balls[balls.length - 1].facts);
      deliveriesInOver += 1;
      continue;
    }

    // legal delivery
    const legalR = rng();
    let runsBat: number;
    if (legalR < 0.24) runsBat = 0;
    else if (legalR < 0.44) runsBat = 1;
    else if (legalR < 0.56) runsBat = 2;
    else if (legalR < 0.61) runsBat = 3;
    else if (legalR < 0.80) runsBat = 4;
    else runsBat = 6;

    // wicket ~8% of legal balls, not when only 2 wickets remain buffer for all-out pacing
    let wicketType: WicketType | null = null;
    let wicketPlayer: string | null = null;
    let fielder: string | null = null;
    if (rng() < 0.08 && state.wickets < MAX_WICKETS) {
      wicketType = WICKET_TYPES[Math.floor(rng() * WICKET_TYPES.length)];
      // runout can dismiss the non-striker
      if (wicketType === 'runout' && rng() < 0.4) {
        wicketPlayer = state.nonStriker;
        fielder = FIELDERS[Math.floor(rng() * FIELDERS.length)];
      } else {
        wicketPlayer = state.striker;
        fielder = wicketType === 'bowled' || wicketType === 'lbw' || wicketType === 'stumped' ? null : FIELDERS[Math.floor(rng() * FIELDERS.length)];
      }
      // bowler change at over boundary handled below
    }

    balls.push({
      innings: inningsNo, over: overNum,
      facts: {
        batter: state.striker, nonStriker: state.nonStriker, bowler: plan[planIdx % plan.length],
        runsBat, extras: 0, extraType: null, isLegal: true,
        wicketType, wicketPlayer, fielder,
      },
    });
    applyBall(state, balls[balls.length - 1].facts);
    deliveriesInOver += 1;

    // rotate bowler plan at over boundary (after 6 legal balls)
    if (state.legalBalls % 6 === 0 && !state.completed) planIdx += 1;
  }

  return balls;
}

export function buildScript(index: number): MatchScript {
  // cycle c uses script (c-1) % 3, seed derived from index
  const seed = 1000 + index * 7919;
  const rng = mulberry32(seed);
  const aBat = rng() < 0.5;
  const bat1 = aBat ? SQUADS.A : SQUADS.B;
  const bat2 = aBat ? SQUADS.B : SQUADS.A;

  const innings1 = genInnings(rng, 1, bat1, bat2, null);
  // target = innings 1 total + 1; compute via replay
  const s1 = newInningsState(bat1.batting[0], bat1.batting[1], null);
  for (const b of innings1) applyBall(s1, b.facts);
  const target = s1.runs + 1;

  const innings2 = genInnings(rng, 2, bat2, bat1, target);
  return { index, innings1, innings2, target, totalBalls: innings1.length + innings2.length };
}

export const SCRIPT_COUNT = 3;
export function scriptForCycle(cycle: number): MatchScript {
  return buildScript(((cycle - 1) % SCRIPT_COUNT + SCRIPT_COUNT) % SCRIPT_COUNT);
}
