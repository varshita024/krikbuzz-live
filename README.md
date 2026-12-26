# Krikbuzz Live

**A real-time cricket match centre** — ball-by-ball live scores, split-flap
scoreboard, fan predictions, moderated chat, AI commentary and "Ask the match",
all powered by an always-on deterministic simulator.

![stack](https://img.shields.io/badge/stack-TypeScript%20·%20React%20·%20Express%20·%20Prisma%20·%20Postgres-17205C)

## Features

- **Always-live demo match** — a T20 between two fictional teams, one ball
  every ~2.5 s, looping forever across deterministic match scripts
- **Real-time everywhere** — reconnect-safe WebSocket delivery: missed balls
  replay in order, then live traffic resumes with no gaps or duplicates
- **Match centre UI** — light/dark theme, "Around the Grounds" cards,
  fixtures, results, full match detail pages with batting/bowling scorecards,
  fall of wickets and targets
- **Predictions** — call the next over (`0-5` / `6-10` / `11+`), scored 10/3
  points, with a live leaderboard and caller rank
- **Fan chat** — rate-limited, moderated (multilingual blocklist + LLM
  classifier), plain-text rendering only
- **Ask the match** — grounded Q&A: the LLM only picks an intent, the server
  computes every number from stored balls; unsupported questions are refused
- **AI commentary** — template line ships instantly with each ball; a batched,
  cached, verified LLM pass upgrades lines in the background
- **PWA + extras** — installable, offline scorecard, web-push wicket alerts,
  voice input for Ask

## Stack

npm-workspaces monorepo, TypeScript strict, Zod-validated inputs:

| Workspace | Contents |
| --- | --- |
| `client/` | React 18 · Vite · Tailwind v4 · TanStack Query · Zustand · Framer Motion · PWA |
| `server/` | Express · `ws` · Prisma · PostgreSQL · optional ioredis · bcrypt · JWT · web-push |
| `shared/` | Wire types · Zod schemas · pure cricket rules engine |

## Quick start

```bash
git clone <repo> && cd accio
npm install
cp .env.example server/.env     # set DATABASE_URL, JWT_SECRET, ADMIN_*
npm run db:push                 # create tables
npm run dev:server              # API + WS + simulator → http://localhost:3000
npm run dev:client              # Vite dev server → http://localhost:5173
```

Or all-in-one with Docker (Postgres included):

```bash
docker compose --profile app up --build
```

Scale-out path — two app instances behind Redis (pub/sub fan-out + simulator
leader lock):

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
| `BALL_INTERVAL_MS` | ball cadence, default `2500` (min 500) |
| `SIM_ENABLED` | set `false` to run API/WS without the simulator |
| `REDIS_URL` | enables pub/sub fan-out + simulator leader lock |
| `LLM_PROVIDER` | `gemini` (primary) → `groq` (fallback) → `mock` |
| `GEMINI_API_KEY` / `GROQ_API_KEY` | provider keys |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | web push (optional) |

No LLM key? The match keeps running on deterministic template commentary and
a keyword router for Ask — nothing blocks.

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
  R --> PG
  HUB --> UI
  R --> LLM
  RT -.->|non-blocking queue| LLM
```

**One writer per match:** a transaction allocates `seq` and stores the ball,
*then* it is published. With `REDIS_URL` set, only the renewable-lock holder
runs the simulator; other instances serve API/WS and receive balls via pub/sub.

**Reconnect replay:** the client persists `lastSeq` in localStorage, hydrates
the latest ~60 balls over REST, then opens `/ws?matchId=demo&since=<seq>`.
The hub registers the socket as *syncing*, buffers live balls, replays stored
balls `seq > since` in order, flushes the buffer skipping duplicates, then
marks it live. Heartbeats and per-socket backpressure drop dead clients.

**History:** every completed cycle's scorecard is rebuilt on demand by
replaying its stored balls through the shared cricket engine — results and
match detail pages need no extra tables.

## API contract

```bash
curl localhost:3000/api/health
# {"status":"ok"}

curl -X POST localhost:3000/api/auth/signup -H 'content-type: application/json' \
  -d '{"email":"fan@example.com","password":"password123","name":"Fan"}'
# {"token":"...","user":{...}}

curl localhost:3000/api/matches
curl 'localhost:3000/api/matches/demo/balls?since=120'
curl 'localhost:3000/api/matches/demo/balls?tail=60'      # latest N balls
curl localhost:3000/api/matches/demo/scorecard
curl 'localhost:3000/api/matches/demo/scorecard?cycle=28' # past cycle
curl localhost:3000/api/matches/demo/results              # completed cycles
curl localhost:3000/api/matches/demo/leaderboard
curl localhost:3000/api/push/vapid-key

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
`prediction_window`, `leaderboard`, `chat`, `summary`, `replay_done`,
`scoreboard`.

Client routes (hash-based): `#/live` `#/scorecard` `#/predict` `#/chat`
`#/ask` `#/fixtures` `#/results` `#/match/<id>/<cycle>`.

## Tests & load test

```bash
npm test                 # Vitest: cricket rules + API contract + WS replay
npm run typecheck
npm run lint
npm run build

# 50-client fan-out test against a running server
npm run loadtest -- http://localhost:3000 50 30
```

The load test connects at the current `lastSeq` (live-only) and reports missed
deliveries plus p50/p95/max delivery delay vs ball `createdAt`. Against the
dev server on localhost: **0 missed, p95 ≈ 50 ms**.

## Project structure

```
client/src
  App.tsx               routes, theme, layout (hub / pages)
  store.ts              Zustand store — single source of truth
  hooks/useMatchSocket  reconnecting WS client w/ hydration
  components/           Scoreboard, Panels, Charts, Auth, Pages, …
server/src
  app.ts / routes.ts    Express app + REST contract
  ws/hub.ts             rooms, replay-then-live handshake, heartbeat
  sim/runtime.ts        simulator: cursor, atomic seq, prediction scoring
  sim/history.ts        per-cycle scorecard/results rebuilt from balls
  cricket/scripts.ts    3 seeded deterministic match scripts
  llm/                  provider layer, commentary queue, ask intents
  chat/moderation.ts    blocklist + LLM classifier
shared/src
  cricket.ts            pure rules: overs, extras, strike, dismissals, cards
  schemas.ts            Zod input schemas
  types.ts              wire types
```

## Assumptions & notes

- Signup always creates `fan`; a `role` field in the body is ignored (tested).
  Admin comes only from `ADMIN_EMAIL`/`ADMIN_PASSWORD` at boot.
- Demo match data is fictional — no real players, teams or boards.
- `seq` is monotonic across innings, cycles and restarts; the simulator
  resumes from the last stored ball and loops forever.
- Predictions: one per fan per (cycle, innings, over); locks when the over's
  first delivery is generated (lock + insert in one transaction); 10 pts
  exact bucket, 3 adjacent, else 0. Scoring is idempotent.
- Chat: 5 msgs / 10 s sliding window → 429; local multilingual blocklist then
  a 1.5 s-timeout LLM classifier → 422. LLM down ⇒ blocklist decides.
- "Ask the match": the LLM only maps the question to a fixed intent; the
  server computes every number from stored balls and fills a template.
  Unsupported questions get "I can't answer that from this match's data."
- Commentary: template line ships with the ball instantly; a background
  queue asks the LLM for 12 balls/call, caches by facts-hash, and a new line
  arrives as `{"type":"commentary","seq":...}`. Output is verified (every
  number and name must appear in the ball facts) or the template is kept.
- Docker image runs `prisma db push` on boot (no migration files yet);
  Render uses the same command as the release step.
- PWA caches only the shell and the last scorecard — never POSTs, auth or WS.

See [`docs/WALKTHROUGH.md`](docs/WALKTHROUGH.md) for the design deep-dives:
reconnect replay, how invented stats are prevented, and what breaks first at
100k fans.
