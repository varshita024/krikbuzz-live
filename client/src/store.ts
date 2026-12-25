import type { Ball, Scoreboard, ChatMessage, LeaderboardRow, User } from '@krikbuzz/shared';
import { create } from 'zustand';

export type ConnState = 'live' | 'reconnecting' | 'offline';
export type Tab = 'live' | 'scorecard' | 'predict' | 'chat' | 'ask';

interface MatchState {
  // auth
  token: string | null;
  user: User | null;
  // connection
  conn: ConnState;
  caughtUp: number;         // balls received after a reconnect
  // match data (source of truth)
  scoreboard: Scoreboard | null;
  balls: Ball[];            // recent balls, newest first (capped)
  lastSeq: number;
  newBallsCount: number;    // balls arrived while user scrolled up
  leaderboard: LeaderboardRow[];
  chat: ChatMessage[];
  summaries: Record<number, string[]>;
  commentary: Record<number, string>;
  // ui
  tab: Tab;
  authOpen: boolean;
  pendingAction: (() => void) | null;

  set: (p: Partial<MatchState>) => void;
  pushBall: (b: Ball) => void;
  setCommentary: (seq: number, text: string) => void;
  pushChat: (m: ChatMessage) => void;
  setLeaderboard: (l: LeaderboardRow[]) => void;
  setSummary: (innings: number, h: string[]) => void;
  requireAuth: (action: () => void) => void;
  clearNewBalls: () => void;
}

const MAX_BALLS = 300;
const MAX_CHAT = 200;

export const useStore = create<MatchState>((set, get) => ({
  token: localStorage.getItem('kb_token'),
  user: JSON.parse(localStorage.getItem('kb_user') || 'null'),
  conn: 'offline',
  caughtUp: 0,
  scoreboard: null,
  balls: [],
  lastSeq: 0,
  newBallsCount: 0,
  leaderboard: [],
  chat: [],
  summaries: {},
  commentary: {},
  tab: 'live',
  authOpen: false,
  pendingAction: null,

  set: (p) => set(p),

  pushBall: (b) => {
    const s = get();
    if (b.seq <= s.lastSeq) return; // ignore duplicates / old replay
    const atBottom = typeof document === 'undefined' ||
      window.scrollY + window.innerHeight >= document.body.scrollHeight - 250;
    set({
      lastSeq: b.seq,
      balls: [b, ...s.balls].slice(0, MAX_BALLS),
      newBallsCount: atBottom ? 0 : s.newBallsCount + 1,
      commentary: b.commentary ? { ...s.commentary, [b.seq]: b.commentary } : s.commentary,
    });
  },

  setCommentary: (seq, text) => set(s => ({ commentary: { ...s.commentary, [seq]: text } })),

  pushChat: (m) => set(s => ({ chat: [...s.chat, m].slice(-MAX_CHAT) })),

  setLeaderboard: (l) => set({ leaderboard: l }),

  setSummary: (innings, h) => set(s => ({ summaries: { ...s.summaries, [innings]: h } })),

  requireAuth: (action) => {
    if (get().token) action();
    else set({ authOpen: true, pendingAction: action });
  },

  clearNewBalls: () => set({ newBallsCount: 0 }),
}));
