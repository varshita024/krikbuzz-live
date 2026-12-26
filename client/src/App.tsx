import { useEffect } from 'react';
import { useStore, type Tab } from './store';
import { useMatchSocket } from './hooks/useMatchSocket';
import { Scoreboard } from './components/Scoreboard';
import { BallFeed, ScorecardPanel, PredictPanel, ChatPanel, AskPanel, TabBar } from './components/Panels';
import { AuthModal, UserChip } from './components/Auth';
import { ChartsRow } from './components/Charts';
import { PushOptIn } from './components/PushOptIn';
import { useQuery } from '@tanstack/react-query';
import { api } from './lib/api';
import type { ChatMessage, LeaderboardRow } from '@krikbuzz/shared';

const TABS: Tab[] = ['live', 'scorecard', 'predict', 'chat', 'ask'];
const TAB_LABEL: Record<Tab, string> = { live: 'Live', scorecard: 'Scorecard', predict: 'Predict', chat: 'Chat', ask: 'Ask' };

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

export default function App() {
  useMatchSocket();
  const tab = useStore(s => s.tab);
  const set = useStore(s => s.set);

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

  // initial REST hydration: scoreboard, leaderboard, recent chat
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
      <header className="sticky top-0 z-30 border-b border-white/10 bg-[#0E1330]/85 backdrop-blur-md">
        <div className="max-w-6xl mx-auto px-4 h-14 flex items-center justify-between">
          <a href="#/live" className="font-display text-2xl font-extrabold tracking-wide">Krik<span className="bg-gradient-to-r from-[#FFB000] to-[#FF8A00] bg-clip-text text-transparent">buzz</span> <span className="text-[#FFB000]">Live</span></a>
          <div className="flex items-center gap-3">
            <ConnPill />
            <PushOptIn />
            <UserChip />
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 mt-4">
        <Scoreboard />
        {tab === 'live' && <ChartsRow />}

        <div className="mt-4 max-w-3xl mx-auto w-full">
          {tab === 'live' && <BallFeed />}
          {tab === 'scorecard' && <ScorecardPanel />}
          {tab === 'predict' && <PredictPanel />}
          {tab === 'chat' && <ChatPanel />}
          {tab === 'ask' && <AskPanel />}
        </div>
      </main>

      {/* desktop top nav */}
      <nav className="hidden md:flex justify-center gap-2 mt-6" aria-label="Sections">
        {TABS.map(t => (
          <a key={t} href={`#/${t}`}
            className={`nav-pill rounded-xl px-5 py-2.5 text-sm font-bold border ${tab === t ? 'active-nav border-[#FFB000]/55' : 'border-white/10 text-[#8b93b8]'}`}
            aria-current={tab === t ? 'page' : undefined}>
            {TAB_LABEL[t]}
          </a>
        ))}
      </nav>

      <TabBar />
      <AuthModal />
    </div>
  );
}
