import { useEffect, useState } from 'react';
import { useStore, type Tab } from './store';
import { useMatchSocket } from './hooks/useMatchSocket';
import { Scoreboard } from './components/Scoreboard';
import { BallFeed, ScorecardPanel, PredictPanel, ChatPanel, AskPanel, TabBar } from './components/Panels';
import { AuthModal, UserChip } from './components/Auth';
import { PushOptIn } from './components/PushOptIn';
import { ChartsRow } from './components/Charts';
import { useQuery } from '@tanstack/react-query';
import { api } from './lib/api';
import { Moon, Sun } from 'lucide-react';
import type { ChatMessage, LeaderboardRow } from '@krikbuzz/shared';

const TABS: Tab[] = ['live', 'scorecard', 'predict', 'chat', 'ask'];
const TAB_LABEL: Record<Tab, string> = { live: 'Commentary', scorecard: 'Scorecard', predict: 'Match Info', chat: 'Fan Chat', ask: 'Ask' };
const NAV_LINKS = ['Match Centre', 'Fixtures', 'Results'] as const;

function tabFromHash(): Tab {
  const h = location.hash.replace('#/', '').replace('#', '');
  return (TABS as string[]).includes(h) ? (h as Tab) : 'live';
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

// mock match cards for "Around the Grounds"
const AROUND_GROUNDS = [
  { id: 'demo', name: 'Mumbai Meteors vs Delhi Dynamos', status: 'live', score: 'Live · 156/4 (12.3 overs)', venue: 'Wankhede' },
  { id: 'match2', name: 'Sydney Sixers vs Perth Scorchers', status: 'result', score: 'Result · 182/7 (20 overs)', venue: 'SCG' },
  { id: 'match3', name: 'Chennai Cheetahs vs Kolkata Knights', status: 'upcoming', time: 'Upcoming · 19:00 IST', venue: 'Chepauk' },
];

export default function App() {
  useMatchSocket();
  const theme = useStore(s => s.theme);
  const set = useStore(s => s.set);
  const tab = useStore(s => s.tab);
  const token = useStore(s => s.token);
  const user = useStore(s => s.user);

  // hash routing: #/live #/scorecard #/predict #/chat #/ask
  useEffect(() => {
    const sync = () => set({ tab: tabFromHash() });
    sync();
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, [set]);
  useEffect(() => {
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
          <a href="#/live" className="font-display text-2xl font-extrabold tracking-wide text-[#1a1a1a] dark:text-[#F7F9FF]">
            Krik<span className="bg-gradient-to-r from-[#FFB000] to-[#FF8A00] bg-clip-text text-transparent">buzz</span> <span className="text-[#FFB000]">Live</span>
          </a>
          <nav className="hidden md:flex gap-6 text-sm font-semibold">
            {NAV_LINKS.map(l => (
              <a key={l} href={l === 'Match Centre' ? '#/live' : '#'} className="hover:text-[#FFB000] transition-colors">{l}</a>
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
        <section>
          <h2 className="font-display text-2xl font-bold tracking-wide mb-4 sec-title">AROUND THE GROUNDS</h2>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            {AROUND_GROUNDS.map(m => (
              <div key={m.id} className="card card-lift p-4 cursor-pointer" onClick={() => { if (m.id === 'demo') location.hash = '#/live'; }}>
                <div className="flex items-center justify-between mb-2">
                  <span className={`text-xs font-bold uppercase tracking-wider ${m.status === 'live' ? 'text-[#0F7A4F]' : m.status === 'result' ? 'text-[#9ca3af]' : 'text-[#8b93b8]'}`}>
                    {m.status}
                  </span>
                  {m.status === 'live' && <span className="pill live" style={{ fontSize: 10, padding: '3px 8px' }}><span className="dot" />live</span>}
                </div>
                <h3 className="font-display text-lg font-bold leading-tight">{m.name}</h3>
                <p className="text-sm text-[#8b93b8] mt-2">{m.score || m.time} · {m.venue}</p>
              </div>
            ))}
          </div>
        </section>

        {/* THE CRICKET HUB - Match Centre */}
        <section>
          <h2 className="font-display text-2xl font-bold tracking-wide mb-4 sec-title">THE CRICKET HUB — Match Centre</h2>
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* left column: match info + tabs */}
            <div className="lg:col-span-2 space-y-4">
              <Scoreboard />
              <ChartsRow />
              <div className="card p-4">
                <div className="flex gap-4 border-b border-white/10 pb-2 mb-3">
                  {['Commentary', 'Scorecard', 'Match Info'].map((l, i) => (
                    <button key={l} onClick={() => set({ tab: i === 0 ? 'live' : i === 1 ? 'scorecard' : 'predict' })}
                      className={`nav-pill ${tab === (i === 0 ? 'live' : i === 1 ? 'scorecard' : 'predict') ? 'active-nav' : ''}`}>
                      {l}
                    </button>
                  ))}
                </div>
                {tab === 'live' && <BallFeed />}
                {tab === 'scorecard' && <ScorecardPanel />}
                {tab === 'predict' && <div className="text-sm text-[#8b93b8]">Scorecard panel moved to Scorecard tab.</div>}
              </div>
            </div>

            {/* right sidebar: prediction poll + chat */}
            <div className="space-y-4">
              <div className="card p-4">
                <h3 className="font-display text-lg font-bold sec-title mb-3">FAN PREDICTION</h3>
                <div className="text-sm text-[#8b93b8] mb-3">What do you think the next over will produce?</div>
                <div className="grid grid-cols-3 gap-2">
                  {['0-5', '6-10', '11+'].map(b => (
                    <button key={b} className="btn-ghost rounded-xl py-3 font-bold text-sm">{b}</button>
                  ))}
                </div>
              </div>
              <ChatPanel />
            </div>
          </div>
        </section>
      </main>

      {/* bottom tab bar */}
      <nav className="tabbar" aria-label="Sections">
        {TABS.map(t => (
          <button key={t} onClick={() => set({ tab: t })} aria-current={tab === t ? 'page' : undefined}>
            {TAB_LABEL[t]}
          </button>
        ))}
      </nav>
      <AuthModal />
    </div>
  );
}
