import { useStore } from '../store';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import type { LeaderboardRow } from '@krikbuzz/shared';
import { Trophy, ArrowLeft } from 'lucide-react';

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
interface CycleResult {
  cycle: number;
  inn1Team: string;
  inn2Team: string;
  innings1: { score: number; wickets: number; overs: string };
  innings2: { score: number; wickets: number; overs: string } | null;
  result: string;
  winner: string | null;
  finishedAt: string | null;
}

export function ResultsPage() {
  const { data, isLoading } = useQuery({
    queryKey: ['results'],
    queryFn: () => api<{ results: CycleResult[] }>('/matches/demo/results'),
    refetchInterval: 60000,
  });
  const { data: lb } = useQuery({
    queryKey: ['leaderboard'],
    queryFn: () => api<{ leaderboard: LeaderboardRow[] }>('/matches/demo/leaderboard'),
    refetchInterval: 30000,
  });
  const results = data?.results ?? [];
  const top = (lb?.leaderboard ?? []).slice(0, 5);
  return (
    <div className="space-y-4">
      <h2 className="font-display text-2xl font-bold tracking-wide sec-title">Results</h2>
      {isLoading && <div className="card p-6 skel h-32" />}
      {!isLoading && results.length === 0 && (
        <div className="card p-6 text-center t-muted">No completed matches yet — the demo league is live.</div>
      )}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {results.map(r => (
          <div key={r.cycle} className="card card-lift p-4 cursor-pointer" onClick={() => { location.hash = `#/match/demo/${r.cycle}`; }}>
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold uppercase tracking-wider t-muted">
                {r.finishedAt ? new Date(r.finishedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : ''} · Cycle {r.cycle}
              </span>
              <span className="pill" style={{ fontSize: 10, padding: '3px 8px', background: 'rgba(15,122,79,.15)', color: '#0F7A4F', border: '1px solid rgba(15,122,79,.4)' }}>result</span>
            </div>
            <h3 className="font-display text-lg font-bold leading-tight">{r.inn1Team} vs {r.inn2Team}</h3>
            <p className="text-sm font-semibold mt-2 text-[#0F7A4F]">{r.result}</p>
            <p className="text-xs t-muted mt-1">
              {r.innings1.score}/{r.innings1.wickets} ({r.innings1.overs}) · {r.innings2 ? `${r.innings2.score}/${r.innings2.wickets} (${r.innings2.overs})` : '—'}
            </p>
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

/* ---------- match detail ---------- */
interface InnCard {
  runs: number; wickets: number; overs: string; runRate: number; completed: boolean;
  batting: { name: string; runs: number; balls: number; fours: number; sixes: number; out: boolean }[];
  bowling: { name: string; balls: number; runs: number; wickets: number }[];
  fallOfWickets: { runs: number; wickets: number; player: string; over: number; ball: number }[];
}
interface CycleScorecard {
  cycle: number; target: number | null; inn1Team: string; inn2Team: string;
  innings1: InnCard; innings2: InnCard | null; finishedAt: string | null;
}

function InningsBlock({ inn, team, target }: { inn: InnCard; team: string; target?: number | null }) {
  return (
    <div className="card p-4">
      <h3 className="font-display font-bold text-lg">
        {team}: {inn.runs}/{inn.wickets} <span className="t-muted text-sm font-semibold">({inn.overs} ov · RR {inn.runRate.toFixed(2)})</span>
      </h3>
      {target != null && inn.completed && <div className="text-xs t-gold font-semibold mt-0.5">Target was {target}</div>}
      <div className="overflow-x-auto mt-3">
        <table className="w-full text-sm tnum">
          <thead><tr className="t-muted text-xs uppercase"><th className="text-left py-1">Batter</th><th>R</th><th>B</th><th>4s</th><th>6s</th></tr></thead>
          <tbody>
            {inn.batting.map(p => (
              <tr key={p.name} className="border-t border-white/5">
                <td className="py-1.5">{p.name}{p.out ? '' : ' *'}</td>
                <td className="text-center font-semibold">{p.runs}</td>
                <td className="text-center">{p.balls}</td>
                <td className="text-center">{p.fours}</td>
                <td className="text-center">{p.sixes}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="overflow-x-auto mt-3">
        <table className="w-full text-sm tnum">
          <thead><tr className="t-muted text-xs uppercase"><th className="text-left py-1">Bowler</th><th>O</th><th>R</th><th>W</th></tr></thead>
          <tbody>
            {inn.bowling.map(p => (
              <tr key={p.name} className="border-t border-white/5">
                <td className="py-1.5">{p.name}</td>
                <td className="text-center">{Math.floor(p.balls / 6)}.{p.balls % 6}</td>
                <td className="text-center">{p.runs}</td>
                <td className="text-center font-semibold">{p.wickets}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {inn.fallOfWickets.length > 0 && (
        <div className="mt-3 text-xs t-muted">Fall of wickets: {inn.fallOfWickets.map(w => `${w.player} (${w.runs}-${w.wickets})`).join(', ')}</div>
      )}
    </div>
  );
}

export function MatchDetailPage({ matchId, cycle }: { matchId: string; cycle: number }) {
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['scorecard-cycle', matchId, cycle],
    queryFn: () => api<CycleScorecard>(`/matches/${matchId}/scorecard?cycle=${cycle}`),
  });
  const { data: match } = useQuery({
    queryKey: ['match', matchId],
    queryFn: () => api<any>(`/matches/${matchId}`),
  });
  if (isLoading) return <div className="card p-6 space-y-3"><div className="skel h-6 w-40" /><div className="skel h-24" /><div className="skel h-24" /></div>;
  if (isError || !data) return <div className="card p-6 text-center t-error">Failed to load match. <button className="underline" onClick={() => refetch()}>Retry</button></div>;

  const i1 = data.innings1, i2 = data.innings2;
  const target = data.target;
  let resultText: string;
  if (i2) {
    if (target != null && i2.runs > target) resultText = `${data.inn2Team} won by ${10 - i2.wickets} wicket${10 - i2.wickets === 1 ? '' : 's'}`;
    else if (i1.runs === i2.runs) resultText = 'Match tied';
    else resultText = `${i1.runs > i2.runs ? data.inn1Team : data.inn2Team} won by ${Math.abs(i1.runs - i2.runs)} run${Math.abs(i1.runs - i2.runs) === 1 ? '' : 's'}`;
  } else {
    resultText = 'Innings 1 complete — innings 2 not played';
  }

  return (
    <div className="space-y-4">
      <button onClick={() => { location.hash = '#/results'; }} className="btn-ghost rounded-xl px-3 py-2 text-sm flex items-center gap-2">
        <ArrowLeft size={16} /> All results
      </button>
      <div className="card p-5">
        <div className="text-xs t-muted uppercase tracking-wider font-bold">{match?.name ?? `${data.inn1Team} vs ${data.inn2Team}`} · Cycle {data.cycle}</div>
        <h2 className="font-display text-2xl font-extrabold mt-1">{data.inn1Team} vs {data.inn2Team}</h2>
        <p className="text-sm font-semibold text-[#0F7A4F] mt-1">{resultText}</p>
        <div className="flex flex-wrap gap-x-5 gap-y-1 mt-3 text-sm tnum">
          <span><b>{data.inn1Team}</b> {i1.runs}/{i1.wickets} ({i1.overs})</span>
          {i2 && <span><b>{data.inn2Team}</b> {i2.runs}/{i2.wickets} ({i2.overs})</span>}
          {target != null && <span className="t-gold">Target {target}</span>}
        </div>
      </div>
      <InningsBlock inn={i1} team={data.inn1Team} />
      {i2 && <InningsBlock inn={i2} team={data.inn2Team} target={target} />}
    </div>
  );
}
