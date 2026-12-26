import { prisma } from '../db.js';
import {
  applyBall, newInningsState, setBattingQueue, oversText, runRate,
  type BallFacts, type InningsState,
} from '@krikbuzz/shared';
import { scriptForCycle, SQUADS } from '../cricket/scripts.js';
import type { Match } from '@prisma/client';

function sideFor(innings: 1 | 2, match: Match): 'A' | 'B' {
  const p = match.players as { firstBat: 'A' | 'B' };
  return innings === 1 ? p.firstBat : p.firstBat === 'A' ? 'B' : 'A';
}

function replayInnings(
  balls: { batter: string; nonStriker: string; bowler: string; runsBat: number; extras: number; extraType: string | null; isLegal: boolean; wicketType: string | null; wicketPlayer: string | null; fielder: string | null }[],
  innings: 1 | 2,
  match: Match,
  target: number | null,
): InningsState {
  const squad = SQUADS[sideFor(innings, match)];
  const st = newInningsState(squad.batting[0], squad.batting[1], target);
  setBattingQueue(st, squad.batting.slice(2));
  for (const b of balls) {
    applyBall(st, {
      batter: b.batter, nonStriker: b.nonStriker, bowler: b.bowler,
      runsBat: b.runsBat, extras: b.extras,
      extraType: (b.extraType as BallFacts['extraType']) ?? null,
      isLegal: b.isLegal,
      wicketType: (b.wicketType as BallFacts['wicketType']) ?? null,
      wicketPlayer: b.wicketPlayer, fielder: b.fielder,
    });
  }
  return st;
}

function cardFrom(st: InningsState) {
  return {
    runs: st.runs, wickets: st.wickets, legalBalls: st.legalBalls, overs: oversText(st.legalBalls),
    runRate: runRate(st.runs, st.legalBalls),
    completed: st.completed, endReason: st.endReason ?? null,
    batting: [...st.batting.entries()].map(([name, f]) => ({ name, ...f })),
    bowling: [...st.bowling.entries()].map(([name, f]) => ({ name, ...f })),
    fallOfWickets: st.fallOfWickets,
  };
}

export interface CycleScorecard {
  cycle: number;
  target: number | null;
  inn1Team: string;
  inn2Team: string;
  innings1: ReturnType<typeof cardFrom>;
  innings2: ReturnType<typeof cardFrom> | null;
  finishedAt: string | null;
}

/** Rebuild a full scorecard for any stored cycle by replaying its balls. */
export async function scorecardForCycle(match: Match, cycle: number): Promise<CycleScorecard | null> {
  const balls = await prisma.ball.findMany({
    where: { matchId: match.id, cycle },
    orderBy: { seq: 'asc' },
  });
  if (!balls.length) return null;
  const target = scriptForCycle(cycle).target;
  const inn1 = replayInnings(balls.filter(b => b.innings === 1), 1, match, null);
  const inn2Balls = balls.filter(b => b.innings === 2);
  const inn2 = inn2Balls.length || inn1.completed
    ? replayInnings(inn2Balls, 2, match, target)
    : null;
  return {
    cycle,
    target,
    inn1Team: SQUADS[sideFor(1, match)].team,
    inn2Team: SQUADS[sideFor(2, match)].team,
    innings1: cardFrom(inn1),
    innings2: inn2 ? cardFrom(inn2) : null,
    finishedAt: balls[balls.length - 1].createdAt.toISOString(),
  };
}

export interface CycleResult {
  cycle: number;
  inn1Team: string;
  inn2Team: string;
  innings1: { score: number; wickets: number; overs: string };
  innings2: { score: number; wickets: number; overs: string } | null;
  result: string;          // e.g. "Mumbai Meteors won by 24 runs"
  winner: string | null;   // team name or null for tie
  finishedAt: string | null;
}

/** All completed cycles (cycle < current), most recent first. */
export async function resultsForMatch(match: Match): Promise<CycleResult[]> {
  const cycleRows = await prisma.ball.findMany({
    where: { matchId: match.id, cycle: { lt: match.cycle } },
    select: { cycle: true },
    distinct: ['cycle'],
  });
  const cycles = [...new Set(cycleRows.map(r => r.cycle))].sort((a, b) => b - a);
  const out: CycleResult[] = [];
  for (const cycle of cycles) {
    const card = await scorecardForCycle(match, cycle);
    if (!card?.innings2?.completed) continue;
    const i1 = card.innings1, i2 = card.innings2;
    const t1 = card.inn1Team, t2 = card.inn2Team;
    let result: string; let winner: string | null;
    if (i2.runs > (card.target ?? Infinity)) {
      winner = t2;
      result = `${t2} won by ${10 - i2.wickets} wicket${10 - i2.wickets === 1 ? '' : 's'}`;
    } else if (i1.runs > i2.runs) {
      winner = t1;
      result = `${t1} won by ${i1.runs - i2.runs} run${i1.runs - i2.runs === 1 ? '' : 's'}`;
    } else if (i1.runs === i2.runs) {
      winner = null;
      result = 'Match tied';
    } else {
      winner = null;
      result = 'Match tied';
    }
    out.push({
      cycle,
      inn1Team: t1, inn2Team: t2,
      innings1: { score: i1.runs, wickets: i1.wickets, overs: i1.overs },
      innings2: { score: i2.runs, wickets: i2.wickets, overs: i2.overs },
      result, winner, finishedAt: card.finishedAt,
    });
  }
  return out;
}
