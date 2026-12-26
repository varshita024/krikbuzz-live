import { useEffect, useState } from 'react';
import { useStore, type Tab } from './store';
import { useMatchSocket } from './hooks/useMatchSocket';
import { Scoreboard } from './components/Scoreboard';
import { BallFeed, ScorecardPanel, PredictPanel, ChatPanel, AskPanel } from './components/Panels';
import { FixturesPage, ResultsPage, MatchDetailPage } from './components/Pages';
import { AuthModal, UserChip } from './components/Auth';
import { PushOptIn } from './components/PushOptIn';
import { ChartsRow } from './components/Charts';
import { useQuery } from '@tanstack/react-query';
import { api } from './lib/api';
import { Moon, Sun } from 'lucide-react';
import type { ChatMessage, LeaderboardRow } from '@krikbuzz/shared';

const ALL_TABS: Tab[] = ['live', 'scorecard', 'predict', 'chat', 'ask', 'fixtures', 'results'];
const TABS: Tab[] = ['live', 'scorecard', 'predict', 'chat', 'ask']; // bottom bar
const TAB_LABEL: Record<Tab, string> = { live: 'Commentary', scorecard: 'Scorecard', predict: 'Predict', chat: 'Fan Chat', ask: 'Ask', fixtures: 'Fixtures', results: 'Results', match: 'Match' };
const NAV_LINKS: { label: string; href: string }[] = [
  { label: 'Match Centre', href: '#/live' },
  { label: 'Fixtures', href: '#/fixtures' },
  { label: 'Results', href: '#/results' },
];

function tabFromHash(): Tab {
  const h = location.hash.replace('#/', '').replace('#', '');
  if (h.startsWith('match/')) return 'match';
  return (ALL_TABS as string[]).includes(h) ? (h as Tab) : 'live';
}

function matchRefFromHash(): { id: string; cycle: number } | null {
  const m = location.hash.replace(/^#\/?/, '').match(/^match\/([^/]+)\/(\d+)/);
  return m ? { id: m[1], cycle: Number(m[2]) } : null;
}

function useIsDesktop() {
  const [d, setD] = useState(() => window.matchMedia('(min-width: 768px)').matches);
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 768px)');
    const f = () => setD(mq.matches);
    mq.addEventListener('change', f);
    return () => mq.removeEventListener('change', f);
  }, []);
  return d;
}

function ConnPill() {
  const conn = useStore(s => s.conn);
  const caughtUp = useStore(s => s.caughtUp);
  const label = conn === 'live' ? 'Live' : conn === 'reconnecting' ? 'Reconnecting' : 'Offline';
  return (
    <span className={`pill ${conn === 'live' ? 'live' : conn === 'reconnecting' ? 'reconnecting' : 'offline'}`}>
      <span className="dot" />{label}{caughtUp > 0 ? ` · caught up ${caughtUp}` : ''}
    </span>
  );
}

// match cards for "Around the Grounds"
const AROUND_GROUNDS = [
  { id: 'demo', name: 'Mumbai Meteors vs Delhi Dynamos', status: 'live', score: 'Live · watch ball by ball', venue: 'Wankhede', href: '#/live' },
  { id: 'match3', name: 'Chennai Cheetahs vs Kolkata Knights', status: 'upcoming', score: 'Upcoming · 19:00 IST', venue: 'Chepauk', href: '#/fixtures' },
  { id: 'match2', name: 'Sydney Sixers vs Perth Scorchers', status: 'result', score: 'Result · Sydney won by 24 runs', venue: 'SCG', href: '#/results' },
];

type HubTab = 'live' | 'scorecard' | 'info';
const HUB_TABS: { id: HubTab; label: string }[] = [
  { id: 'live', label: 'Commentary' },
  { id: 'scorecard', label: 'Scorecard' },
  { id: 'info', label: 'Match Info' },
];

function MatchInfoCard() {
  const sb = useStore(s => s.scoreboard);
  if (!sb) return <div className="card p-6 skel h-40" aria-label="Loading match info" />;
  const rows: [string, string][] = [
    ['Status', sb.status === 'live' ? 'Live' : sb.status === 'innings_break' ? 'Innings break' : 'Full time'],
    ['Innings', `Innings ${sb.currentInnings} of 2`],
    ['Overs bowled', sb.overs],
    ['Run rate', sb.runRate.toFixed(2)],
    ...(sb.target != null ? [['Target', String(sb.target)] as [string, string]] : []),
    ...(sb.need != null ? [['Runs needed', `${sb.need} off ${sb.ballsLeft} balls`] as [string, string]] : []),
    ...(sb.requiredRate != null && sb.requiredRate !== Infinity ? [['Required rate', sb.requiredRate.toFixed(2)] as [string, string]] : []),
    ['Cycle', String(sb.cycle)],
  ];
  return (
    <div className="card p-4">
      <h2 className="font-display text-lg font-bold sec-title mb-3">Match info</h2>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="flex flex-col">
            <dt className="text-[10px] uppercase tracking-wider t-muted font-bold">{k}</dt>
            <dd className="font-semibold tnum">{v}</dd>
          </div>
        ))}
      </dl>
      {sb.inningsEnds.length > 0 && (
        <div className="mt-4 pt-3 border-t border-white/10 space-y-1.5">
          <div className="text-[10px] uppercase tracking-wider t-muted font-bold">Innings scores</div>
          {sb.inningsEnds.map(e => (
            <div key={e.innings} className="text-sm flex justify-between">
              <span className="t-muted">Innings {e.innings}</span>
              <span className="font-bold tnum">{e.score}/{e.wickets} ({e.overs})</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function App() {
  useMatchSocket();
  const theme = useStore(s => s.theme);
  const set = useStore(s => s.set);
  const tab = useStore(s => s.tab);
  const isDesktop = useIsDesktop();
  const [hubTab, setHubTab] = useState<HubTab>('live');
  const [matchRef, setMatchRef] = useState<{ id: string; cycle: number } | null>(null);

  // hash routing: #/live #/scorecard #/predict #/chat #/ask #/fixtures #/results #/match/<id>/<cycle>
  useEffect(() => {
    const sync = () => {
      const ref = matchRefFromHash();
      setMatchRef(ref);
      set({ tab: tabFromHash() });
    };
    sync();
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, [set]);
  useEffect(() => {
    if (tab === 'match') return; // detail URL managed by matchRef
    const h = `#/${tab}`;
    if (location.hash !== h) history.replaceState(null, '', h);
    document.title = `Krikbuzz Live — ${TAB_LABEL[tab]}`;
  }, [tab]);

  // apply theme class to body
  useEffect(() => {
    document.body.className = `theme-${theme}`;
  }, [theme]);

  // initial REST hydration
  const { data: matches } = useQuery({ queryKey: ['matches'], queryFn: () => api<any>('/matches'), refetchInterval: 30000 });
  useEffect(() => {
    if (matches?.matches?.[0]?.scoreboard) useStore.getState().set({ scoreboard: matches.matches[0].scoreboard });
  }, [matches]);

  useEffect(() => {
    api<{ leaderboard: LeaderboardRow[] }>('/matches/demo/leaderboard').then(r => useStore.getState().setLeaderboard(r.leaderboard)).catch(() => {});
    api<{ messages: ChatMessage[] }>('/matches/demo/chat').then(r => useStore.getState().set({ chat: r.messages.slice(-50) })).catch(() => {});
  }, []);

  return (
    <div className="min-h-screen pb-24 md:pb-8">
      {/* top nav */}
      <header className="nav-top sticky top-0 z-50 h-16 flex items-center justify-between px-4 md:px-8">
        <div className="flex items-center gap-6">
          <a href="#/live" className="font-display text-2xl font-extrabold tracking-wide t-body">
            Krik<span className="t-gold">buzz</span> <span className="t-gold">Live</span>
          </a>
          <nav className="hidden md:flex gap-6 text-sm font-semibold">
            {NAV_LINKS.map(l => (
              <a key={l.label} href={l.href} className="hover:text-[#b45309] dark:hover:text-[#FFB000] transition-colors">{l.label}</a>
            ))}
          </nav>
        </div>
        <div className="flex items-center gap-3">
          <button onClick={() => set({ theme: theme === 'light' ? 'dark' : 'light' })} className="p-2 rounded-full hover:bg-gray-200 dark:hover:bg-white/10 transition-colors" aria-label="Toggle theme">
            {theme === 'light' ? <Moon size={18} /> : <Sun size={18} />}
          </button>
          <ConnPill />
          <PushOptIn />
          <UserChip />
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 md:px-8 mt-6 space-y-6">
        {/* Around the Grounds */}
        {tab !== 'match' && (
        <section>
          <h2 className="font-display text-2xl font-bold tracking-wide mb-4 sec-title">AROUND THE GROUNDS</h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            {AROUND_GROUNDS.map(m => (
              <div key={m.id} className="card card-lift p-4 cursor-pointer" onClick={() => { location.hash = m.href; }}>
                <div className="flex items-center justify-between mb-2">
                  <span className={`text-xs font-bold uppercase tracking-wider ${m.status === 'live' ? 'text-[#0F7A4F]' : m.status === 'result' ? 't-muted' : 't-muted'}`}>
                    {m.status}
                  </span>
                  {m.status === 'live' && <span className="pill live" style={{ fontSize: 10, padding: '3px 8px' }}><span className="dot" />live</span>}
                </div>
                <h3 className="font-display text-lg font-bold leading-tight">{m.name}</h3>
                <p className="text-sm t-muted mt-2">{m.score} · {m.venue}</p>
              </div>
            ))}
          </div>
        </section>
        )}

        {/* match detail / fixtures / results pages */}
        {tab === 'match' && matchRef && <MatchDetailPage matchId={matchRef.id} cycle={matchRef.cycle} />}
        {tab === 'fixtures' && <FixturesPage />}
        {tab === 'results' && <ResultsPage />}

        {/* THE CRICKET HUB - Match Centre */}
        {tab !== 'fixtures' && tab !== 'results' && tab !== 'match' && (
        <section>
          <h2 className="font-display text-2xl font-bold tracking-wide mb-4 sec-title">THE CRICKET HUB — Match Centre</h2>

          {isDesktop ? (
            <div className="grid grid-cols-3 gap-6 items-start">
              {/* left: scoreboard + charts + tabbed panel */}
              <div className="col-span-2 space-y-4">
                <Scoreboard />
                <ChartsRow />
                <div className="card p-4">
                  <div className="flex gap-2 border-b border-white/10 pb-2 mb-3" role="tablist">
                    {HUB_TABS.map(t => (
                      <button key={t.id} role="tab" aria-selected={hubTab === t.id}
                        onClick={() => setHubTab(t.id)}
                        className={`nav-pill ${hubTab === t.id ? 'active-nav' : ''}`}>
                        {t.label}
                      </button>
                    ))}
                  </div>
                  {hubTab === 'live' && <BallFeed />}
                  {hubTab === 'scorecard' && <ScorecardPanel />}
                  {hubTab === 'info' && <MatchInfoCard />}
                </div>
              </div>

              {/* right: predict + chat + ask */}
              <div className="space-y-4">
                <PredictPanel />
                <ChatPanel />
                <AskPanel />
              </div>
            </div>
          ) : (
            /* mobile: one panel per route */
            <div className="space-y-4">
              <Scoreboard />
              <ChartsRow />
              {tab === 'live' && <BallFeed />}
              {tab === 'scorecard' && <ScorecardPanel />}
              {tab === 'predict' && <PredictPanel />}
              {tab === 'chat' && <ChatPanel />}
              {tab === 'ask' && <AskPanel />}
            </div>
          )}
        </section>
        )}
      </main>

      {/* bottom tab bar (mobile) */}
      {!isDesktop && (
        <nav className="tabbar" aria-label="Sections">
          {TABS.map(t => (
            <button key={t} onClick={() => set({ tab: t })} aria-current={tab === t ? 'page' : undefined}>
              {TAB_LABEL[t]}
            </button>
          ))}
        </nav>
      )}
      <AuthModal />
    </div>
  );
}
