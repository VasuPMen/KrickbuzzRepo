# Krikbuzz Live

A live cricket match centre with AI. Every ball reaches every fan in well under a second, a fan who loses network catches up without missing one, and the match page has AI commentary, predictions with a leaderboard, fan chat and "Ask the match".

**Live site:** https://krikbuzz-live-ywd3.onrender.com
**Always-live demo match:** https://krikbuzz-live-ywd3.onrender.com/match/demo
**How it works, and why:** [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)

**Stack:** React, Node (Express), MongoDB, Socket.IO and plain WebSocket, optional Redis, Groq and Gemini for the AI. JavaScript throughout.

- [What is built](#what-is-built)
- [Run it](#run-it)
- [Settings](#settings)
- [Using it](#using-it)
- [API](#api)
- [Tests](#tests)
- [Deploy](#deploy)
- [Project layout](#project-layout)
- [Known limits](#known-limits)

## What is built

| | Requirement | How it is met | Where |
| --- | --- | --- | --- |
| M1 | Auth and roles | Sign-up and login; `fan` and `admin` checked on the server for every request | `server/src/routes/auth.js`, `server/src/middleware/auth.js` |
| M2 | Live feed | Every ball is stored with a sequence number; one shared scorecard, correct to the ball | `shared/cricket.js`, `server/src/services/` |
| M3 | Realtime | WebSocket fan-out; a reconnecting fan sends their last `seq` and gets every missed ball, in order, before live ones | `server/src/realtime/hub.js` |
| M4 | Predictions | Locked before the over's first ball, one per fan per over, 10 or 3 points, live leaderboard | `server/src/services/predictions.js` |
| M5 | Fan chat | Realtime, 5 messages per 10 seconds, abuse blocked with 422 by a local filter and the AI | `server/src/routes/matches.js`, `server/src/ai/moderation.js` |
| M6 | AI | A commentary line for every ball, and answers checked against the scorecard before a fan sees them | `server/src/ai/` |
| M7 | Product quality | Mobile-first; sizes follow the screen; loading, empty and error states; keyboard and screen-reader support | `client/src/` |
| G1 | Two instances | Redis pub/sub between servers, with one bowling and the other ready to take over | `server/src/realtime/bus.js`, `docker-compose.yml` |
| G2 | Innings summary | A headline and 3 highlights when an innings ends | `server/src/ai/summary.js` |
| Bonus | Wicket alerts | Web push notifications | `server/src/services/push.js` |
| Bonus | Offline scorecard | Installable PWA that reopens the last scorecard without a network | `client/sw/sw.js`, `client/src/lib/useMatch.js` |
| Bonus | Voice "Ask the match" | Spoken questions and spoken answers | `client/src/components/Ask.jsx`, `server/src/ai/transcribe.js` |

## Run it

You need **Node 22.12 or newer** (24 is what the live site uses). Nothing else: without a `MONGODB_URI`, an embedded MongoDB is downloaded once (about 600 MB on Windows) and keeps its data in `server/.data`.

```bash
npm install
npm run build
npm start          # http://localhost:4000
```

The demo match starts at once at http://localhost:4000/match/demo. To score your own matches, set an admin account first (see below).

For development, `npm run dev` serves the client with hot reload on http://localhost:5173.

## Settings

Copy `.env.example` to `.env`. Locally everything is optional.

| Setting | What it does |
| --- | --- |
| `MONGODB_URI` | The database. Required in production. |
| `JWT_SECRET` | Signs logins. Required in production. |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Creates the admin account at startup. Changing the password here changes it at the next start and logs that account out everywhere. |
| `GROQ_API_KEY`, `GEMINI_API_KEY` | Turn on the AI. Set both if you can: fans' questions and moderation try Groq first, and the demo's commentary uses Gemini. Groq also turns recorded voice questions into text. |
| `OPENROUTER_API_KEY`, or `LLM_BASE_URL` with `LLM_API_KEY` and `LLM_MODEL` | More AI providers. The second form takes any OpenAI-compatible service. |
| `REDIS_URL` | Needed only to run more than one instance. |

`.env.example` lists the rest.

**Without an AI key everything still works.** Commentary uses built-in lines, "Ask the match" answers common questions from the scorecard, and chat uses the local abuse filter. The same happens when a free tier's daily limit runs out. Commentary is labelled "AI" only when a model wrote it.

## Using it

**Fans** need no account to watch, read the scorecard or ask questions. Logging in adds predictions and chat.

**Operators** (the admin account) create matches and score them. Fans see only what the operator enters.

1. **Create match:** two teams of 2 to 11 players, a venue and the overs. Tick **Upcoming match** to announce it first and add the players later. If you give it a start time it goes live by itself at that time, or earlier if you start it.
2. **Toss**, then **Start match**. If the match went live by itself, enter the toss before scoring.
3. Choose two batters and a bowler, then tap the runs for each ball. Wides, no-balls, byes, leg-byes and wickets have their own buttons, and so do **Retired hurt** and **Change bowler**. Totals, overs, rates and player figures are all worked out from the balls.
4. **Undo last ball** corrects a mistake on every fan's screen, and scores that over's predictions again.
5. **End innings** and **End match** finish early. An innings also ends by itself when the overs, the wickets or the target are reached.
6. **Predictions** is the operator's second section. Ask about runs, wickets, fours or sixes in a coming over, and it locks and scores itself. Or ask your own question and pick the right option later.

**The demo match** is required by the brief and used by its tests. A simulator bowls a ball every 2 seconds, forever, at `/match/demo`. It is labelled as simulated and is not listed on the home page; `GET /api/matches` returns it with `"manual": false`. This is where the 0-5 / 6-10 / 11+ prediction runs before every over.

## API

All bodies are JSON. Send `Authorization: Bearer <token>` where a login is needed. Errors look like this:

```json
{ "error": { "code": "OVER_LOCKED", "message": "That over has already started." } }
```

`over` counts from 0, like the 12 in "12.3", and matches the `over` field on each ball. The interface shows it as "Over 13".

### Try it

```bash
URL=https://krikbuzz-live-ywd3.onrender.com
curl $URL/api/health
curl $URL/api/matches/demo
curl -X POST $URL/api/matches/demo/ask -H 'content-type: application/json' -d '{"question":"Who is the top scorer?"}'
```

### Required by the brief

| Endpoint | Login | Notes |
| --- | --- | --- |
| `GET /api/health` | | `{ "status": "ok" }`, or 503 if the database is down |
| `POST /api/auth/signup` | | `{email, password, name}` → `{ token, user }` |
| `POST /api/auth/login` | | `{email, password}` → `{ token, user }` |
| `GET /api/matches` | | `{ matches }`, the demo first |
| `GET /api/matches/:id/balls?since=<seq>` | | `{ balls }`, every stored ball after `seq` |
| `WS /ws?matchId=<id>&since=<seq>` | | Missed balls first, then live ones. See below |
| `POST /api/matches/:id/predictions` | Fan | `{innings, over, bucket}` with `0-5`, `6-10` or `11+`. 409 if that over has started, is not the next one, or you have already predicted it |
| `GET /api/matches/:id/leaderboard` | | `{ leaderboard }`. Add `?scope=game` for the current game only |
| `POST /api/matches/:id/chat` | Fan | `{text}`. 422 if blocked, 429 over the limit |
| `POST /api/matches/:id/ask` | | `{question}` → `{ answer, source, facts }`. `source` is `ai`, `data` or `refused` |
| `POST /api/matches/:id/simulate` | Admin | `{action: "start" \| "stop" \| "ball", event?}`. 401 without a login, 403 for a fan |

### Also available

| Endpoint | Login | Notes |
| --- | --- | --- |
| `GET /api/auth/me`, `POST /api/auth/logout` | Fan | Logging out makes the token stop working |
| `GET /api/matches/:id` | | `{ match }` with the score, squads, `openOver` (the over that can be predicted) and `latestSeq` |
| `GET /api/matches/:id/chat` | | The last 60 messages |
| `GET /api/matches/:id/summaries` | | Innings summaries |
| `GET /api/matches/:id/predictions/me` | Fan | Your predictions and points |
| `GET /api/matches/:id/questions` | | The operator's questions, with your own answers if you are logged in |
| `POST /api/matches/:id/questions/:question/answer` | Fan | `{option}`, its position starting at 0. One per fan |
| `POST /api/matches/:id/voice` | | A recorded question in, `{ text }` out |
| `GET /api/push/key`, `POST` and `DELETE /api/matches/:id/push` | | Wicket alerts |

<details>
<summary>Operator endpoints (admin only)</summary>

| Endpoint | Notes |
| --- | --- |
| `POST /api/matches`, `PUT /api/matches/:id` | Create a match, or edit it before the toss: `{teams: [{name, short?, players: ["..."]}, ...], venue, oversPerInnings, startsAt?}` |
| `PUT /api/matches/:id/players` | `{players: [[names], [names]]}`, until the first ball |
| `POST /api/matches/:id/start` | `{tossWinner, decision: "bat" \| "bowl"}` |
| `POST /api/matches/:id/lineup` | `{after, strikerId?, nonStrikerId?, bowlerId?, retired?, changeBowler?}`. Shows fans the players chosen for the next ball before it is bowled |
| `POST /api/matches/:id/score` | `{after, strikerId, nonStrikerId, bowlerId, runs, extra?, wicket?: {kind, playerOutId?, fielderId?}, retired?, changeBowler?}`. `after` is the last `seq` seen, so a double tap scores once |
| `POST /api/matches/:id/undo` | `{seq}` of the last ball |
| `POST /api/matches/:id/end-innings` | `{seq}` of the last ball. The other side bats, or the match is decided on the runs scored. Undo reopens it |
| `POST /api/matches/:id/end`, `DELETE /api/matches/:id` | End without a result, or delete |
| `POST /api/matches/:id/questions` | `{subject: "runs" \| "wickets" \| "fours" \| "sixes", innings, over, options: ["0", "1", "2+"], points?}` or `{subject: "custom", text, options, points?}` |
| `POST /api/matches/:id/questions/:question/close`, `.../settle` | Your own questions: stop taking answers, or give the right one with `{option}` |
| `DELETE /api/matches/:id/questions/:question` | Remove one that has not been scored |
| `POST /api/matches/:id/ask-runs` | `{on}`: ask for the runs bucket before every over |

</details>

### Messages on the socket

Every message is JSON with a `type`. A client that wants only the score can ignore everything except `ball`.

| `type` | When |
| --- | --- |
| `ball` | A delivery, with an increasing integer `seq` |
| `ready` | The replay is finished and you are live |
| `commentary` | The line for an earlier ball, by `seq` |
| `over_scored`, `question` | Predictions were scored, or a question changed |
| `chat`, `viewers`, `summary` | A message, the number watching, an innings summary |
| `undo`, `lineup` | The operator took back a ball, or chose the next players |
| `match_updated`, `match_deleted`, `status` | The match itself changed |

## Tests

```bash
npm test                 # everything
npm run test:unit        # rules, hub ordering, AI checks, moderation, client logic
npm run test:contract    # the contract over real HTTP and WebSocket, and two instances with a crash
npm run test:load        # 50 fans on a running server, a fifth of them reconnecting
```

There are 474 tests. They include 300 random matches whose batting, bowling and extras must add up to the same total, and two servers where the one bowling is killed in the middle of a match.

Point them at a deployment:

```bash
TARGET_URL=https://your-app npm run test:contract -- contract.test.js
npm run test:load -- --url https://your-app --clients 50 --seconds 40
```

A local load test, with the server and all 50 clients on one machine:

```
balls seen:          10 (seq 380 to 389)
deliveries:          480
latency from bowled: p50 9 ms, p95 11 ms, max 11 ms
first to last fan:   2 ms at worst
reconnects:          10 clients, 2 to 2 balls replayed each
missing balls:       0
out of order:        0
PASS
```

## Deploy

One Node process serves the API, the sockets and the built client.

- **Render:** `render.yaml` is a Blueprint. Create a MongoDB Atlas database, then supply `MONGODB_URI`, the admin account and the AI keys. A push to `main` deploys.
- **Two instances:** `docker compose up --build` starts two app servers with MongoDB and Redis, on ports 4001 and 4002. It needs `JWT_SECRET` set.
- **Serverless platforms are not suitable:** the simulator and the sockets need a process that stays up.

Render's free plan sleeps after 15 minutes without traffic, and the next visitor waits about a minute. The match continues from its last stored ball. To keep the site awake, have a monitor open `/api/health` every 5 minutes, or use a paid plan.

## Project layout

```
shared/cricket.js        the rules and the scorecard, used by both server and browser
server/src/
  engine/                one ball: simulated, or checked from an operator's input
  services/              simulator, operator, predictions, questions, push, rate limits
  realtime/              the hub, /ws, Socket.IO, and the Redis bus
  ai/                    commentary, ask, summary, moderation, voice, and the fact check
  routes/, middleware/   the HTTP API and login
client/src/
  pages/, components/    the screens
  lib/                   live connection, saved scorecard, voice, notifications
client/sw/sw.js          the service worker: offline use and notifications
server/test/, client/test/, scripts/load-test.js
docs/ARCHITECTURE.md
```

## Known limits

- **Free AI tiers are small.** Once a day's allowance is gone, the built-in versions take over until it resets.
- **Old balls are removed on the live site.** `HISTORY_BALLS` keeps the newest 20,000 of each match, about 11 hours of the demo, to fit a free database. Leave it unset to keep everything.
- **Redis has been tested with a stand-in, not a real server.** The live site runs as one instance.
- **No email verification, password reset or two-factor login.** They need an email service.
