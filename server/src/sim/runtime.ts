import type { Ball, BallFacts, InningsState, Scoreboard, Bucket, WsServerMessage } from '@krikbuzz/shared';
import { applyBall, newInningsState, setBattingQueue, oversText, runRate, requiredRate, MAX_OVERS_T20 } from '@krikbuzz/shared';
import { prisma } from '../db.js';
import type { Prisma } from '@prisma/client';
import { log } from '../log.js';
import { scriptForCycle, SQUADS, type MatchScript, type ScriptBall } from '../cricket/scripts.js';
import type { Match } from '@prisma/client';

const MATCH_ID = 'demo';
const ADJACENT: Record<Bucket, Bucket[]> = { '0-5': ['6-10'], '6-10': ['0-5', '11+'], '11+': ['6-10'] };

export interface RuntimeState {
  match: Match;
  script: MatchScript;
  cursor: number;               // index into flattened script balls for current cycle
  innings1: InningsState;
  innings2: InningsState | null;
  activeInnings: 1 | 2;
  deliveriesInOver: number;     // deliveries (legal + extras) in current over
  currentBowler: string;
  lastSeq: number;
  flatScript: ScriptBall[];
  finishedAt: number | null;
}

function flatten(script: MatchScript): ScriptBall[] {
  return [...script.innings1, ...script.innings2];
}

function sideFor(innings: 1 | 2, match: Match): 'A' | 'B' {
  const p = match.players as { firstBat: 'A' | 'B' };
  return innings === 1 ? p.firstBat : p.firstBat === 'A' ? 'B' : 'A';
}

function squadFor(side: 'A' | 'B') {
  return SQUADS[side];
}

function battingSquad(innings: 1 | 2, match: Match) {
  return squadFor(sideFor(innings, match));
}
function bowlingSquad(innings: 1 | 2, match: Match) {
  return squadFor(sideFor(innings, match) === 'A' ? 'B' : 'A');
}

export class MatchRuntime {
  state: RuntimeState | null = null;
  private listeners = new Set<(msg: WsServerMessage) => void>();
  private lastOpenSig = '';

  onEvent(fn: (msg: WsServerMessage) => void) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit(msg: WsServerMessage) { for (const fn of this.listeners) { try { fn(msg); } catch { /* */ } } }

  async init() {
    let match = await prisma.match.findUnique({ where: { id: MATCH_ID } });
    if (!match) {
      const firstBat = Math.random() < 0.5 ? 'A' : 'B';
      match = await prisma.match.create({
        data: {
          id: MATCH_ID,
          name: `${SQUADS.A.team} vs ${SQUADS.B.team}`,
          battingTeam: SQUADS[firstBat].team,
          bowlingTeam: SQUADS[firstBat === 'A' ? 'B' : 'A'].team,
          players: { A: SQUADS.A, B: SQUADS.B, firstBat } as unknown as Prisma.InputJsonValue,
          status: 'live',
        },
      });
    }
    await this.loadState(match);
  }

  private async loadState(match: Match) {
    const script = scriptForCycle(match.cycle);
    const flat = flatten(script);
    const cycleBalls = await prisma.ball.findMany({
      where: { matchId: match.id, cycle: match.cycle },
      orderBy: { seq: 'asc' },
    });
    const cursor = cycleBalls.length;

    // rebuild innings states by replaying stored balls of this cycle
    const inn1Balls = cycleBalls.filter(b => b.innings === 1);
    const inn2Balls = cycleBalls.filter(b => b.innings === 2);
    const sq1 = battingSquad(1, match);
    const innings1 = newInningsState(sq1.batting[0], sq1.batting[1], null);
    setBattingQueue(innings1, sq1.batting.slice(2));
    for (const b of inn1Balls) this.replayBall(innings1, b);
    let innings2: InningsState | null = null;
    if (inn2Balls.length || innings1.completed) {
      const sq2 = battingSquad(2, match);
      innings2 = newInningsState(sq2.batting[0], sq2.batting[1], script.target);
      setBattingQueue(innings2, sq2.batting.slice(2));
      for (const b of inn2Balls) this.replayBall(innings2, b);
    }

    const last = cycleBalls[cycleBalls.length - 1];
    const activeInnings: 1 | 2 = last ? (last.innings as 1 | 2) : 1;
    let deliveriesInOver = 0;
    if (last) {
      const total = await prisma.ball.count({ where: { matchId: match.id, cycle: match.cycle, innings: last.innings, over: last.over } });
      const legal = await prisma.ball.count({ where: { matchId: match.id, cycle: match.cycle, innings: last.innings, over: last.over, isLegal: true } });
      deliveriesInOver = legal >= 6 ? 0 : total;
    }

    this.state = {
      match, script, cursor: Math.min(cursor, flat.length),
      innings1, innings2, activeInnings, deliveriesInOver,
      currentBowler: last?.bowler ?? '',
      lastSeq: Number(last?.seq ?? 0n),
      flatScript: flat,
      finishedAt: match.status === 'finished' ? Date.now() : null,
    };
  }

  private replayBall(s: InningsState, b: { batter: string; nonStriker: string; bowler: string; runsBat: number; extras: number; extraType: string | null; isLegal: boolean; wicketType: string | null; wicketPlayer: string | null; fielder: string | null }) {
    applyBall(s, {
      batter: b.batter, nonStriker: b.nonStriker, bowler: b.bowler,
      runsBat: b.runsBat, extras: b.extras,
      extraType: (b.extraType as BallFacts['extraType']) ?? null,
      isLegal: b.isLegal,
      wicketType: (b.wicketType as BallFacts['wicketType']) ?? null,
      wicketPlayer: b.wicketPlayer, fielder: b.fielder,
    });
  }

  private activeState(): InningsState {
    const s = this.state!;
    if (s.activeInnings === 2 && s.innings2) return s.innings2;
    return s.innings1;
  }

  /** Next over fans may predict: first over (in sequence) with zero deliveries. */
  openOver(): { innings: number; over: number } | null {
    const s = this.state;
    if (!s || s.match.status === 'finished') return null;
    for (const inn of [1, 2] as const) {
      const st = inn === 1 ? s.innings1 : s.innings2;
      if (!st || st.completed || st.legalBalls >= MAX_OVERS_T20 * 6) continue;
      const d = inn === s.activeInnings ? s.deliveriesInOver : 0;
      const currentOver = Math.floor(st.legalBalls / 6) + 1; // over in play or about to start
      if (d > 0) {
        // current over is locked — fans predict the next one
        const next = currentOver + 1;
        if (next <= MAX_OVERS_T20) return { innings: inn, over: next };
        if (inn === 1) return { innings: 2, over: 1 }; // final over of innings 1 -> chase opener
        return null;
      }
      if (currentOver <= MAX_OVERS_T20) return { innings: inn, over: currentOver };
    }
    return null;
  }

  /** Generate + persist + publish the next ball. Returns the stored Ball or null. */
  async nextBall(): Promise<Ball | null> {
    const s = this.state;
    if (!s) return null;
    if (s.match.status === 'finished') {
      if (s.finishedAt && Date.now() - s.finishedAt > 20000) await this.nextCycle();
      return null;
    }
    const next = s.flatScript[s.cursor];
    if (!next) { await this.nextCycle(); return null; }

    const innState = next.innings === 1 ? s.innings1 : (s.innings2 ??= this.freshInnings2(s.match, s.script));
    if (next.innings === 2 && s.activeInnings === 1) {
      s.activeInnings = 2;
      s.deliveriesInOver = 0;
      const bat = battingSquad(2, s.match);
      const bowl = bowlingSquad(2, s.match);
      await prisma.match.update({
        where: { id: s.match.id },
        data: { status: 'live', target: s.script.target, battingTeam: bat.team, bowlingTeam: bowl.team },
      });
      s.match = await prisma.match.findUniqueOrThrow({ where: { id: s.match.id } });
      this.emit({ type: 'scoreboard', scoreboard: this.scoreboard() });
    }

    const f = next.facts;
    const res = applyBall(innState, f);

    // totals snapshot after this ball
    const totalRuns = innState.runs;
    const totalWickets = innState.wickets;
    const legalBalls = innState.legalBalls;
    const target = next.innings === 2 ? s.script.target : null;

    const ballInOver = s.deliveriesInOver + 1;
    const overNum = next.over;

    // atomic seq allocation + insert in one transaction
    const ball = await prisma.$transaction(async (tx) => {
      const m = await tx.match.update({
        where: { id: s.match.id },
        data: { lastSeq: { increment: 1 } },
        select: { lastSeq: true },
      });
      const seq = m.lastSeq;
      return tx.ball.create({
        data: {
          matchId: s.match.id, seq, cycle: s.match.cycle,
          innings: next.innings, over: overNum, ballInOver,
          batter: f.batter, nonStriker: f.nonStriker, bowler: f.bowler,
          runsBat: f.runsBat, extras: f.extras,
          extraType: f.extraType, isLegal: f.isLegal,
          wicketType: f.wicketType ?? null, wicketPlayer: f.wicketPlayer ?? null, fielder: f.fielder ?? null,
          totalRuns, totalWickets, legalBalls, target,
          commentary: templateCommentary(f),
        },
      });
    });

    s.cursor += 1;
    s.deliveriesInOver += 1;
    s.currentBowler = f.bowler;
    s.lastSeq = Number(ball.seq);
    if (res.overComplete || res.inningsComplete) s.deliveriesInOver = 0;

    const out = this.toWireBall(ball);
    this.emit({ type: 'ball', ball: out });
    this.emit({ type: 'scoreboard', scoreboard: this.scoreboard() });
    const open = this.openOver();
    const sig = open ? `${open.innings}:${open.over}` : 'none';
    if (sig !== this.lastOpenSig) {
      this.lastOpenSig = sig;
      this.emit({ type: 'prediction_window', openOver: open });
    }

    // side effects (non-blocking)
    if (res.overComplete || res.inningsComplete) {
      void this.scoreOver(next.innings, overNum);
    }
    if (res.inningsComplete) {
      void this.onInningsEnd(next.innings, innState);
      if (next.innings === 2) {
        s.match.status = 'finished';
        s.finishedAt = Date.now();
        await prisma.match.update({ where: { id: s.match.id }, data: { status: 'finished' } });
        this.emit({ type: 'scoreboard', scoreboard: this.scoreboard() });
      } else {
        // innings break: create innings-2 state now so over 1 of the chase
        // is predictable during the break (<= one ball interval)
        s.innings2 ??= this.freshInnings2(s.match, s.script);
        await prisma.match.update({ where: { id: s.match.id }, data: { status: 'innings_break' } });
        s.match.status = 'innings_break';
        this.emit({ type: 'scoreboard', scoreboard: this.scoreboard() });
      }
    }
    return out;
  }

  private freshInnings2(match: Match, script: MatchScript): InningsState {
    const sq = battingSquad(2, match);
    const s = newInningsState(sq.batting[0], sq.batting[1], script.target);
    setBattingQueue(s, sq.batting.slice(2));
    return s;
  }

  private async nextCycle() {
    const s = this.state!;
    const newCycle = s.match.cycle + 1;
    await prisma.match.update({ where: { id: s.match.id }, data: { cycle: newCycle, status: 'live', target: null } });
    const match = await prisma.match.findUniqueOrThrow({ where: { id: s.match.id } });
    log.info({ cycle: newCycle }, 'new match cycle');
    await this.loadState(match);
    this.state!.finishedAt = null;
  }

  private async scoreOver(innings: number, over: number) {
    const s = this.state!;
    const agg = await prisma.ball.aggregate({
      _sum: { runsBat: true, extras: true },
      where: { matchId: s.match.id, cycle: s.match.cycle, innings, over },
    });
    const runs = (agg._sum.runsBat ?? 0) + (agg._sum.extras ?? 0);
    const bucket: Bucket = runs <= 5 ? '0-5' : runs <= 10 ? '6-10' : '11+';
    const preds = await prisma.prediction.findMany({
      where: { matchId: s.match.id, cycle: s.match.cycle, innings, over, scored: false },
    });
    for (const p of preds) {
      const pts = p.bucket === bucket ? 10 : ADJACENT[p.bucket as Bucket]?.includes(bucket) ? 3 : 0;
      await prisma.prediction.update({
        where: { id: p.id },
        data: { scored: true, points: pts, correct: p.bucket === bucket },
      });
    }
    if (preds.length) {
      const lb = await this.leaderboard(null);
      this.emit({ type: 'leaderboard', leaderboard: lb });
    }
  }

  async onInningsEnd(innings: number, state: InningsState) {
    const s = this.state!;
    // pick highlights from data; LLM words them later (summary.ts listens via event)
    const top = [...state.batting.entries()].sort((a, b) => b[1].runs - a[1].runs)[0];
    const bestBowler = [...state.bowling.entries()].sort((a, b) => b[1].wickets - a[1].wickets || a[1].runs - b[1].runs)[0];
    const highlights = [
      `${top?.[0] ?? 'The batter'} top scored with ${top?.[1].runs ?? 0} runs`,
      `${bestBowler?.[0] ?? 'The bowler'} took ${bestBowler?.[1].wickets ?? 0} wicket(s)`,
      `Innings ended ${state.endReason === 'target' ? 'with the target chased' : state.endReason === 'all_out' ? 'all out' : 'after 20 overs'} at ${state.runs}/${state.wickets}`,
    ];
    await prisma.inningsSummary.upsert({
      where: { matchId_cycle_innings: { matchId: s.match.id, cycle: s.match.cycle, innings } },
      create: { matchId: s.match.id, cycle: s.match.cycle, innings, highlights },
      update: { highlights },
    });
    this.emit({ type: 'summary', innings, highlights });
    // queue LLM rewording (non-blocking)
    void import('../llm/summary.js').then(m => m.maybeReword(s.match.id, s.match.cycle, innings)).catch(() => {});
  }

  scoreboard(): Scoreboard {
    const s = this.state!;
    const inn = s.activeInnings === 2 && s.innings2 ? s.innings2 : s.innings1;
    const L = inn.legalBalls;
    const target = s.activeInnings === 2 ? s.script.target : null;
    const need = target != null ? Math.max(0, target - inn.runs) : null;
    const ballsLeft = Math.max(0, MAX_OVERS_T20 * 6 - L);
    const oversNum = Math.floor(L / 6);
    return {
      matchId: s.match.id,
      status: s.match.status as Scoreboard['status'],
      cycle: s.match.cycle,
      innings: s.activeInnings,
      currentInnings: s.activeInnings,
      currentOver: Math.min(MAX_OVERS_T20, oversNum + 1),
      openOver: this.openOver(),
      battingTeam: s.match.battingTeam,
      bowlingTeam: s.match.bowlingTeam,
      target,
      score: inn.runs,
      wickets: inn.wickets,
      overs: oversText(L),
      runRate: runRate(inn.runs, L),
      requiredRate: requiredRate(inn.runs, inn.wickets, L, target),
      ballsLeft,
      need,
      striker: inn.striker,
      nonStriker: inn.nonStriker,
      bowler: s.currentBowler,
      lastSeq: s.lastSeq,
      inningsEnds: this.inningsEnds(),
    };
  }

  private inningsEnds() {
    const s = this.state!;
    const ends: { innings: number; score: number; wickets: number; overs: string }[] = [];
    if (s.innings1.completed || s.innings1.legalBalls > 0) {
      ends.push({ innings: 1, score: s.innings1.runs, wickets: s.innings1.wickets, overs: oversText(s.innings1.legalBalls) });
    }
    if (s.innings2 && (s.innings2.completed || s.innings2.legalBalls > 0)) {
      ends.push({ innings: 2, score: s.innings2.runs, wickets: s.innings2.wickets, overs: oversText(s.innings2.legalBalls) });
    }
    return ends;
  }

  async leaderboard(callerId: string | null) {
    const s = this.state!;
    const rows = await prisma.prediction.groupBy({
      by: ['userId'],
      where: { matchId: s.match.id, cycle: s.match.cycle },
      _sum: { points: true },
      _count: { _all: true },
    });
    const correct = await prisma.prediction.groupBy({
      by: ['userId'],
      where: { matchId: s.match.id, cycle: s.match.cycle, correct: true },
      _count: { _all: true },
    });
    const correctMap = new Map(correct.map(c => [c.userId, c._count._all]));
    const users = await prisma.user.findMany({ where: { id: { in: rows.map(r => r.userId) } }, select: { id: true, name: true, createdAt: true } });
    const userMap = new Map(users.map(u => [u.id, u]));
    const list = rows.map(r => ({
      userId: r.userId,
      name: userMap.get(r.userId)?.name ?? 'fan',
      points: r._sum.points ?? 0,
      correct: correctMap.get(r.userId) ?? 0,
      predictions: r._count._all,
      createdAt: userMap.get(r.userId)?.createdAt ?? new Date(0),
    }));
    list.sort((a, b) => b.points - a.points || b.correct - a.correct || a.createdAt.getTime() - b.createdAt.getTime());
    return list.map((r, i) => ({
      userId: r.userId, name: r.name, points: r.points, correct: r.correct,
      predictions: r.predictions, rank: i + 1, isYou: callerId === r.userId,
    }));
  }

  private toWireBall(b: { id: bigint; matchId: string; seq: bigint; cycle: number; innings: number; over: number; ballInOver: number; batter: string; nonStriker: string; bowler: string; runsBat: number; extras: number; extraType: string | null; isLegal: boolean; wicketType: string | null; wicketPlayer: string | null; fielder: string | null; totalRuns: number; totalWickets: number; legalBalls: number; target: number | null; commentary: string | null; createdAt: Date }): Ball {
    return {
      seq: Number(b.seq), matchId: b.matchId, cycle: b.cycle,
      innings: b.innings as 1 | 2, over: b.over, ballInOver: b.ballInOver,
      batter: b.batter, nonStriker: b.nonStriker, bowler: b.bowler,
      runsBat: b.runsBat, extras: b.extras,
      extraType: (b.extraType as Ball['extraType']) ?? null,
      isLegal: b.isLegal,
      wicketType: b.wicketType, wicketPlayer: b.wicketPlayer, fielder: b.fielder,
      totalRuns: b.totalRuns, totalWickets: b.totalWickets, legalBalls: b.legalBalls,
      target: b.target, commentary: b.commentary, createdAt: b.createdAt.toISOString(),
    };
  }

  ballToWire(b: Parameters<MatchRuntime['toWireBall']>[0]): Ball { return this.toWireBall(b); }
}

// Instant template commentary — always available, never blocks the feed.
export function templateCommentary(f: BallFacts): string {
  const runs = f.runsBat + f.extras;
  if (f.wicketType === 'runout') return `${f.wicketPlayer ?? f.nonStriker} run out — big moment! ${f.bowler} stays quiet.`;
  if (f.wicketType) {
    const how = f.wicketType === 'bowled' ? 'bowled' : f.wicketType === 'caught' ? `caught${f.fielder ? ` by ${f.fielder}` : ''}` : f.wicketType === 'lbw' ? 'lbw' : f.wicketType === 'stumped' ? 'stumped' : 'hit wicket';
    return `${f.wicketPlayer ?? f.batter} ${how} off ${f.bowler}! Huge wicket.`;
  }
  if (f.extraType === 'wide') return `Wide! ${f.bowler} strays down the leg side.`;
  if (f.extraType === 'noball') return `No-ball from ${f.bowler}! Free hit.`;
  if (f.extraType === 'bye' || f.extraType === 'legbye') return `${f.extraType === 'bye' ? 'Bye' : 'Leg bye'} for ${runs} — ${f.bowler} beaten.`;
  if (f.runsBat === 4) return `${f.batter} finds the gap — FOUR!`;
  if (f.runsBat === 6) return `${f.batter} launches it — SIX! The crowd goes wild.`;
  if (f.runsBat === 0) return `Dot ball. ${f.bowler} wins the exchange.`;
  return `${f.batter} works it away for ${f.runsBat}.`;
}

export const runtime = new MatchRuntime();
