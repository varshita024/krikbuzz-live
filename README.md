# Krikbuzz Live

A real-time cricket match centre with ball-by-ball live scores, predictions, fan chat, AI commentary, and "Ask the match" — all powered by a deterministic always-on simulator.

## Table of Contents

- [Overview](#overview)
- [Features](#features)
- [How it works](#how-it-works)
- [Architecture](#architecture)
- [Tech stack](#tech-stack)
- [Quick start](#quick-start)
- [Environment variables](#environment-variables)
- [API documentation](#api-documentation)
- [Client routes](#client-routes)
- [Testing](#testing)
- [Deployment](#deployment)
- [Troubleshooting](#troubleshooting)

## Overview

Krikbuzz Live is a full-stack cricket match centre that runs a **deterministic T20 simulator** 24/7. Every delivery is persisted, broadcast over WebSocket, and powers real-time features:

- **Live scores** — scoreboard, ball-by-ball feed, over tracker, run-rate charts
- **Predictions** — fans call the next over, get scored, compete on a leaderboard
- **Fan chat** — moderated, rate-limited chat during the match
- **Ask the match** — grounded Q&A powered by AI (with deterministic fallbacks)
- **AI commentary** — template lines ship instantly; upgraded by batched, cached, verified LLM passes
- **Results & history** — every completed cycle is stored and can be replayed as a full scorecard

The demo match (`demo`) features two fictional teams (Mumbai Meteors vs Delhi Dynamos) and runs forever across 3 deterministic match scripts. The client is a PWA with light/dark themes, push notifications for wickets, and voice input for Ask.

## Features

### Live match centre

- **Split-flap scoreboard** — big numbers that flip when digits change, showing score, wickets, overs, run rate, required rate, and situation ("Need X from Y balls")
- **Over tracker** — round tokens for every delivery in the current over (dot, 1, 2, 4, 6, W, wd, nb) that roll in with animation
- **Ball-by-ball feed** — newest 60 balls hydrated over REST, then live updates over WebSocket; shows batter, bowler, runs, commentary, and innings
- **Run-rate charts** — line chart (worm) and per-over bar chart, updated in real-time
- **Connection status** — Live / Reconnecting / Offline pill with "caught up X balls" after reconnect

### Predictions & leaderboard

- **Prediction windows** — while over N is in play, fans predict over N+1; first over of an innings opens during the previous over
- **Locking** — when the over's first delivery is generated, predictions lock (lock + insert in one transaction)
- **Scoring** — 10 points for exact bucket, 3 for adjacent, 0 otherwise; scoring is idempotent
- **Leaderboard** — points, then correct picks, then earliest signup; shows your rank and top 20

### Fan chat

- **Rate limiting** — 5 messages per 10 seconds per user → HTTP 429 with countdown
- **Moderation** — multilingual blocklist (English, Hindi, Hinglish, Kannada) → 1.5 s LLM classifier → HTTP 422 on abuse
- **Plain text only** — no HTML/markdown in messages

### Ask the match

- **Grounded AI** — the LLM only maps the question to a fixed intent; the server computes every number from stored balls
- **Intents** — score, top_scorer, batter_stats, bowler_stats, top_wicket_taker, run_rate, required_rate, last_over, partnership, extras, boundaries, fall_of_wickets, unsupported
- **Templates** — answers are built from server templates with computed values; unsupported questions get "I can't answer that from this match's data"
- **Keyword router** — if the LLM is down, common intents are handled by pure-DB lookups

### AI commentary

- **Instant template** — each ball ships with a deterministic template line immediately (no waiting)
- **Batched upgrade** — a background queue asks the LLM for 12 balls at once
- **Caching** — lines are cached by hash of the ball facts; scripts repeat, so cached lines are reused on later loops
- **Verification** — LLM output is checked: every number and player name must appear in the ball facts, one line, under 140 characters — otherwise the template is kept
- **Message type** — upgraded lines arrive as `{"type":"commentary","seq":...}`

### Fixtures & results

- **Fixtures page** — live demo match card with real current score + upcoming fixtures
- **Results page** — all completed cycles (most recent first) with winner, margin, and innings scores
- **Match detail pages** — `#/match/<id>/<cycle>` shows full batting/bowling scorecards, fall of wickets, target, and result banner for any past cycle
- **Rebuild** — every completed cycle's scorecard is rebuilt on demand by replaying its stored balls through the shared cricket engine

### PWA & extras

- **Installable** — PWA manifest, service worker, app shell caching
- **Offline scorecard** — last scorecard cached locally; works offline with "last updated" time
- **Web push** — VAPID keys, opt-in button; wicket notifications (max 1 per minute per fan)
- **Voice input** — Web Speech API for Ask questions; hidden where unsupported, typing always available
- **Light/dark theme** — toggle in header, persisted in localStorage
- **Responsive** — mobile-first bottom tab bar, desktop two-column hub layout

## How it works

### The simulator

The demo match is driven by a deterministic script (3 seeded scripts rotated by cycle). The simulator maintains:

- **Cursor** — index into the flattened script balls for the current cycle
- **Innings states** — `InningsState` objects (from `shared/cricket.ts`) for innings 1 and 2, containing batting queues, stats, and fall-of-wickets
- **Sequence number** — `seq` is allocated atomically in a transaction and stored with each ball; it monotonically increases across innings, cycles, and restarts
- **Prediction locking** — the "open over" is the first over in sequence with zero deliveries; predictions lock when that over's first ball is generated
- **Scoring** — when an over ends (or the innings ends mid-over), the server scores all predictions for that over using the bucket ranges

Every ~2.5 seconds (`BALL_INTERVAL_MS`), the simulator:
1. Checks if the match is complete; if so, waits ~20 s, then resets the match (wipes balls/predictions, resets status to `live`) and starts a fresh game on the same `demo` id
2. Reads the next ball from the script
3. In a transaction: allocates `seq` (max existing + 1), stores the ball, publishes the ball to the WebSocket hub, and updates the prediction score if the over ended
4. Continues indefinitely

### WebSocket replay-then-live

When a client connects with `/ws?matchId=demo&since=<seq>`:

1. The hub registers the socket as **syncing** and starts buffering new balls
2. It reads balls from Postgres where `seq > since` in ascending order and sends them
3. It flushes the buffered live balls, skipping any with `seq` already sent
4. It sends `{"type":"replay_done"}` and marks the socket **live**
5. Going forward, only new balls are published

This guarantees no gaps, no duplicates, and minimal delay for late joiners. If `since` is omitted, the client goes live-only.

### Authentication & roles

- **Signup** — always creates a `fan` role; any `role` field in the body is ignored (tested)
- **Admin** — seeded from `ADMIN_EMAIL` and `ADMIN_PASSWORD` at boot; no other way to become admin
- **Tokens** — JWT signed with `JWT_SECRET`, expires in 7 days
- **Middleware** — `requireAuth` checks the `Authorization: Bearer <token>` header; `requireAdmin` also checks the role

### Predictions

- **Uniqueness** — constrained to `(userId, matchId, cycle, innings, over)` in the database
- **Lock check** — the lock and insert happen in the same transaction using the `openOver` state derived from stored balls; late submissions get HTTP 409
- **Scoring** — when an over ends, the server reads all predictions for that over, compares to the actual runs, and updates the leaderboard

### Chat moderation

1. **Rate limit** — sliding window: 5 messages per 10 seconds per user → HTTP 429
2. **Blocklist** — multilingual profanity list (English, Hindi, Hinglish, Kannada) with symbol-swapped variants
3. **LLM classifier** — if the blocklist passes, an LLM is asked to classify as "abusive" or "clean" with a 1.5 s timeout → HTTP 422 on "abusive"
4. **Fallback** — if the LLM is down or times out, the blocklist decides

### Ask the match (grounded AI)

1. The LLM is prompted to map the question to JSON: `{intent, params}` from a fixed list of intents
2. Zod validates the JSON; if invalid, the keyword router handles common intents
3. The server computes the result by reading stored balls of the current cycle and runs the appropriate lookup
4. The answer is built from a server template with those values
5. Unsupported intents, unknown players, predictions, opinions, or other matches get "I can't answer that from this match's data."

### History rebuild

Every ball is stored per cycle. To show a past match's scorecard:

1. The server reads all balls for that cycle from Postgres
2. It replays them through the shared `scorecardFromBalls` function (which uses `applyBall` from `shared/cricket.ts`)
3. This rebuilds the full `InningsState` objects, from which batting/bowling figures, fall of wickets, and target are extracted
4. No extra tables are needed — the ball history is the source of truth

## Architecture

```
┌─────────────────────────────────────────────────────────────────────┐
│                           Browser (PWA)                             │
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────┐  ┌─────────────┐│
│  │ Live Hub    │  │ Scorecard   │  │ Predict     │  │ Chat / Ask  ││
│  │ (React)     │  │ (TanStack)  │  │ (Zustand)   │  │ (WS + API)  ││
│  └──────┬──────┘  └──────┬──────┘  └──────┬──────┘  └──────┬──────┘│
│         │                │                │                │        │
│         └────────────────┴────────────────┴────────────────┘        │
│                            WebSocket (ws://host/ws)               │
└─────────────────────────────────────────────────────────────────────┘
                                    │
┌─────────────────────────────────────────────────────────────────────┐
│                        Server (Express + ws)                       │
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────┐  ┌─────────────┐│
│  │ API Router  │  │ WS Hub      │  │ Simulator   │  │ LLM Layer   ││
│  │ (REST)      │  │ (replay)    │  │ (runtime)   │  │ (Gemini)    ││
│  └──────┬──────┘  └──────┬──────┘  └──────┬──────┘  └──────┬──────┘│
│         │                │                │                │        │
│         └────────────────┴────────────────┴────────────────┘        │
│                         Prisma ORM                                     │
└─────────────────────────────────────────────────────────────────────┘
                                    │
┌─────────────────────────────────────────────────────────────────────┐
│                        PostgreSQL                                   │
│  matches  balls  predictions  chat_messages  commentary_cache        │
└─────────────────────────────────────────────────────────────────────┘
                                    │
┌─────────────────────────────────────────────────────────────────────┐
│                        Redis (optional)                             │
│           pub/sub fan-out  +  simulator leader lock                 │
└─────────────────────────────────────────────────────────────────────┘
```

**One writer per match:** the simulator allocates `seq` and stores the ball in a transaction, *then* publishes. With `REDIS_URL` set, only the renewable-lock holder runs the simulator; other instances serve API/WS and receive balls via pub/sub.

**Reconnect replay:** the client persists `lastSeq` in localStorage, hydrates the latest ~60 balls over REST (`/balls?tail=60`), then opens `/ws?matchId=demo&since=<seq>`. The hub buffers live balls while reading history, sends stored balls in order, flushes the buffer skipping duplicates, then marks the socket live.

## Tech stack

### Client (`client/`)

- React 18 — UI library
- Vite — build tool + dev server
- Tailwind CSS v4 — styling with light/dark theme
- TanStack Query — data fetching, caching, cache invalidation
- Zustand — global state (single source of truth for match data)
- Framer Motion — animations (not heavily used)
- PWA — manifest, service worker, offline support
- Web Speech API — voice input for Ask

### Server (`server/`)

- Express — REST API
- `ws` — WebSocket server
- Prisma 6 — ORM for PostgreSQL
- PostgreSQL — persistent storage
- ioredis — optional Redis client (when `REDIS_URL` is set)
- bcrypt — password hashing (cost 10)
- jsonwebtoken — JWT authentication
- web-push — VAPID for push notifications
- Zod — input validation

### Shared (`shared/`)

- Pure cricket rules engine — overs, extras, strike rotation, dismissals, scorecard rebuild
- Wire types — TypeScript interfaces for Ball, Scoreboard, User, etc.
- Zod schemas — validation for API inputs

## Quick start

### Local development (with embedded Postgres)

```bash
git clone <repo> && cd accio
npm install
cp .env.example server/.env     # edit: set DATABASE_URL, JWT_SECRET, ADMIN_*
npm run db:push                 # create tables
npm run dev:server              # API + WS + simulator → http://localhost:3000
npm run dev:client              # Vite dev server → http://localhost:5173
```

### Docker Compose (recommended)

```bash
docker compose --profile app up --build
```

This spins up Postgres, the app server, and the client builder. Access at http://localhost:3000.

### Scale-out with Redis

```bash
docker compose --profile redis --profile app up --scale app=2
```

Two app instances behind Redis — one holds the simulator lock, both serve API/WS and receive balls via pub/sub.

## Environment variables

See `.env.example`. Required variables:

| Var | Purpose | Example |
| --- | --- | --- |
| `DATABASE_URL` | PostgreSQL connection string | `postgresql://user:pass@localhost:5432/krikbuzz` |
| `JWT_SECRET` | JWT signing secret (min 16 chars) | `your-super-secret-jwt-key-here` |
| `ADMIN_EMAIL` | Admin account email | `admin@example.com` |
| `ADMIN_PASSWORD` | Admin account password | `securepassword123` |

Optional variables:

| Var | Purpose | Default |
| --- | --- | --- |
| `PORT` | Server port | `3000` |
| `BALL_INTERVAL_MS` | Ball cadence (min 500) | `2500` |
| `SIM_ENABLED` | Enable/disable simulator | `true` |
| `REDIS_URL` | Redis connection (enables pub/sub + leader lock) | `null` |
| `LLM_PROVIDER` | `gemini`, `groq`, or `mock` | `mock` |
| `GEMINI_API_KEY` | Gemini API key | `null` |
| `GROQ_API_KEY` | Groq API key | `null` |
| `VAPID_PUBLIC_KEY` | Web push public key | `null` |
| `VAPID_PRIVATE_KEY` | Web push private key | `null` |

**Note:** `server/.env` is gitignored — never commit secrets. Use `.env.example` as a template.

## API documentation

### Health

```bash
GET /api/health
Response: {"status":"ok"}
```

### Authentication

```bash
POST /api/auth/signup
Body: {"email":"fan@example.com","password":"password123","name":"Fan"}
Response: {"token":"...","user":{...}}

POST /api/auth/login
Body: {"email":"fan@example.com","password":"password123"}
Response: {"token":"...","user":{...}}

GET /api/auth/me
Headers: Authorization: Bearer <token>
Response: {"user":{...}}
```

### Matches

```bash
GET /api/matches
Response: {"matches":[{id,name,status,cycle,battingTeam,bowlingTeam,scoreboard}]}

GET /api/matches/:id
Response: {id,name,status,cycle,battingTeam,bowlingTeam,scoreboard,lastSeq}

GET /api/matches/:id/scorecard
Response: {cycle,target,innings1,innings2}
# innings1/2: {runs,wickets,legalBalls,overs,runRate,completed,endReason,batting,bowling,fallOfWickets}

GET /api/matches/:id/scorecard?cycle=28
Response: same format, for a past cycle (rebuilt from stored balls)

GET /api/matches/:id/results
Response: {results:[{cycle,inn1Team,inn2Team,innings1,innings2,result,winner,finishedAt}]}

GET /api/matches/:id/balls?since=<seq>
Response: {"balls":[{seq,cycle,innings,over,ballInOver,batter,nonStriker,bowler,runsBat,extras,...}]}

GET /api/matches/:id/balls?tail=60
Response: {"balls":[...]}  # latest N balls, newest first (for client hydration)
```

### Predictions

```bash
POST /api/matches/:id/predictions
Headers: Authorization: Bearer <token>
Body: {"innings":1,"over":5,"bucket":"6-10"}
Response: {"ok":true} | 409 (late/duplicate) | 400 (bad bucket)
```

### Leaderboard

```bash
GET /api/matches/:id/leaderboard
Response: {"leaderboard":[{userId,name,points,correctPicks,rank,isYou}]}
```

### Chat

```bash
GET /api/matches/:id/chat?since=<id>
Response: {"messages":[{id,matchId,userId,name,text,createdAt}]}

POST /api/matches/:id/chat
Headers: Authorization: Bearer <token>
Body: {"text":"What a knock!"}
Response: {"message":{...}} | 429 (rate limit) | 422 (moderation)
```

### Ask

```bash
POST /api/matches/:id/ask
Headers: Authorization: Bearer <token>
Body: {"question":"who is the top scorer?"}
Response: {"answer":"Reyansh Bose with 70 runs"}
```

### Admin (only if `role:admin`)

```bash
POST /api/matches/:id/simulate
Headers: Authorization: Bearer <admin_token>
Body: {"count":5}  # optional, default 1, max 36
Response: {"balls":[...]}
```

### WebSocket

```
ws://host/ws?matchId=demo&since=<seq>
```

Replay every missed ball in order, then live. Message types:

- `{"type":"ball","seq":...,"ball":{...}}`
- `{"type":"commentary","seq":...}` — upgraded LLM line
- `{"type":"prediction_window","openOver":{...}}`
- `{"type":"leaderboard","leaderboard":[...]}`
- `{"type":"chat","message":{...}}`
- `{"type":"summary","innings":...}`
- `{"type":"scoreboard","scoreboard":{...}}`
- `{"type":"replay_done"}`

## Client routes

Hash-based routing (`/#/path`):

| Route | Description |
| --- | --- |
| `#/live` | Match centre — scoreboard, charts, ball-by-ball feed |
| `#/scorecard` | Full current scorecard (batting/bowling tables) |
| `#/predict` | Prediction buckets + leaderboard |
| `#/chat` | Fan chat |
| `#/ask` | Ask the match (suggestion chips + voice input) |
| `#/fixtures` | Live match card + upcoming fixtures |
| `#/results` | Completed cycles list; click for detail |
| `#/match/<id>/<cycle>` | Full scorecard for a past cycle (batting/bowling, fall of wickets, result) |

Mobile: bottom tab bar shows the first 5 routes. Desktop: two-column hub layout with Commentary/Scorecard/Match Info tabs on the left, Predict/Chat/Ask on the right.

## Testing

```bash
npm test                 # Vitest: cricket rules + API contract + WS replay
npm run typecheck        # TypeScript strict check on all workspaces
npm run lint             # ESLint with flat config
npm run build            # Vite production build (client) + TypeScript check (server/shared)
```

### Load test

```bash
npm run loadtest -- http://localhost:3000 50 30
```

Spins up 50 WebSocket clients, connects at the current `lastSeq` (live-only), runs for 30 seconds, and reports:

- Missed deliveries
- p50/p95/max delivery delay vs ball `createdAt`
- Spread between first and last client

**Verified results** (dev server on localhost): 0 missed balls, p50 ≈ 44 ms, p95 ≈ 47 ms, max ≈ 48 ms.

## Deployment

### Dockerfile

Multi-stage build:

1. Build stage: installs dependencies, runs `prisma generate` and `tsc` for server, `vite build` for client
2. Runtime stage: copies node_modules, compiled server, and built client; runs `prisma db push` on boot

### Render

`render.yaml` configures:

- Web service in Singapore region
- Postgres database
- Key Value store (Redis, optional)
- Release command: `npm run db:push` (migrations)
- Health check: `/api/health`
- Auto-deploys on push to `main`

### CI

`.github/workflows/ci.yml` runs typecheck, lint, and tests on every push.

## Troubleshooting

### Server won't start on port 3000

```bash
# Windows: kill the process
npx kill-port 3000

# Or manually find and kill:
netstat -ano | findstr :3000
taskkill /PID <PID> /F
```

### Postgres connection errors

Make sure `DATABASE_URL` in `server/.env` is correct. For local embedded Postgres:

```bash
# Check if Postgres is running on 5432
netstat -ano | findstr :5432
```

### Balls not appearing in the feed

- Check `/api/health` — server must be live
- Check browser console for WebSocket errors
- Hard-refresh the page (Ctrl+Shift+R) to bypass the service worker cache

### Login not working

- Verify `JWT_SECRET` is set in `server/.env` (min 16 chars)
- Check that the user was created correctly (admin seeded from `ADMIN_EMAIL`/`ADMIN_PASSWORD`)

### Predictions locking early/late

- The open over is the first over with zero deliveries; predictions lock when that over's first ball is generated
- If you're on the previous over, prediction may lock before you expect
- Check `/api/matches/demo` for `currentInnings`, `currentOver`, and `openOver`

### Chat 429 errors

- You hit the 5 messages / 10 seconds limit. Wait and try again.

### Ask returning "I can't answer that"

- The question was mapped to an unsupported intent, mentioned a player not in the match, or asked about predictions/opinions/other matches
- Check the logs for LLM errors if you provided an API key

### Theme not persisting

- Check that `localStorage` is enabled (private/incognito mode disables it)
- The theme is stored in `kb_theme` key

### Deployed site not updating

- The service worker caches `index.html` and the JS bundle
- Force a hard refresh (Ctrl+Shift+R) or unregister the service worker in DevTools
- New deploys should update automatically with the `sw.js` version bump

## See also

- [`docs/WALKTHROUGH.md`](docs/WALKTHROUGH.md) — design deep-dives: reconnect replay, AI grounding, what breaks at 100k fans
- [`server/src/sim/runtime.ts`](server/src/sim/runtime.ts) — simulator implementation
- [`shared/src/cricket.ts`](shared/src/cricket.ts) — pure cricket rules engine
