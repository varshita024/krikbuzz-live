# Krikbuzz Live

A real-time cricket match centre. A deterministic simulator drives an
always-live demo match (`demo`, T20, fictional teams); every delivery is
persisted with a monotonic `seq`, fanned out over WebSocket, and powers
predictions, fan chat, AI commentary, "Ask the match" and push alerts.

## Stack

- **Monorepo** (npm workspaces): `client/` (React + Vite + Tailwind +
  TanStack Query + Zustand + Framer Motion), `server/` (Express + `ws` +
  Prisma + PostgreSQL + optional ioredis), `shared/` (types + Zod schemas +
  pure cricket rules).
- TypeScript strict everywhere; every input validated with Zod.

## Quick start (local)

```bash
npm install
cp .env.example server/.env      # fill DATABASE_URL, JWT_SECRET, ADMIN_*
npm run db:push -w server        # create tables (or: npm run db:push)
npm run dev:server               # API + WS + simulator on :3000
npm run dev:client               # Vite dev server on :5173
```

Or everything through Docker Compose (Postgres included):

```bash
docker compose --profile app up --build
```

Two app instances behind Redis for the scale-out path:

```bash
docker compose --profile redis --profile app up --scale app=2
```

## Environment

See `.env.example`. Highlights:

| Var | Purpose |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string (required) |
| `JWT_SECRET` | JWT signing secret (min 16 chars) |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | seeds the admin account on boot |
| `BALL_INTERVAL_MS` | ball cadence, default 2500 (min 500) |
| `REDIS_URL` | enables pub/sub fan-out + simulator leader lock |
| `LLM_PROVIDER` | `gemini` (primary), `groq` (fallback), `mock` |
| `GEMINI_API_KEY` / `GROQ_API_KEY` | provider keys |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | web push (optional) |

Without any LLM key the match keeps running on deterministic template
commentary and the keyword router for Ask — nothing blocks.

## Architecture

```mermaid
flowchart LR
  subgraph sim["Simulator (leader only)"]
    RT[match runtime<br/>cursor · atomic seq · scoring]
  end
  subgraph api["Express API"]
    R[/api/*/]
    AUTH[bcrypt + JWT<br/>fan / admin]
  end
  subgraph realtime["WebSocket hub"]
    HUB[rooms per match<br/>syncing buffer → replay → live]
  end
  PG[(PostgreSQL<br/>balls · predictions · chat · cache)]
  RD[(Redis<br/>pub/sub + leader lock)]
  LLM[LLM providers<br/>commentary · ask · moderate]
  UI[React client<br/>PWA + push + voice]

  RT -->|tx: seq+1, insert ball| PG
  RT -->|publish| HUB
  HUB <-->|REDIS_URL set| RD
  API -- R --> PG
  HUB --> UI
  R --> LLM
  RT -.->|non-blocking queue| LLM
```

One writer per match: a transaction allocates `seq` and stores the ball,
*then* it is published. With `REDIS_URL` set, only the renewable-lock holder
runs the simulator; other instances still serve API/WS and receive balls via
pub/sub.

## API contract

```bash
curl localhost:3000/api/health
# {"status":"ok"}

curl -X POST localhost:3000/api/auth/signup -H 'content-type: application/json' \
  -d '{"email":"fan@example.com","password":"password123","name":"Fan"}'
# {"token":"...","user":{...}}

curl localhost:3000/api/matches
curl 'localhost:3000/api/matches/demo/balls?since=120'
curl localhost:3000/api/matches/demo/scorecard
curl localhost:3000/api/matches/demo/leaderboard
curl -X POST localhost:3000/api/matches/demo/predictions \
  -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"innings":1,"over":5,"bucket":"6-10"}'
curl -X POST localhost:3000/api/matches/demo/chat \
  -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"text":"What a knock!"}'
curl -X POST localhost:3000/api/matches/demo/ask \
  -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"question":"who is the top scorer?"}'
curl -X POST localhost:3000/api/matches/demo/simulate \
  -H "authorization: Bearer $ADMIN_TOKEN" -H 'content-type: application/json' \
  -d '{"count":5}'        # admin only
```

WebSocket: `ws://host/ws?matchId=demo&since=<seq>` — replay of every missed
ball in order, then live. Message types: `ball`, `commentary`,
`prediction_window`, `leaderboard`, `chat`, `summary`, `replay_done`.

## Tests & load test

```bash
npm test                 # Vitest: cricket rules + API contract + WS replay
npm run typecheck && npm run lint
npm run build

# 50-client fan-out test against a running server
npm run loadtest -- http://localhost:3000 50 30
```

The load test connects at the current `lastSeq` (live-only), reports missed
deliveries, p50/p95/max delivery delay vs ball `createdAt`, and client spread.
Against the dev server on localhost it reports 0 missed and p95 ≈ 50 ms.

## Assumptions & notes

- Signup always creates `fan`; the body `role` field is ignored (tested).
  Admin comes only from `ADMIN_EMAIL`/`ADMIN_PASSWORD` at boot.
- Demo match data is fictional — no real players, teams or boards.
- `seq` is monotonic across innings, cycles and restarts; the simulator
  resumes from the last stored ball.
- Predictions: one per fan per (cycle, innings, over); locks when the over's
  first delivery is generated; 10 pts exact bucket, 3 adjacent.
- Chat: 5 msgs / 10 s sliding window → 429; local multilingual blocklist then
  a 1.5 s-timeout LLM classifier → 422. LLM down ⇒ blocklist decides.
- "Ask the match": the LLM only maps the question to a fixed intent; the
  server computes every number from stored balls and fills a template.
  Unsupported questions get "I can't answer that from this match's data."
- Commentary: template line ships with the ball instantly; a background
  queue asks the LLM for 12 balls/call, caches by facts-hash, and a new line
  arrives as `{"type":"commentary","seq":...}`. Output is verified (numbers
  and names must appear in the ball facts) or the template is kept.
- Docker image runs `prisma db push` on boot (no migration files yet);
  Render uses the same command as the release step.
- PWA caches only the shell and the last scorecard — never POSTs, auth or WS.

See `docs/WALKTHROUGH.md` for the design deep-dives.
