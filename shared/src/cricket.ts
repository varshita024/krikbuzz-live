// Pure cricket rules. No I/O. Unit tested.

export const MAX_OVERS_T20 = 20;
export const MAX_WICKETS = 10;
export const MAX_BOWLER_OVERS = 4;

export type ExtraType = 'wide' | 'noball' | 'bye' | 'legbye' | null;
export type WicketType = 'bowled' | 'caught' | 'lbw' | 'runout' | 'stumped' | 'hitwicket';
// Wickets credited to the bowler (runout is not).
export const BOWLER_WICKETS: ReadonlySet<WicketType> = new Set(['bowled', 'caught', 'lbw', 'stumped', 'hitwicket']);

export interface BallFacts {
  batter: string;
  nonStriker: string;
  bowler: string;
  runsBat: number;          // runs off the bat (0,1,2,3,4,6 typical)
  extras: number;           // runs from extras (wide penalty = 1)
  extraType: ExtraType;
  isLegal: boolean;         // legal delivery (not wide, not no-ball)
  wicketType?: WicketType | null;
  wicketPlayer?: string | null;  // who got out (defaults to batter)
  fielder?: string | null;
}

export interface BattingFigure { runs: number; balls: number; fours: number; sixes: number; out: boolean }
export interface BowlingFigure { balls: number; runs: number; wickets: number }

export interface InningsState {
  runs: number;
  wickets: number;
  legalBalls: number;       // legal deliveries only
  ballsFaced: number;       // balls faced by current batter pair (for SR)
  striker: string;
  nonStriker: string;
  batting: Map<string, BattingFigure>;
  bowling: Map<string, BowlingFigure>;
  overRuns: number[];       // runs per over (index = over-1), legal overs only? all overs bowled
  currentOver: number;      // 1-based over in progress (legal balls / 6 + 1 capped)
  currentOverRuns: number;
  fallOfWickets: { runs: number; wickets: number; player: string; over: number; ball: number }[];
  completed: boolean;
  endReason?: 'all_out' | 'overs' | 'target';
  target: number | null;
}

export function newInningsState(striker: string, nonStriker: string, target: number | null = null): InningsState {
  return {
    runs: 0, wickets: 0, legalBalls: 0, ballsFaced: 0,
    striker, nonStriker,
    batting: new Map([[striker, { runs: 0, balls: 0, fours: 0, sixes: 0, out: false }], [nonStriker, { runs: 0, balls: 0, fours: 0, sixes: 0, out: false }]]),
    bowling: new Map(),
    overRuns: [], currentOver: 1, currentOverRuns: 0,
    fallOfWickets: [], completed: false, target,
  };
}

export const totalRuns = (f: Pick<BallFacts, 'runsBat' | 'extras'>) => f.runsBat + f.extras;
export const completedRuns = (f: Pick<BallFacts, 'runsBat' | 'extras' | 'extraType'>) =>
  f.runsBat + (f.extraType === 'bye' || f.extraType === 'legbye' ? f.extras : 0);

/** Legal balls faced in the over so far (1..6). */
export function ballsInCurrentOver(s: InningsState): number {
  return s.legalBalls % 6 === 0 && s.legalBalls > 0 ? 6 : s.legalBalls % 6;
}

export function oversText(legalBalls: number): string {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

export function runRate(runs: number, legalBalls: number): number {
  return legalBalls === 0 ? 0 : (runs * 6) / legalBalls;
}

export function requiredRate(runs: number, wickets: number, legalBalls: number, target: number | null): number | null {
  if (target == null) return null;
  const ballsLeft = MAX_OVERS_T20 * 6 - legalBalls;
  const need = target - runs;
  if (need <= 0 || ballsLeft <= 0) return need <= 0 ? 0 : Infinity;
  void wickets;
  return (need * 6) / ballsLeft;
}

/**
 * Apply one delivery to an innings. Returns the SAME state object mutated
 * (callers clone if they need purity) plus flags describing what happened.
 */
export function applyBall(s: InningsState, f: BallFacts): {
  totalRuns: number; isWicket: boolean; overComplete: boolean; inningsComplete: boolean; strikerChanged: boolean;
} {
  const runs = totalRuns(f);
  const isWicket = !!f.wicketType;
  const isLegal = f.isLegal;
  const out: { totalRuns: number; isWicket: boolean; overComplete: boolean; inningsComplete: boolean; strikerChanged: boolean } = {
    totalRuns: runs, isWicket, overComplete: false, inningsComplete: false, strikerChanged: false,
  };
  if (s.completed) return out;

  s.runs += runs;
  s.currentOverRuns += runs;

  // batting figures — batter is credited runs off the bat only;
  // byes/legbyes count for the team but not the batter.
  const batIncr = (name: string) => {
    const fig = s.batting.get(name) ?? { runs: 0, balls: 0, fours: 0, sixes: 0, out: false };
    s.batting.set(name, fig);
    return fig;
  };
  const strikerFig = batIncr(s.striker);
  strikerFig.runs += f.runsBat;
  if (f.runsBat === 4) strikerFig.fours += 1;
  if (f.runsBat === 6) strikerFig.sixes += 1;

  // bowling figures (legal balls only count as balls bowled; byes/legbyes
  // are not the bowler's runs)
  const bowl = s.bowling.get(f.bowler) ?? { balls: 0, runs: 0, wickets: 0 };
  s.bowling.set(f.bowler, bowl);
  bowl.runs += f.runsBat + (f.extraType === 'wide' || f.extraType === 'noball' ? f.extras : 0);
  if (isWicket && f.wicketType && BOWLER_WICKETS.has(f.wicketType)) bowl.wickets += 1;

  if (isLegal) {
    s.legalBalls += 1;
    s.ballsFaced += 1;
    bowl.balls += 1;
    // both batters at the crease face every legal delivery
    strikerFig.balls += 1;
    const nonFig = s.batting.get(s.nonStriker) ?? { runs: 0, balls: 0, fours: 0, sixes: 0, out: false };
    s.batting.set(s.nonStriker, nonFig);
    nonFig.balls += 1;
  }

  // strike rotation: odd completed runs, or end of over
  const odd = completedRuns(f) % 2 === 1;
  if (isWicket) {
    s.wickets += 1;
    const dismissed = f.wicketPlayer ?? s.striker;
    const dFig = s.batting.get(dismissed);
    if (dFig) dFig.out = true;
    s.fallOfWickets.push({
      runs: s.runs, wickets: s.wickets, player: dismissed,
      over: s.currentOver, ball: ballsInCurrentOver(s),
    });
    // dismissed batter was striker (runouts can dismiss the non-striker)
    const next = pickNextBatter(s);
    if (next) {
      s.batting.set(next, { runs: 0, balls: 0, fours: 0, sixes: 0, out: false });
      if (dismissed === s.nonStriker) s.nonStriker = next;
      else s.striker = next;
    }
    out.strikerChanged = true;
  } else if (odd) {
    [s.striker, s.nonStriker] = [s.nonStriker, s.striker];
    out.strikerChanged = true;
  }

  // over completion: 6 legal balls
  if (isLegal && s.legalBalls % 6 === 0) {
    s.overRuns.push(s.currentOverRuns);
    s.currentOverRuns = 0;
    s.currentOver = Math.min(MAX_OVERS_T20, s.currentOver + 1);
    // strike rotates at end of over
    [s.striker, s.nonStriker] = [s.nonStriker, s.striker];
    out.strikerChanged = true;
    out.overComplete = true;
  }

  // innings completion
  if (s.wickets >= MAX_WICKETS) { s.completed = true; s.endReason = 'all_out'; out.inningsComplete = true; }
  else if (s.legalBalls >= MAX_OVERS_T20 * 6) { s.completed = true; s.endReason = 'overs'; out.inningsComplete = true; }
  else if (s.target != null && s.runs >= s.target) { s.completed = true; s.endReason = 'target'; out.inningsComplete = true; }

  return out;
}

function pickNextBatter(s: InningsState): string | null {
  // Engine supplies the next batter via a queue stored outside; here we use a
  // sentinel — the simulator overrides s.striker through setNextBatter queue.
  const q = (s as unknown as { _battingQueue?: string[] })._battingQueue;
  if (q && q.length) return q.shift()!;
  return null;
}
export function setBattingQueue(s: InningsState, names: string[]) {
  (s as unknown as { _battingQueue?: string[] })._battingQueue = [...names];
}

/** Rebuild an innings from stored balls — used to verify running totals. */
export function scorecardFromBalls(balls: BallFactsLite[], initial: { striker: string; nonStriker: string; target?: number | null }): InningsState {
  const s = newInningsState(initial.striker, initial.nonStriker, initial.target ?? null);
  for (const b of balls) {
    applyBall(s, {
      batter: b.batter, nonStriker: b.nonStriker, bowler: b.bowler,
      runsBat: b.runsBat, extras: b.extras, extraType: b.extraType,
      isLegal: b.isLegal,
      wicketType: b.wicketType as WicketType | null | undefined,
      wicketPlayer: b.wicketPlayer, fielder: b.fielder,
    });
  }
  return s;
}

export interface BallFactsLite {
  batter: string; nonStriker: string; bowler: string;
  runsBat: number; extras: number; extraType: ExtraType; isLegal: boolean;
  wicketType?: string | null; wicketPlayer?: string | null; fielder?: string | null;
}
