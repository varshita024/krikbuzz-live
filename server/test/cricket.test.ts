import { describe, it, expect } from 'vitest';
import {
  applyBall, newInningsState, setBattingQueue, oversText, runRate, requiredRate,
  scorecardFromBalls, MAX_OVERS_T20, type BallFacts,
} from '@krikbuzz/shared';

function ball(partial: Partial<BallFacts>): BallFacts {
  return {
    batter: 'Batter A', nonStriker: 'Batter B', bowler: 'Bowler X',
    runsBat: 0, extras: 0, extraType: null, isLegal: true,
    ...partial,
  };
}

describe('cricket rules', () => {
  it('wides add a run but are not legal deliveries', () => {
    const s = newInningsState('A', 'B');
    const r = applyBall(s, ball({ runsBat: 0, extras: 1, extraType: 'wide', isLegal: false }));
    expect(s.runs).toBe(1);
    expect(s.legalBalls).toBe(0);
    expect(r.overComplete).toBe(false);
  });

  it('no-balls do not count as legal but add penalty + bat runs', () => {
    const s = newInningsState('A', 'B');
    applyBall(s, ball({ runsBat: 4, extras: 1, extraType: 'noball', isLegal: false }));
    expect(s.runs).toBe(5);
    expect(s.legalBalls).toBe(0);
    expect(s.batting.get('A')!.runs).toBe(4); // batter credited bat runs only
    expect(s.batting.get('A')!.balls).toBe(0); // not a ball faced
  });

  it('strike rotates on odd completed runs', () => {
    const s = newInningsState('A', 'B');
    applyBall(s, ball({ runsBat: 1 }));
    expect(s.striker).toBe('B');
    applyBall(s, ball({ runsBat: 2 }));
    expect(s.striker).toBe('B'); // even, no rotation
    applyBall(s, ball({ runsBat: 1 }));
    expect(s.striker).toBe('A');
  });

  it('strike rotates at end of over', () => {
    const s = newInningsState('A', 'B');
    for (let i = 0; i < 6; i++) applyBall(s, ball({ runsBat: 0 }));
    expect(s.striker).toBe('B');
    expect(s.overRuns).toEqual([0]);
    expect(s.currentOver).toBe(2);
  });

  it('byes count for team but not batter, and rotate strike on odd', () => {
    const s = newInningsState('A', 'B');
    applyBall(s, ball({ runsBat: 0, extras: 1, extraType: 'bye', isLegal: true }));
    expect(s.runs).toBe(1);
    expect(s.batting.get('A')!.runs).toBe(0);
    expect(s.striker).toBe('B');
  });

  it('run out is not credited to the bowler', () => {
    const s = newInningsState('A', 'B');
    setBattingQueue(s, ['C']);
    const r = applyBall(s, ball({ wicketType: 'runout', wicketPlayer: 'B', runsBat: 0 }));
    expect(r.isWicket).toBe(true);
    expect(s.wickets).toBe(1);
    expect(s.bowling.get('Bowler X')!.wickets).toBe(0);
    expect(s.nonStriker).toBe('C'); // non-striker replaced
    expect(s.striker).toBe('A');
  });

  it('bowled wicket credits the bowler and brings next batter', () => {
    const s = newInningsState('A', 'B');
    setBattingQueue(s, ['C']);
    applyBall(s, ball({ wicketType: 'bowled', wicketPlayer: 'A', runsBat: 0 }));
    expect(s.bowling.get('Bowler X')!.wickets).toBe(1);
    expect(s.striker).toBe('C');
    expect(s.fallOfWickets[0].player).toBe('A');
  });

  it('innings ends all out at 10 wickets', () => {
    const s = newInningsState('A', 'B');
    setBattingQueue(s, ['C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K']);
    for (let i = 0; i < 10; i++) {
      const r = applyBall(s, ball({ wicketType: 'bowled', wicketPlayer: s.striker, bowler: `B${i}` }));
      if (i === 9) expect(r.inningsComplete).toBe(true);
    }
    expect(s.completed).toBe(true);
    expect(s.endReason).toBe('all_out');
  });

  it('innings ends when target is passed mid-over', () => {
    const s = newInningsState('A', 'B', 5);
    applyBall(s, ball({ runsBat: 4 }));
    applyBall(s, ball({ runsBat: 2 }));
    expect(s.completed).toBe(true);
    expect(s.endReason).toBe('target');
  });

  it('innings ends after 20 overs', () => {
    const s = newInningsState('A', 'B');
    for (let i = 0; i < MAX_OVERS_T20 * 6; i++) applyBall(s, ball({ runsBat: 1 }));
    expect(s.completed).toBe(true);
    expect(s.endReason).toBe('overs');
  });

  it('overs display and run rate', () => {
    expect(oversText(25)).toBe('4.1');
    expect(runRate(100, 60)).toBeCloseTo(10);
    expect(runRate(0, 0)).toBe(0);
  });

  it('required rate', () => {
    expect(requiredRate(100, 3, 60, 180)).toBeCloseTo(8);
    expect(requiredRate(200, 0, 120, 180)).toBe(0);
    expect(requiredRate(100, 0, 120, 180)).toBe(Infinity);
    expect(requiredRate(100, 0, 60, null)).toBeNull();
  });

  it('scorecard rebuild from stored balls matches running totals', () => {
    const events: BallFacts[] = [];
    const s = newInningsState('A', 'B', null);
    setBattingQueue(s, ['C', 'D']);
    const outcomes = [1, 4, 0, 6, 1, 2, 0, 1, 4, 1, 1, 3, 0, 2, 6, 1, 0, 1, 1, 2, 4, 0, 1, 1];
    for (const r of outcomes) {
      const f = ball({ runsBat: r });
      events.push({ ...f });
      applyBall(s, f);
    }
    const rebuilt = scorecardFromBalls(
      events.map(e => ({ batter: e.batter, nonStriker: e.nonStriker, bowler: e.bowler, runsBat: e.runsBat, extras: e.extras, extraType: e.extraType, isLegal: e.isLegal, wicketType: e.wicketType ?? null, wicketPlayer: e.wicketPlayer ?? null, fielder: e.fielder ?? null })),
      { striker: 'A', nonStriker: 'B' },
    );
    // rebuild has no batting queue so striker names may differ after wickets — but no wickets here
    expect(rebuilt.runs).toBe(s.runs);
    expect(rebuilt.wickets).toBe(s.wickets);
    expect(rebuilt.legalBalls).toBe(s.legalBalls);
    expect(rebuilt.overRuns).toEqual(s.overRuns);
    expect(rebuilt.batting.get('A')!.runs).toBe(s.batting.get('A')!.runs);
  });
});
