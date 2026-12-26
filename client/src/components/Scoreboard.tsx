import { useStore } from '../store';
import { FlapNumber } from './Flap';
import type { Ball } from '@krikbuzz/shared';
import { useMemo } from 'react';

function tokClass(b: Ball): string {
  if (b.wicketPlayer) return 'wkt';
  if (!b.isLegal) return 'extra';
  if (b.runsBat === 4) return 'four';
  if (b.runsBat === 6) return 'six';
  return '';
}
function tokLabel(b: Ball): string {
  if (b.wicketPlayer) return 'W';
  if (!b.isLegal) return b.extraType === 'wide' ? 'wd' : 'nb';
  return b.runsBat === 0 ? '·' : String(b.runsBat);
}
function initials(name: string): string {
  return name.split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase();
}

export function Scoreboard() {
  const sb = useStore(s => s.scoreboard);
  const balls = useStore(s => s.balls);

  // this over's deliveries (newest first -> reverse)
  const overBalls = useMemo(() => {
    if (!sb) return [];
    const cur = balls.filter(b => b.innings === sb.currentInnings && b.over === sb.currentOver);
    return cur.slice().reverse().slice(-6);
  }, [balls, sb]);

  if (!sb) return <div className="card p-6 skel h-44" aria-label="Loading scoreboard" />;

  const statusLabel = sb.status === 'live' ? 'LIVE' : sb.status === 'innings_break' ? 'INNINGS BREAK' : 'FULL TIME';
  const situation = sb.need != null && sb.target != null
    ? `Need ${sb.need} from ${sb.ballsLeft} balls`
    : sb.status === 'finished' ? 'Match complete' : '';

  return (
    <section className="scoreboard-hero card relative overflow-hidden p-4 sm:p-6" aria-label="Scoreboard">
      {/* team header */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="team-badge" aria-hidden="true">{initials(sb.battingTeam)}</div>
          <div className="min-w-0">
            <div className="text-[10px] uppercase tracking-[0.18em] text-[#9db4ff] font-bold">Batting · Inn {sb.currentInnings}</div>
            <div className="font-display text-lg sm:text-xl font-extrabold tracking-wide truncate">{sb.battingTeam}</div>
          </div>
        </div>
        <span className="vs-chip flex-none">VS</span>
        <div className="flex items-center gap-3 min-w-0 flex-row-reverse text-right">
          <div className="team-badge alt" aria-hidden="true">{initials(sb.bowlingTeam)}</div>
          <div className="min-w-0">
            <div className="text-[10px] uppercase tracking-[0.18em] text-[#9db4ff] font-bold">Bowling</div>
            <div className="font-display text-lg sm:text-xl font-extrabold tracking-wide truncate">{sb.bowlingTeam}</div>
          </div>
        </div>
      </div>

      {/* score line */}
      <div className="flex items-end justify-between gap-3 flex-wrap mt-4">
        <div className="flex items-baseline gap-2">
          <FlapNumber value={sb.score} className="text-[52px] sm:text-[68px] leading-none" />
          <span className="font-display text-3xl sm:text-4xl text-[#ff5d75] font-bold">/{sb.wickets}</span>
          <span className="text-[#9db4ff] font-bold text-base sm:text-lg mt-2 tnum">({sb.overs})</span>
        </div>
        <div className="text-right space-y-1.5 pb-1">
          <div className={`pill ${sb.status === 'live' ? 'live' : 'reconnecting'}`} style={{ fontSize: 12, padding: '6px 14px' }}>
            <span className="dot" />{statusLabel}
          </div>
          <div className="text-xs text-[#9db4ff] tnum font-semibold">RR {sb.runRate.toFixed(2)}{sb.requiredRate != null ? ` · Req ${sb.requiredRate === Infinity ? '∞' : sb.requiredRate.toFixed(2)}` : ''}</div>
          {situation && <div className="text-sm font-extrabold text-[#FFB000] drop-shadow-[0_0_8px_rgba(255,176,0,.5)]">{situation}</div>}
        </div>
      </div>

      {/* players + this over */}
      <div className="mt-4 grid grid-cols-3 gap-2 text-sm">
        <div className="rounded-xl bg-white/5 border border-white/10 px-3 py-2.5">
          <div className="text-[10px] uppercase tracking-wider text-[#9db4ff] font-bold">Batting</div>
          <div className="font-semibold truncate mt-0.5">{sb.striker} <span className="text-[#9db4ff] font-normal">· {sb.nonStriker}</span></div>
        </div>
        <div className="rounded-xl bg-white/5 border border-white/10 px-3 py-2.5">
          <div className="text-[10px] uppercase tracking-wider text-[#9db4ff] font-bold">Bowling</div>
          <div className="font-semibold truncate mt-0.5">{sb.bowler || '—'}</div>
        </div>
        <div className="rounded-xl bg-white/5 border border-white/10 px-3 py-2.5">
          <div className="text-[10px] uppercase tracking-wider text-[#9db4ff] font-bold">This over</div>
          <div className="flex gap-1.5 mt-1.5 flex-wrap">{overBalls.map(b => <span key={b.seq} className={`tok ${tokClass(b)}`}>{tokLabel(b)}</span>)}{overBalls.length === 0 && <span className="text-[#9db4ff] text-xs self-center">yet to begin</span>}</div>
        </div>
      </div>

      {sb.inningsEnds.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-[#9db4ff] font-semibold">
          {sb.inningsEnds.map(e => <div key={e.innings}>Inn {e.innings}: <span className="text-white">{e.score}/{e.wickets}</span> ({e.overs})</div>)}
        </div>
      )}
      <div className="text-[10px] text-[#9db4ff]/70 mt-3 tracking-wide">Cycle {sb.cycle} · {sb.battingTeam} vs {sb.bowlingTeam}</div>
    </section>
  );
}
