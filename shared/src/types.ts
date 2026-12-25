// Krikbuzz shared types. Contract-exact.

export interface User {
  id: string;
  email: string;
  name: string;
  role: 'fan' | 'admin';
  createdAt: string;
}
export interface Ball {
  seq: number;
  matchId: string;
  cycle: number;
  innings: 1 | 2;
  over: number;          // 1-based
  ballInOver: number;    // delivery number within the over (incl. extras)
  batter: string;
  nonStriker: string;
  bowler: string;
  runsBat: number;
  extras: number;
  extraType: 'wide' | 'noball' | 'bye' | 'legbye' | null;
  isLegal: boolean;
  wicketType: string | null;
  wicketPlayer: string | null;
  fielder: string | null;
  totalRuns: number;
  totalWickets: number;
  legalBalls: number;
  target: number | null;
  commentary: string | null;
  createdAt: string;
}
export interface Scoreboard {
  matchId: string;
  status: 'live' | 'innings_break' | 'finished';
  cycle: number;
  innings: number;
  currentInnings: number;
  currentOver: number;   // 1-based over in progress / next
  openOver: { innings: number; over: number } | null;
  battingTeam: string;
  bowlingTeam: string;
  target: number | null;
  score: number;
  wickets: number;
  overs: string;         // e.g. "4.3"
  runRate: number;
  requiredRate: number | null;
  ballsLeft: number;
  need: number | null;
  striker: string;
  nonStriker: string;
  bowler: string;
  lastSeq: number;
  inningsEnds: { innings: number; score: number; wickets: number; overs: string }[];
}
export interface LeaderboardRow {
  userId: string;
  name: string;
  points: number;
  correct: number;
  predictions: number;
  rank?: number;
  isYou?: boolean;
}
export interface ChatMessage {
  id: string;
  matchId: string;
  userId: string;
  name: string;
  text: string;
  createdAt: string;
}
export type WsServerMessage =
  | { type: 'ball'; ball: Ball }
  | { type: 'scoreboard'; scoreboard: Scoreboard }
  | { type: 'commentary'; seq: number; commentary: string }
  | { type: 'chat'; message: ChatMessage }
  | { type: 'leaderboard'; leaderboard: LeaderboardRow[] }
  | { type: 'prediction_window'; openOver: { innings: number; over: number } | null }
  | { type: 'summary'; innings: number; highlights: string[] }
  | { type: 'replay_done'; from: number; sent: number }
  | { type: 'pong' };
export type WsClientMessage = { type: 'ping' };
