# Krikbuzz Live

A live cricket match centre: ball-by-ball scores pushed to every fan, AI commentary, over predictions with a leaderboard, fan chat, and "Ask the match". The demo match never stops.

**Stack:** React, Node (Express), MongoDB, Socket.IO and plain WebSocket, optional Redis. JavaScript throughout.

## Run it

You need Node 20 or newer. Nothing else is required: without a `MONGODB_URI`, an embedded MongoDB is downloaded once (about 600 MB on Windows) and keeps its data in `server/.data`.

```bash
npm install
npm run build
npm start          # http://localhost:4000
```

For development, `npm run dev` serves the client with hot reload on http://localhost:5173.

Optional settings go in `.env` (copy `.env.example`):

| Setting | What it does |
| --- | --- |
| `GROQ_API_KEY`, `GEMINI_API_KEY`, `OPENROUTER_API_KEY` | Turns on the LLM. Set both Groq and Gemini if you can: fans' questions and moderation use Groq, commentary uses Gemini. |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Creates the admin account at startup. Changing the password here changes it at the next start and logs that account out everywhere. |
| `MONGODB_URI`, `JWT_SECRET` | Required in production. |
| `REDIS_URL` | Required only for more than one instance. |

Without an LLM key everything still works: commentary uses built-in lines, "Ask the match" answers common questions from the scorecard, and chat uses the local abuse filter. The interface labels a line "AI" only when a model wrote it. The same fallbacks take over when a free tier's daily limit runs out.

## What is built

| | Requirement | Where |
| --- | --- | --- |
| M1 | Sign-up, login, `fan` and `admin` roles checked on the server | `server/src/routes/auth.js`, `middleware/auth.js` |
| M2 | Sequenced balls, scorecard correct to the ball | `shared/cricket.js`, `server/src/services/simulator.js` |
| M3 | Fan-out within a second, replay on reconnect | `server/src/realtime/hub.js` |
| M4 | Predictions: locking, one per over, 10/3 points, live leaderboard | `server/src/services/predictions.js` |
| M5 | Chat, 5 messages per 10 s, AI moderation with 422 | `server/src/routes/matches.js`, `ai/moderation.js` |
| M6 | Commentary per ball, grounded Q&A | `server/src/ai/` |
| M7 | Mobile-first UI, loading/empty/error states, keyboard and screen reader support | `client/src/` |
| G1 | Two or more instances over Redis pub/sub | `realtime/bus.js`, `docker-compose.yml` |
| G2 | Innings summary with 3 highlights | `server/src/ai/summary.js` |
| Bonus | Wicket push notifications, offline scorecard (PWA), voice questions | `services/push.js`, `client/sw/sw.js`, `components/Ask.jsx`, `ai/transcribe.js` |

How it works, and the reasoning behind it, is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Scoring a match

Fans see only matches an operator creates, and only what the operator enters. Log in with the admin account, then:

1. **Create match**: two teams, 2 to 11 players each, venue and overs. Add a start date and time to announce an upcoming match; it goes live by itself at that time, or earlier if you start it. If it has no time, it stays under Upcoming until you start it. With **Upcoming match** ticked, the lineups can wait: add them on the Scoring page any time before the first ball.
2. **Toss**, then **Start match**. If the match went live by itself, enter the toss before scoring.
3. Choose the two batters and the bowler, and tap the runs for each ball. Wides, no-balls, byes, leg-byes and wickets have their own buttons. **Retired hurt** brings in another batter; the injured one is not out and can come back later. **Change bowler** lets someone else finish an over. Totals, overs, rates and player figures are worked out from the balls.
4. **Undo last ball** corrects a mistake on every fan's screen, and scores that over's predictions again.
5. An operator sees two sections, **Scoring** and **Predictions**; the live feed and scorecard are for fans. In Predictions, **Add prediction** asks fans a question, with the history and leaderboard below. Runs, wickets, fours or sixes in a coming over lock when that over starts and are scored from the balls. You type 2 to 10 answers yourself; if none of them matches the result, nobody scores. Your own question stays open until you stop it, and you tap the right answer.

The brief also asks for a match with id `demo` that a simulator keeps live for the tests. It runs in the background at `/match/demo`, is labelled as simulated, and is not listed on the site. `GET /api/matches` returns it with `"manual": false`.

## API

All bodies are JSON. Errors look like `{ "error": { "code": "OVER_LOCKED", "message": "..." } }`.

| Endpoint | Notes |
| --- | --- |
| `GET /api/health` | `{ "status": "ok" }` |
| `POST /api/auth/signup` `{email, password, name}` | `{ token, user }` |
| `POST /api/auth/login` `{email, password}` | `{ token, user }` |
| `POST /api/auth/logout` | Ends the session: the token stops working |
| `GET /api/matches`, `GET /api/matches/:id` | Score, `openOver` (the over that can be predicted), `latestSeq` |
| `GET /api/matches/:id/balls?since=<seq>` | `{ balls }`, every ball after `seq` |
| `POST /api/matches/:id/predictions` `{innings, over, bucket}` | Login. 409 if the over has started, is not the next one, or is already predicted |
| `GET /api/matches/:id/leaderboard` | `?scope=game` for the current match only |
| `POST /api/matches/:id/chat` `{text}` | Login. 422 if blocked, 429 over the limit |
| `POST /api/matches/:id/ask` `{question}` | `{ answer, source, facts }` |
| `POST /api/matches/:id/simulate` | Admin. `{action: "start" \| "stop" \| "speed" \| "ball", event?, intervalMs?}` |
| `POST /api/matches`, `PUT /api/matches/:id` | Admin. Create a match, or edit it before the toss: `{teams: [{name, short?, players: ["..."]}, ...], venue, oversPerInnings}` |
| `POST /api/matches/:id/start` | Admin. `{tossWinner, decision: "bat" \| "bowl"}` |
| `POST /api/matches/:id/lineup` | Admin. `{after, strikerId?, nonStrikerId?, bowlerId?, retired?, changeBowler?}`. Shows fans the players chosen for the next ball before it is bowled |
| `POST /api/matches/:id/score` | Admin. `{after, strikerId, nonStrikerId, bowlerId, runs, extra?, wicket?: {kind, playerOutId?, fielderId?}, retired?: [playerId], changeBowler?}`. `after` is the last seq seen, so a double tap scores once |
| `POST /api/matches/:id/undo` | Admin. `{seq}` of the last ball. Fans get `{type: "undo", seq, rev}`, and the corrected ball reuses that seq |
| `PUT /api/matches/:id/players` | Admin. `{players: [[names], [names]]}` for both teams, until the first ball |
| `POST /api/matches/:id/end-innings` | Admin. `{seq}` of the last ball. The other side bats, or the match is decided on the runs scored. Undo reopens it |
| `POST /api/matches/:id/end`, `DELETE /api/matches/:id` | Admin. Abandon without a result, or delete |
| `GET /api/matches/:id/questions` | The operator's prediction questions, with your own answers when logged in |
| `POST /api/matches/:id/questions/:question/answer` | Fan. `{option}`, the position of the answer, starting at 0. One per fan |
| `POST /api/matches/:id/questions` | Admin. `{subject: "runs" \| "wickets" \| "fours" \| "sixes", innings, over, options: ["0", "1", "2+"], points?}` or `{subject: "custom", text, options, points?}` |
| `POST /api/matches/:id/questions/:question/close`, `.../settle` | Admin. For custom questions: stop taking answers, or give the right one with `{option}` |
| `DELETE /api/matches/:id/questions/:question` | Admin. Remove one that has not been scored |
| `POST /api/matches/:id/ask-runs` | Admin. `{on}`: ask for the runs bucket before every over |
| `WS /ws?matchId=<id>&since=<seq>` | Missed balls first, then live. Balls are `{"type":"ball","seq":...}` |

`over` counts from 0 everywhere in the API, like the 12 in "12.3", and matches the `over` field on each ball. The interface shows it as "Over 13".

## Tests

```bash
npm test                 # everything
npm run test:unit        # rules, hub ordering, AI guardrails, moderation, client reducer
npm run test:contract    # the contract over real HTTP and WebSocket, and two instances with a crash
npm run test:load        # 50 fans on a running server, a fifth of them reconnecting
```

Point them at a deployment with:

```bash
TARGET_URL=https://your-app npm run test:contract -- contract.test.js
npm run test:load -- --url https://your-app --clients 50 --seconds 40
```

A local run of the load test (server and clients on one machine):

```
deliveries:          770
latency from bowled: p50 12 ms, p95 18 ms, max 20 ms
reconnects:          10 clients, 3 to 3 balls replayed each
missing balls:       0
out of order:        0
```

## Deploy

One Node process serves the API, the sockets and the built client.

- **Render:** `render.yaml` is a Blueprint. Create a MongoDB Atlas database, then supply `MONGODB_URI`, the admin account and an LLM key. It uses the free plan, which sleeps after 15 minutes without incoming traffic: the first visitor then waits about a minute, and the match continues from its last stored ball. To keep it live, point an uptime monitor at `/api/health` every 5 minutes, or change `plan` to `starter`. Balls older than the newest 20,000 (about 11 hours) are removed to fit a free database; change `HISTORY_BALLS` to keep more.
- **Docker:** `docker compose up --build` starts two instances with MongoDB and Redis on ports 4001 and 4002.
- Serverless platforms are not suitable: the simulator and the sockets need a process that stays up.
