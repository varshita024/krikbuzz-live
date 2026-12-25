import { memo } from 'react';
import { useStore } from '../store';
import type { Ball } from '@krikbuzz/shared';

/** Run-rate "worm": RR per over for the active innings, current cycle. */
export function RunRateWorm({ balls }: { balls: Ball[] }) {
  const sb = useStore(s => s.scoreboard);
  if (!sb || balls.length === 0) return null;
  const inn = sb.currentInnings;
  const innBalls = balls.filter(b => b.innings === inn).slice().reverse(); // oldest->newest
  // compute cumulative RR at each legal-ball boundary
  const pts: number[] = [];
  let legal = 0, runs = 0;
  for (const b of innBalls) {
    runs += b.runsBat + b.extras;
    if (b.isLegal) legal += 1;
    if (legal % 6 === 0 || b === innBalls[innBalls.length - 1]) {
      if (legal > 0) pts.push(+(runs * 6 / legal).toFixed(2));
    }
  }
  if (pts.length < 2) return null;
  const max = Math.max(...pts, 12);
  const W = 100, H = 36;
  const path = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${(i / (pts.length - 1)) * W},${H - (p / max) * (H - 4) - 2}`).join(' ');
  return (
    <div className="card p-3 mt-3" aria-label="Run rate chart">
      <div className="text-[10px] uppercase tracking-wider text-[#8b93b8] font-semibold mb-1">Run rate</div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-9" preserveAspectRatio="none" role="img" aria-label={`Run rate now ${sb.runRate.toFixed(2)}`}>
        <path d={path} fill="none" stroke="#FFB000" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
      </svg>
      <div className="text-right text-xs text-[#FFB000] font-bold tnum">{sb.runRate.toFixed(2)}</div>
    </div>
  );
}

/** Charts subscribe to the store directly so App doesn't re-render per ball. */
export const ChartsRow = memo(function ChartsRow() {
  const balls = useStore(s => s.balls);
  return (
    <>
      <RunRateWorm balls={balls} />
      <OverBars balls={balls} />
    </>
  );
});

/** Per-over run bar chart for the active innings. */
export function OverBars({ balls }: { balls: Ball[] }) {
  const sb = useStore(s => s.scoreboard);
  if (!sb) return null;
  const inn = sb.currentInnings;
  const innBalls = balls.filter(b => b.innings === inn);
  const byOver = new Map<number, number>();
  for (const b of innBalls) byOver.set(b.over, (byOver.get(b.over) ?? 0) + b.runsBat + b.extras);
  const overs = [...byOver.entries()].sort((a, b) => a[0] - b[0]);
  if (!overs.length) return null;
  const max = Math.max(...overs.map(o => o[1]), 16);
  return (
    <div className="card p-3 mt-3" aria-label="Runs per over">
      <div className="text-[10px] uppercase tracking-wider text-[#8b93b8] font-semibold mb-2">Runs per over</div>
      <div className="flex items-end gap-1 h-16">
        {overs.map(([o, r]) => (
          <div key={o} className="flex-1 flex flex-col items-center gap-0.5" title={`Over ${o}: ${r} runs`}>
            <div className="w-full rounded-t bg-[#17205C] relative overflow-hidden" style={{ height: `${Math.max(6, (r / max) * 56)}px` }}>
              <div className="absolute bottom-0 w-full bg-[#FFB000]" style={{ height: `${(r / max) * 100}%` }} />
            </div>
            <span className="text-[9px] text-[#8b93b8] tnum">{o}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
