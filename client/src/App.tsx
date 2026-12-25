import { useEffect } from 'react';
import { useStore } from './store';
import { useMatchSocket } from './hooks/useMatchSocket';
import { Scoreboard } from './components/Scoreboard';
import { BallFeed, ScorecardPanel, PredictPanel, ChatPanel, AskPanel, TabBar } from './components/Panels';
import { AuthModal, UserChip } from './components/Auth';
import { PushOptIn } from './components/PushOptIn';
import { RunRateWorm, OverBars } from './components/Charts';
import { useQuery } from '@tanstack/react-query';
import { api } from './lib/api';
import type { ChatMessage, LeaderboardRow } from '@krikbuzz/shared';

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
  const balls = useStore(s => s.balls);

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
          <div className="flex items-center gap-2">
            <span className="font-display text-xl font-extrabold tracking-wide">Krikbuzz <span className="text-[#FFB000]">Live</span></span>
          </div>
          <div className="flex items-center gap-3">
            <ConnPill />
            <PushOptIn />
            <UserChip />
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 mt-4">
        <Scoreboard />
        <RunRateWorm balls={balls} />
        <OverBars balls={balls} />

        {/* desktop: scoreboard top; feed middle; predict+leaderboard left; chat+ask right */}
        <div className="hidden md:grid md:grid-cols-12 gap-4 mt-4">
          <div className="col-span-3"><PredictPanel /></div>
          <div className="col-span-6 space-y-4">
            <BallFeed />
            <ScorecardPanel />
          </div>
          <div className="col-span-3 space-y-4">
            <AskPanel />
            <ChatPanel />
          </div>
        </div>

        {/* mobile: single panel per tab */}
        <div className="md:hidden mt-4">
          {tab === 'live' && <BallFeed />}
          {tab === 'scorecard' && <ScorecardPanel />}
          {tab === 'predict' && <PredictPanel />}
          {tab === 'chat' && <ChatPanel />}
          {tab === 'ask' && <AskPanel />}
        </div>
      </main>

      <TabBar />
      <AuthModal />
    </div>
  );
}
