'use strict';
const db = require('./db');
const llm = require('./llm');

const MAX_OVERS = 20;
const MAX_WICKETS = 10;
const BAT_POOL = ['V Kohli', 'R Sharma', 'S Gill', 'I Kishan', 'KL Rahul', 'Shubman Gill', 'R Pant', 'Ishan Kishan', 'Hardik Pandya', 'R Ashwin', 'D Padikkal', 'R Gaikwad', 'N Pooran', 'S Iyer', 'D Mitchell', 'A Carey', 'J Bumrah', 'M Siraj'];
const BOWLERS = ['J Bumrah', 'M Siraj', 'K Yadav', 'R Ashwin', 'I Sharma', 'Arshdeep Singh', 'Mohammed Shami', 'Kuldeep Yadav'];

function oversText(legalBalls) {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}
function bucketOfRuns(runs) { return runs <= 5 ? '0-5' : runs <= 10 ? '6-10' : '11+'; }

class MatchEngine {
  constructor(matchId) {
    this.matchId = matchId;
    this.state = this.loadState();
    this.listeners = new Set();
  }

  loadState() {
    const match = db.prepare('SELECT * FROM matches WHERE id = ?').get(this.matchId);
    if (!match) throw new Error('match not found');

    const agg = db.prepare(`
      SELECT innings,
        COALESCE(SUM(runs),0) AS runs,
        COALESCE(SUM(is_wicket),0) AS wickets,
        SUM(CASE WHEN is_wide=0 AND is_noball=0 THEN 1 ELSE 0 END) AS legal
      FROM balls WHERE match_id=? GROUP BY innings`).all(this.matchId);
    const scores = [0, 0], wickets = [0, 0], legal = [0, 0];
    for (const a of agg) { scores[a.innings - 1] = a.runs; wickets[a.innings - 1] = a.wickets; legal[a.innings - 1] = a.legal; }

    const last = db.prepare('SELECT * FROM balls WHERE match_id=? ORDER BY seq DESC LIMIT 1').get(this.matchId);

    // dismissed batters per innings
    const dismissed = [new Set(), new Set()];
    for (const b of db.prepare('SELECT innings, batter FROM balls WHERE match_id=? AND is_wicket=1').all(this.matchId)) {
      dismissed[b.innings - 1].add(b.batter);
    }

    let innings = 1, over = 0, ballInOver = 1, status = 'live';
    let striker = BAT_POOL[0], nonStriker = BAT_POOL[1], battingOrder = BAT_POOL.slice(0, 2);
    let bowlerIdx = 0, target = null;

    if (last) {
      innings = last.innings;
      // find current over: last legal ball's over, unless over completed
      const legalInLastOver = db.prepare(`SELECT COUNT(*) c FROM balls WHERE match_id=? AND innings=? AND over=? AND is_wide=0 AND is_noball=0`).get(this.matchId, last.innings, last.over).c;
      const overComplete = legalInLastOver >= 6;
      over = overComplete ? last.over + 1 : last.over;
      ballInOver = overComplete ? 1 : legalInLastOver + 1;
      // batters: first two non-dismissed
      const avail = BAT_POOL.filter(n => !dismissed[innings - 1].has(n));
      striker = avail[0] || 'new batter';
      nonStriker = avail[1] || 'non-striker';
      battingOrder = avail.slice(0, 2);
      bowlerIdx = over; // rotate bowler each over
    }

    const inn1Done = legal[0] >= MAX_OVERS * 6 || wickets[0] >= MAX_WICKETS;
    if (inn1Done) {
      target = scores[0] + 1;
      if (legal[1] > 0 || (last && last.innings === 2)) {
        innings = 2;
        const avail = BAT_POOL.slice(10).concat(BAT_POOL.slice(0, 10)).filter(n => !dismissed[1].has(n));
        striker = avail[0] || 'new batter';
        nonStriker = avail[1] || 'non-striker';
        battingOrder = avail.slice(0, 2);
        bowlerIdx = over;
        const last2 = db.prepare('SELECT * FROM balls WHERE match_id=? AND innings=2 ORDER BY seq DESC LIMIT 1').get(this.matchId);
        if (last2) {
          const li = db.prepare(`SELECT COUNT(*) c FROM balls WHERE match_id=? AND innings=2 AND over=? AND is_wide=0 AND is_noball=0`).get(this.matchId, last2.over).c;
          over = li >= 6 ? last2.over + 1 : last2.over;
          ballInOver = li >= 6 ? 1 : li + 1;
        } else { over = 0; ballInOver = 1; }
      }
    }

    const inn2Done = innings === 2 && (legal[1] >= MAX_OVERS * 6 || wickets[1] >= MAX_WICKETS || (target != null && scores[1] >= target));
    if (inn1Done && innings === 1 && legal[1] === 0) status = match.status === 'finished' ? 'finished' : 'innings_break';
    if (inn2Done || (match.status === 'finished')) status = 'finished';
    if (status === 'innings_break') {
      // auto-resume handled by simulator; survives restarts via resumeAt
    }
    const breakResumeAt = status === 'innings_break' ? Date.now() + 12000 : null;

    const overRuns = {};
    for (const r of db.prepare('SELECT innings, over, SUM(runs) r FROM balls WHERE match_id=? GROUP BY innings, over').all(this.matchId)) {
      overRuns[`${r.innings}:${r.over}`] = r.r;
    }

    return {
      match, innings, status, scores, wickets, legal, target,
      position: { innings, over: Math.min(over, MAX_OVERS - 1), ballInOver },
      striker, nonStriker, battingOrder, bowlerIdx, overRuns,
      inningsEnds: match.status === 'finished' ? this.computeInningsEnds(scores, wickets, legal) : [],
      resumeAt: breakResumeAt,
    };
  }

  computeInningsEnds(scores, wickets, legal) {
    const ends = [];
    if (legal[0] > 0 || scores[0] > 0) ends.push({ innings: 1, score: scores[0], wickets: wickets[0], overs: oversText(legal[0]) });
    if (legal[1] > 0 || scores[1] > 0 || this.state?.status === 'finished') ends.push({ innings: 2, score: scores[1], wickets: wickets[1], overs: oversText(legal[1]) });
    return ends;
  }

  bowler() { return BOWLERS[this.state.bowlerIdx % BOWLERS.length]; }

  nextPrediction() {
    const s = this.state;
    if (s.status !== 'live') return null;
    const { innings, over, ballInOver } = s.position;
    if (innings === 2 && (s.legal[1] >= MAX_OVERS * 6 || s.wickets[1] >= MAX_WICKETS || (s.target != null && s.scores[1] >= s.target))) return null;
    if (innings === 1 && (s.legal[0] >= MAX_OVERS * 6 || s.wickets[0] >= MAX_WICKETS)) return null;
    if (over >= MAX_OVERS) return null;
    // predictions open for the over currently about to start: if ballInOver===1 and no ball yet in `over`, it's `over`; else next over
    const bowled = db.prepare(`SELECT COUNT(*) c FROM balls WHERE match_id=? AND innings=? AND over=?`).get(this.matchId, innings, over).c;
    if (bowled === 0 && ballInOver === 1) return { innings, over };
    if (over + 1 < MAX_OVERS) return { innings, over: over + 1 };
    return null;
  }

  async nextBall() {
    const s = this.state;
    if (s.status !== 'live') return null;
    const { innings, over } = s.position;
    const i = innings - 1;
    if (s.legal[i] >= MAX_OVERS * 6 || s.wickets[i] >= MAX_WICKETS || (i === 1 && s.target != null && s.scores[i] >= s.target)) {
      this.finishOrBreak();
      return null;
    }
    if (over >= MAX_OVERS) { this.finishOrBreak(); return null; }

    const legalInOver = db.prepare(`SELECT COUNT(*) c FROM balls WHERE match_id=? AND innings=? AND over=? AND is_wide=0 AND is_noball=0`).get(this.matchId, innings, over).c;
    const ballInOver = legalInOver + 1;
    const outcome = this.rollOutcome();
    const isWide = outcome === 'wide', isNoball = outcome === 'noball', isWicket = outcome === 'wicket';
    const batRuns = (!isWide && !isNoball) ? { dot: 0, '1': 1, '2': 2, '3': 3, '4': 4, '6': 6 }[outcome] || 0 : 0;
    const runs = isWide ? 1 : isNoball ? 1 + batRuns : batRuns;

    const batter = isWicket ? s.striker : s.striker; // runs credited to striker; non-striker only matters for display
    const ball = {
      match_id: this.matchId, innings, over, ball_in_over: ballInOver,
      runs, bat_runs: batRuns,
      is_wide: isWide ? 1 : 0, is_noball: isNoball ? 1 : 0, is_wicket: isWicket ? 1 : 0,
      bowler: this.bowler(), batter,
    };
    const res = db.prepare(`INSERT INTO balls (match_id,innings,over,ball_in_over,runs,bat_runs,is_wide,is_noball,is_wicket,bowler,batter)
      VALUES (@match_id,@innings,@over,@ball_in_over,@runs,@bat_runs,@is_wide,@is_noball,@is_wicket,@bowler,@batter)`).run(ball);
    ball.seq = Number(res.lastInsertRowid);

    // ---- update state ----
    s.scores[i] += runs;
    s.overRuns[`${innings}:${over}`] = (s.overRuns[`${innings}:${over}`] || 0) + runs;
    const legal = !isWide && !isNoball;
    if (legal) s.legal[i] += 1;
    if (legal && batRuns % 2 === 1) [s.striker, s.nonStriker] = [s.nonStriker, s.striker];
    if (legal && isWicket) {
      s.wickets[i] += 1;
      const avail = BAT_POOL.filter(n => !s.battingOrder.includes(n) && n !== s.nonStriker);
      const nextBatter = avail[0] || 'new batter';
      s.battingOrder = s.battingOrder.filter(n => n !== s.striker);
      s.battingOrder.push(nextBatter);
      s.striker = nextBatter;
    }

    if (legal && legalInOver + 1 === 6) {
      // over complete -> score predictions
      const oruns = s.overRuns[`${innings}:${over}`] || 0;
      const bucket = bucketOfRuns(oruns);
      const adj = { '0-5': ['6-10'], '6-10': ['0-5', '11+'], '11+': ['6-10'] }[bucket];
      const preds = db.prepare('SELECT * FROM predictions WHERE match_id=? AND innings=? AND over=? AND scored=0').all(this.matchId, innings, over);
      const upd = db.prepare('UPDATE predictions SET scored=1, points=? WHERE id=?');
      for (const p of preds) upd.run(p.bucket === bucket ? 10 : adj.includes(p.bucket) ? 3 : 0, p.id);
      s.bowlerIdx += 1;
      const allOut = s.wickets[i] >= MAX_WICKETS;
      const chased = i === 1 && s.target != null && s.scores[i] >= s.target;
      if (chased || allOut || over + 1 >= MAX_OVERS) {
        this.finishOrBreak();
        // still emit ball; position irrelevant now
      } else {
        s.position = { innings, over: over + 1, ballInOver: 1 };
      }
    } else {
      s.position = { innings, over, ballInOver: legal ? legalInOver + 2 : legalInOver + 1 };
    }
    s.legalBallsText = null;

    // commentary never blocks the feed: instant deterministic line stored with the ball
    const c = commentarySync(ball);
    db.prepare('UPDATE balls SET commentary=? WHERE seq=?').run(c, ball.seq);
    ball.commentary = c;

    this.emit({ type: 'ball', ball });
    return ball;
  }

  finishOrBreak() {
    const s = this.state;
    const i = s.position.innings - 1;
    const innDone = s.legal[i] >= MAX_OVERS * 6 || s.wickets[i] >= MAX_WICKETS || (i === 1 && s.target != null && s.scores[i] >= s.target);
    if (!innDone) return;
    if (i === 0) {
      s.status = 'innings_break';
      db.prepare(`UPDATE matches SET status='innings_break' WHERE id=?`).run(this.matchId);
      s.resumeAt = Date.now() + 12000;
    } else {
      s.status = 'finished';
      db.prepare(`UPDATE matches SET status='finished' WHERE id=?`).run(this.matchId);
      s.inningsEnds = this.computeInningsEnds(s.scores, s.wickets, s.legal);
    }
  }

  maybeResume() {
    const s = this.state;
    if (s.status === 'innings_break' && s.resumeAt && Date.now() >= s.resumeAt) {
      s.innings = 2; s.status = 'live';
      s.position = { innings: 2, over: 0, ballInOver: 1 };
      s.striker = BAT_POOL[10]; s.nonStriker = BAT_POOL[11];
      s.battingOrder = [BAT_POOL[10], BAT_POOL[11]];
      s.bowlerIdx = 4;
      s.target = s.scores[0] + 1;
      s.scores[1] = 0; s.wickets[1] = 0; s.legal[1] = 0;
      db.prepare(`UPDATE matches SET status='live' WHERE id=?`).run(this.matchId);
    }
  }

  // Wipe the match and start a fresh game on the same id (demo loops forever).
  reset() {
    db.prepare('DELETE FROM balls WHERE match_id=?').run(this.matchId);
    db.prepare('DELETE FROM predictions WHERE match_id=?').run(this.matchId);
    db.prepare(`UPDATE matches SET status='live', target=NULL WHERE id=?`).run(this.matchId);
    this.state = this.loadState();
    this.finishedAt = null;
  }

  rollOutcome() {
    const r = Math.random() * 100;
    if (r < 7) return 'wicket';
    if (r < 10) return 'wide';
    if (r < 11) return 'noball';
    if (r < 35) return 'dot';
    if (r < 53) return '1';
    if (r < 65) return '2';
    if (r < 70) return '3';
    if (r < 88) return '4';
    return '6';
  }

  emit(msg) { for (const fn of this.listeners) { try { fn(msg); } catch {} } }
  onEvent(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }

  scoreboard() {
    const s = this.state;
    const i = Math.min(Math.max(s.position.innings, 1), 2) - 1;
    return {
      matchId: this.matchId,
      status: s.status,
      innings: s.position.innings,
      battingTeam: s.match.batting_team,
      bowlingTeam: s.match.bowling_team,
      target: s.target,
      score: s.scores[i],
      wickets: s.wickets[i],
      overs: oversText(s.legal[i]),
      runRate: s.legal[i] ? +(s.scores[i] / (s.legal[i] / 6)).toFixed(2) : 0,
      striker: s.striker,
      nonStriker: s.nonStriker,
      bowler: this.bowler(),
      over: s.position.over,
      ballInOver: s.position.ballInOver,
      nextPrediction: this.nextPrediction(),
      inningsEnds: s.inningsEnds || [],
      resumeAt: s.resumeAt || null,
    };
  }

  statsForAsk() {
    const sb = this.scoreboard();
    const topScorers = db.prepare(`
      SELECT batter AS name, SUM(bat_runs) AS runs, COUNT(*) AS balls
      FROM balls WHERE match_id=? AND is_wide=0 AND is_noball=0 AND bat_runs>0
      GROUP BY batter ORDER BY runs DESC LIMIT 5`).all(this.matchId);
    const lb = db.prepare(`
      SELECT u.name, SUM(p.points) AS points FROM predictions p JOIN users u ON u.id=p.user_id
      WHERE p.match_id=? GROUP BY p.user_id ORDER BY points DESC LIMIT 5`).all(this.matchId);
    return { ...sb, topScorers, leaderboard: lb };
  }
}

function commentarySync(ball) {
  const b = ball.batter, bow = ball.bowler;
  if (ball.is_wicket) return `${b} falls! ${bow} strikes — HUGE WICKET! The crowd erupts.`;
  if (ball.is_wide) return `Wide called against ${bow}. Pressure building.`;
  if (ball.is_noball) return `No-ball! ${bow} oversteps — free hit coming.`;
  if (ball.bat_runs === 4) return `${b} finds the gap — FOUR! Great shot.`;
  if (ball.bat_runs === 6) return `${b} launches it into the stands — MASSIVE SIX!`;
  if (ball.bat_runs === 0) return `Beaten! ${bow} wins the duel. Dot ball.`;
  return `${b} works it away for ${ball.bat_runs} run${ball.bat_runs > 1 ? 's' : ''} off ${bow}.`;
}

module.exports = { MatchEngine, oversText, MAX_OVERS, commentarySync };
