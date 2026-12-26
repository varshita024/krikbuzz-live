import { useStore } from '../store';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import type { LeaderboardRow } from '@krikbuzz/shared';
import { Trophy } from 'lucide-react';

/* ---------- fixtures ---------- */
const UPCOMING = [
  { id: 'f2', name: 'Chennai Cheetahs vs Kolkata Knights', time: 'Today · 19:00 IST', venue: 'Chepauk' },
  { id: 'f3', name: 'Royal Rangers vs Mountain Kings', time: 'Tomorrow · 17:30 IST', venue: 'Eden Gardens' },
];

export function FixturesPage() {
  const sb = useStore(s => s.scoreboard);
  return (
    <div className="space-y-4">
      <h2 className="font-display text-2xl font-bold tracking-wide sec-title">Fixtures</h2>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {/* live demo match — real data */}
        <div className="card card-lift p-4 cursor-pointer" onClick={() => { location.hash = '#/live'; }}>
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold uppercase tracking-wider text-[#0F7A4F]">live</span>
            <span className="pill live" style={{ fontSize: 10, padding: '3px 8px' }}><span className="dot" />live</span>
          </div>
          <h3 className="font-display text-lg font-bold leading-tight">{sb ? `${sb.battingTeam} vs ${sb.bowlingTeam}` : 'Loading match…'}</h3>
          <p className="text-sm t-muted mt-2">
            {sb ? `Inn ${sb.currentInnings} · ${sb.score}/${sb.wickets} (${sb.overs} ov)` : ''} · Demo league
          </p>
        </div>
        {UPCOMING.map(f => (
          <div key={f.id} className="card p-4">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold uppercase tracking-wider t-muted">upcoming</span>
            </div>
            <h3 className="font-display text-lg font-bold leading-tight">{f.name}</h3>
            <p className="text-sm t-muted mt-2">{f.time} · {f.venue}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ---------- results ---------- */
const PAST_RESULTS = [
  { id: 'r1', name: 'Sydney Sixers vs Perth Scorchers', score: 'Sydney Sixers won by 24 runs', detail: '182/7 (20 overs) · SCG', when: 'Yesterday' },
  { id: 'r2', name: 'Chennai Cheetahs vs Kolkata Knights', score: 'Kolkata Knights won by 5 wickets', detail: '174/5 (18.4 overs) · Chepauk', when: '2 days ago' },
];

export function ResultsPage() {
  const { data } = useQuery({
    queryKey: ['leaderboard'],
    queryFn: () => api<{ leaderboard: LeaderboardRow[] }>('/matches/demo/leaderboard'),
    refetchInterval: 30000,
  });
  const top = (data?.leaderboard ?? []).slice(0, 5);
  return (
    <div className="space-y-4">
      <h2 className="font-display text-2xl font-bold tracking-wide sec-title">Results</h2>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {PAST_RESULTS.map(r => (
          <div key={r.id} className="card p-4">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold uppercase tracking-wider t-muted">{r.when}</span>
              <span className="pill" style={{ fontSize: 10, padding: '3px 8px', background: 'rgba(15,122,79,.15)', color: '#0F7A4F', border: '1px solid rgba(15,122,79,.4)' }}>result</span>
            </div>
            <h3 className="font-display text-lg font-bold leading-tight">{r.name}</h3>
            <p className="text-sm font-semibold mt-2 text-[#0F7A4F]">{r.score}</p>
            <p className="text-xs t-muted mt-1">{r.detail}</p>
          </div>
        ))}
      </div>
      {top.length > 0 && (
        <div className="card p-4">
          <h3 className="font-display text-lg font-bold flex items-center gap-2 mb-3"><Trophy size={18} className="t-gold" /> Top predictors this season</h3>
          <ol className="space-y-1.5">
            {top.map((r, i) => (
              <li key={r.userId} className="flex items-center gap-3 text-sm">
                <span className="w-6 h-6 rounded-lg bg-white/10 flex items-center justify-center text-xs font-extrabold t-muted">{i + 1}</span>
                <span className="flex-1 truncate">{r.name}</span>
                <span className="t-gold font-bold tnum">{r.points} pts</span>
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}
