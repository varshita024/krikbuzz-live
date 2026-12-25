# Krikbuzz Live

A real-time cricket match centre. A ball simulator drives an always-live demo
match (`demo`); every delivery is persisted with a monotonic `seq`, fanned out
over WebSocket, and powers predictions, chat, commentary and "Ask the match".

## Run

```bash
npm install
npm start            # http://localhost:3000
npm test             # contract tests (server must be running)
npm run seed:admin -- you@example.com   # promote a user to admin
```

Env vars: `PORT`, `SIM_INTERVAL_MS` (default 2600), and optional LLM config:
`LLM_API_KEY`, `LLM_BASE_URL` (default OpenRouter), `LLM_MODEL`.
Any OpenAI-compatible endpoint works (Groq, OpenRouter, Together, vLLM…).
Without a key, deterministic grounded fallbacks are used — nothing blocks.

## Architecture

```
simulator (engine.js) ──► SQLite (balls, predictions, chat, users)
        │                        │
        ▼                        ▼
   WS hub (hub.js)          REST API (routes.js)
        │                        │
        └────► fans ◄─────────────┘   static UI (public/)
```

- **Sequencing**: `balls.seq` is an AUTOINCREMENT primary key — total order per
  match. `GET /api/matches/:id/balls?since=N` and `WS /ws?matchId=&since=N`
  both replay everything after `seq N` before live traffic resumes.
- **Scoreboard**: computed from stored balls — legal balls only (wides/no-balls
  add runs but not deliveries), so overs/run-rate are correct to the ball.
- **Predictions**: open only for the next un-started over; locked implicitly
  once its first ball exists. Scored at over end: 10 exact bucket, 3 adjacent.
- **Chat**: 5 msgs / 10 s per user (in-memory sliding window), LLM moderation
  → HTTP 422 on abuse.
- **Ask the match**: answers are generated with a stats-only prompt containing
  score, top scorers, leaderboard, current over. The model is instructed to
  reply `CANNOT_ANSWER` when data is insufficient; deterministic fallbacks
  answer the common questions without any model at all — numbers always come
  from the DB, never invented.

## API contract

See `test/contract.test.js` — it exercises every required endpoint.

## Scaling notes (G1)

The hub is a single-process `ws` room map. To scale horizontally: run N
stateless API/WS instances behind a load balancer and add Redis pub/sub —
publish each ball event to `match:<id>` and have every instance broadcast to
its local sockets. Ball persistence stays single-writer (the simulator);
reads (`balls?since`) are safe on replicas via a read replica.

## What breaks first at 100k fans

1. **JSON serialization per send** — `JSON.stringify` once per message is
   already shared, but per-socket backpressure isn't handled; slow clients
   need per-socket queues + drop-oldest on `balls` (score is recoverable via
   `since=` replay).
2. **Replay storms** — a mass reconnect re-queries and re-sends history;
   shard replay by seq ranges or serve snapshots.
3. **SQLite writes** — fine for one ball/2.6 s; chat inserts would need
   batching or Postgres at real scale.
4. **LLM calls** — already non-blocking with timeouts; add a queue + cache
  for commentary templates at scale.
