import { useEffect, useRef } from 'react';
import { useStore } from '../store';
import { api } from '../lib/api';
import type { WsServerMessage, Ball } from '@krikbuzz/shared';

const BACKOFF_BASE = 800;
const BACKOFF_MAX = 15000;

export function useMatchSocket() {
  const wsRef = useRef<WebSocket | null>(null);
  const attempts = useRef(0);

  useEffect(() => {
    let disposed = false;
    let reconnectTimer: number | undefined;

    const connect = () => {
      if (disposed) return;
      const { lastSeq, set, pushBall } = useStore.getState();
      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      const ws = new WebSocket(`${proto}://${location.host}/ws?matchId=demo&since=${lastSeq}`);
      wsRef.current = ws;

      ws.onopen = () => {
        attempts.current = 0;
        set({ conn: 'live' });
      };
      ws.onmessage = (ev) => {
        let msg: WsServerMessage;
        try { msg = JSON.parse(ev.data); } catch { return; }
        const s = useStore.getState();
        switch (msg.type) {
          case 'ball': pushBall(msg.ball); break;
          case 'scoreboard': s.set({ scoreboard: msg.scoreboard }); break;
          case 'commentary': s.setCommentary(msg.seq, msg.commentary); break;
          case 'chat': s.pushChat(msg.message); break;
          case 'leaderboard': s.setLeaderboard(msg.leaderboard); break;
          case 'prediction_window': s.set({ scoreboard: s.scoreboard ? { ...s.scoreboard, openOver: msg.openOver } : s.scoreboard }); break;
          case 'summary': s.setSummary(msg.innings, msg.highlights); break;
          case 'replay_done':
            if (msg.sent > 0) s.set({ caughtUp: msg.sent, conn: 'live' });
            setTimeout(() => useStore.getState().set({ caughtUp: 0 }), 6000);
            break;
          case 'pong': break;
        }
      };
      ws.onclose = () => {
        if (disposed || ws !== wsRef.current) return; // stale socket replaced by reconnect()
        useStore.getState().set({ conn: 'reconnecting' });
        const jitter = Math.random() * 400;
        const delay = Math.min(BACKOFF_MAX, BACKOFF_BASE * 2 ** attempts.current) + jitter;
        attempts.current += 1;
        reconnectTimer = window.setTimeout(connect, delay);
      };
      ws.onerror = () => { try { ws.close(); } catch { /* */ } };
    };

    // Hydrate the feed with the latest ~60 balls first, THEN go live —
    // avoids replaying the entire match history on every page load.
    void (async () => {
      try {
        const r = await api<{ balls: Ball[] }>('/matches/demo/balls?tail=60');
        if (!disposed && r.balls?.length) useStore.getState().initBalls(r.balls);
      } catch { /* feed stays empty until live balls arrive */ }
      connect();
    })();

    const reconnect = () => {
      if (wsRef.current && wsRef.current.readyState !== WebSocket.CLOSED) {
        try { wsRef.current.close(); } catch { /* */ }
      }
      connect();
    };
    // reconnect on tab visible / online
    const onVisible = () => { if (document.visibilityState === 'visible' && wsRef.current?.readyState !== WebSocket.OPEN) reconnect(); };
    const onOnline = () => reconnect();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onOnline);

    return () => {
      disposed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      wsRef.current?.close();
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onOnline);
    };
  }, []);
}
