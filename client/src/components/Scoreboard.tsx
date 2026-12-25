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

export function Scoreboard() {
  const sb = useStore(s => s.scoreboard);
  const balls = useStore(s => s.balls);
  if (!sb) return <div className="card p-6 skel h-40" aria-label="Loading scoreboard" />;

  // this over's deliveries (newest first -> reverse)
  const overBalls = useMemo(() => {
    const cur = balls.filter(b => b.innings === sb.currentInnings && b.over === sb.currentOver);
    return cur.slice().reverse().slice(-6);
  }, [balls, sb.currentInnings, sb.currentOver]);

  const statusLabel = sb.status === 'live' ? 'LIVE' : sb.status === 'innings_break' ? 'INNINGS BREAK' : 'FULL TIME';
  const situation = sb.need != null && sb.target != null
    ? `Need ${sb.need} from ${sb.ballsLeft} balls`
    : sb.status === 'finished' ? 'Match complete' : '';

  return (
    <section className="card relative overflow-hidden p-4 sm:p-6" aria-label="Scoreboard">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <div className="text-[11px] uppercase tracking-widest text-[#8b93b8] font-semibold">
            {sb.battingTeam} vs {sb.bowlingTeam} · Cycle {sb.cycle}
          </div>
          <div className="flex items-baseline gap-2 mt-1">
            <FlapNumber value={sb.score} className="text-[44px] sm:text-[56px] leading-none" />
            <span className="font-display text-2xl text-[#C81E3A] font-bold">/{sb.wickets}</span>
            <span className="text-[#8b93b8] font-semibold text-sm mt-1">({sb.overs})</span>
          </div>
        </div>
        <div className="text-right space-y-1">
          <div className="pill live"><span className="dot" />{statusLabel}</div>
          <div className="text-xs text-[#8b93b8] tnum">RR {sb.runRate.toFixed(2)}{sb.requiredRate != null ? ` · Req ${sb.requiredRate === Infinity ? '∞' : sb.requiredRate.toFixed(2)}` : ''}</div>
          {situation && <div className="text-xs font-bold text-[#FFB000]">{situation}</div>}
        </div>
      </div>

      <div className="mt-3 grid grid-cols-3 gap-2 text-sm">
        <div className="rounded-lg bg-white/5 px-3 py-2">
          <div className="text-[10px] uppercase tracking-wider text-[#8b93b8]">Batting</div>
          <div className="font-semibold truncate">{sb.striker} <span className="text-[#8b93b8] font-normal">· {sb.nonStriker}</span></div>
        </div>
        <div className="rounded-lg bg-white/5 px-3 py-2">
          <div className="text-[10px] uppercase tracking-wider text-[#8b93b8]">Bowling</div>
          <div className="font-semibold truncate">{sb.bowler || '—'}</div>
        </div>
        <div className="rounded-lg bg-white/5 px-3 py-2">
          <div className="text-[10px] uppercase tracking-wider text-[#8b93b8]">This over</div>
          <div className="flex gap-1 mt-1">{overBalls.map(b => <span key={b.seq} className={`tok ${tokClass(b)}`}>{tokLabel(b)}</span>)}{overBalls.length === 0 && <span className="text-[#8b93b8] text-xs">yet to begin</span>}</div>
        </div>
      </div>

      {sb.inningsEnds.length > 0 && (
        <div className="mt-3 text-xs text-[#8b93b8] space-y-0.5">
          {sb.inningsEnds.map(e => <div key={e.innings}>Inn {e.innings}: {e.score}/{e.wickets} ({e.overs})</div>)}
        </div>
      )}
    </section>
  );
}
