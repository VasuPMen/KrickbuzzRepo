# Krikbuzz Live

**A live cricket match centre with AI.** Score a ball, and every fan sees it in well under a second. A fan who loses network gets every ball they missed, in order. Around the score there is AI commentary, predictions with a leaderboard, fan chat, and "Ask the match".

| | |
| --- | --- |
| **Live site** | https://krikbuzz-live-ywd3.onrender.com |
| **Always-live demo match** | https://krikbuzz-live-ywd3.onrender.com/match/demo |
| **How it works, and why** | [ARCHITECTURE.md](ARCHITECTURE.md) |
| **Stack** | React, Node (Express), MongoDB, Socket.IO and plain WebSocket, optional Redis. Groq, Gemini and NVIDIA for the AI. JavaScript throughout |

**Contents:** [Try it](#try-it-in-3-minutes) · [Test logins](#test-logins) · [Feature status](#feature-status) · [How it works](#how-it-works) · [Results](#results-on-the-live-site) · [Security](#security) · [Run it](#run-it) · [Settings](#settings) · [Using it](#using-it) · [API](#api) · [Tests](#tests) · [Deploy](#deploy) · [Project layout](#project-layout) · [AI usage log](#ai-usage-log) · [Known limits](#known-limits)

## Try it in 3 minutes

1. Open the [demo match](https://krikbuzz-live-ywd3.onrender.com/match/demo). A new ball arrives every 2 seconds, with commentary.
2. Turn your network off for a few seconds, then on again. The balls you missed appear in order, and the match carries on.
3. In **Ask**, try "Who is the top scorer?", then "Who will win the IPL next year?". The first is answered from the scorecard; the second is refused.
4. Sign up, then predict the runs in the next over. It locks when that over starts, and the leaderboard moves when it ends.
5. In **Chat**, send a normal message, then a rude one. The rude one is blocked.

No account is needed for the first three.

## Test logins

| Role | How to log in |
| --- | --- |
| **Fan** | [Sign up](https://krikbuzz-live-ywd3.onrender.com/signup) with any email and a password of at least 8 characters. There is no email to confirm, so it takes a few seconds. |
| **Admin** | [Log in](https://krikbuzz-live-ywd3.onrender.com/login) with email `judge-admin@example.com` and password `Q_10v4MLjClcDanm`. This account is for judging: it can create, score and delete matches. |

On your own computer, set `ADMIN_EMAIL` and `ADMIN_PASSWORD` in `.env`, and that admin account is created at startup.

The finished matches on the home page are samples, scored ball by ball with the app's own rules. They are not real results.

## Feature status

Everything in the brief is built and live, except that the live site runs one instance, so G1 is tested but not in use there.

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

## How it works

**One ball, from start to finish**

1. An operator taps a button, or the simulator bowls. The server works out the ball and gives it the next sequence number, `seq`.
2. The ball is saved in MongoDB.
3. It is sent to every connected fan, over Socket.IO or a plain WebSocket.
4. Then, off to the side: commentary, prediction points, wicket alerts and the innings summary. None of these can delay the next ball.

**How does a reconnecting fan get missed balls?** The client sends the last `seq` it has. The server sends every ball after that, in order, and adds the fan to the live feed in the same step, so nothing is lost or repeated.

**What stops the AI from inventing stats?** Code works out the facts from the stored balls, and the model sees only those. Every number and name it writes is then checked against them. Text that fails is replaced by a sentence written by code, and a question the data cannot answer is refused.

**What breaks first at 100,000 fans?** The connections on one server. The answer is more servers behind a load balancer, with Redis carrying each ball between them, which the code already supports.

The full answers, with diagrams, are in [ARCHITECTURE.md](ARCHITECTURE.md).

## Results on the live site

50 clients on the live link, a fifth of them dropping and reconnecting, measured from one laptop on a steady connection on 26 December 2026, over five runs:

| Check | Result |
| --- | --- |
| Balls missed | 0 |
| Balls out of order | 0 |
| First fan to last fan, at worst | 13 to 126 ms, depending on the run |

Run it yourself with the command under [Tests](#tests). On a connection that drops packets, the times are longer.

## Security

- **Passwords** are stored as argon2id hashes, never as text.
- **The website keeps its login in an HttpOnly cookie**, which page scripts cannot read, and requests from other sites are refused. API clients use a Bearer token.
- **Roles are checked on the server** against the database, on every request that needs one. Sign-up always creates a fan.
- **Logging out ends the login on the server too**, and password guessing is limited by address and by account.
- **A strict Content Security Policy** limits which scripts can run. Keys live in environment variables, never in the code.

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
| `OPENROUTER_API_KEY`, or `LLM_BASE_URL` with `LLM_API_KEY` and `LLM_MODEL` | More AI providers. The second form takes any OpenAI-compatible service; the live site uses NVIDIA there, as the backup when Groq and Gemini run out. |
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

### Examples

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
| `commentary` | The line for an earlier ball, by `seq`. An AI line may follow a built-in one and replaces it |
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

There are 480 tests. They include 300 random matches whose batting, bowling and extras must add up to the same total, and two servers where the one bowling is killed in the middle of a match.

Point them at a deployment:

```bash
TARGET_URL=https://your-app npm run test:contract -- contract.test.js
npm run test:load -- --url https://your-app --clients 50 --seconds 40
```

The load test prints a report like this one, from a run with the server and all 50 clients on one machine:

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
server/test/, client/test/ the tests
scripts/load-test.js     50 fans on a running server
ARCHITECTURE.md          the design, and the reasons for it
```

## AI usage log

### AI used to build it

The project was written with **Claude Code (Claude Opus 5.6)**, an AI coding assistant. A person decided what to build, tried each version and reported what was wrong; the assistant wrote the code, tests and documents. Every commit it helped with carries a `Co-Authored-By: Claude` line.

| When | What the AI was used for | How it was checked |
| --- | --- | --- |
| 26 Dec, 15:14 to 15:36 | First version: cricket rules, API, sockets, client, tests | Unit, contract, two-instance and 50-client tests |
| 26 Dec, 15:58 to 17:04 | Deploying, and fitting the free plans | Contract and load tests against the live link |
| 26 Dec, 17:25 to 20:09 | Matches created and scored by an operator; prediction questions; upcoming matches | Automated tests, and use in a browser |
| 26 Dec, 20:37 to 23:34 | Redesign, voice questions, a stronger chat filter | Layout checks from small phone to large PC |
| 26 Dec, 23:56 to 27 Dec, 00:57 | Login security, retired hurt, faster handover between servers | Attack tests on login; timed handovers |
| 27 Dec, 01:08 to 14:16 | NVIDIA as a backup, stricter commentary checks, documents | Real model output read line by line against the ball data |

Mistakes this caught in the AI's own commentary, such as invented shots and a score given to the wrong team, became rules in `server/src/ai/` with tests.

### AI used inside the app

| Feature | Models, in the order tried | If none answers |
| --- | --- | --- |
| Commentary, demo match | Gemini, NVIDIA Nemotron | A built-in line, already on screen |
| Commentary, operator matches | Groq, Gemini, NVIDIA Nemotron | A built-in line, already on screen |
| Ask the match | Groq, Gemini, NVIDIA Nemotron | Common questions are answered from the scorecard |
| Chat moderation | Groq, Gemini, NVIDIA Nemotron | The local filter, which always runs first |
| Innings summary | The same providers | A summary built from the scorecard |
| Voice questions | The browser, or Whisper on Groq | The question can be typed |

The AI never supplies a number: see [how invented stats are stopped](ARCHITECTURE.md#how-do-you-stop-the-ai-from-inventing-stats).

## Known limits

- **Free AI tiers are small.** Once a day's allowance is gone, the built-in versions take over until it resets.
- **Old balls are removed on the live site.** `HISTORY_BALLS` keeps the newest 20,000 of each match, about 11 hours of the demo, to fit a free database. Leave it unset to keep everything.
- **Redis has been tested with a stand-in, not a real server.** The live site runs as one instance.
- **No email verification, password reset or two-factor login.** They need an email service.
