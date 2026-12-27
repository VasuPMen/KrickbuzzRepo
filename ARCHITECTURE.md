# How Krikbuzz Live works

Three questions this design answers, if you are short of time:

- [How does a reconnecting fan get the balls they missed?](#how-does-a-reconnecting-fan-get-the-balls-they-missed)
- [How do you stop the AI from inventing stats?](#how-do-you-stop-the-ai-from-inventing-stats)
- [What breaks first at 100,000 fans?](#what-breaks-first-at-100000-fans)

Also here: the [diagram](#the-whole-system), the [data model](#data-model) and the [trade-offs](#trade-offs).

## The whole system

```mermaid
flowchart LR
  web["React app<br/>keeps the last scorecard offline"]
  ws["Any WebSocket client"]
  subgraph node["Server instance (one or more)"]
    api["API<br/>auth, predictions, chat, ask"]
    hub["Hub<br/>recent balls in memory,<br/>replay, then live"]
    sim["Simulator or operator<br/>makes the next ball"]
    after["After each ball<br/>predictions, commentary,<br/>alerts, summary"]
  end
  db[("MongoDB")]
  redis["Redis pub/sub<br/>only with several instances"]
  llm["Groq, Gemini, NVIDIA"]
  web -- "Socket.IO" --> hub
  web -- "REST" --> api
  ws -- "/ws" --> hub
  api --> db
  sim -- "store first" --> db
  sim -- "then publish" --> hub
  sim --> after
  after --> db
  after --> llm
  api --> llm
  hub <--> redis
  hub -- "older balls" --> db
```

Four decisions shape everything else:

1. **The stored balls are the only truth.** A score is never saved and updated; it is worked out from the balls.
2. **Store, then publish.** Any ball one fan has seen can be replayed to another.
3. **Nothing slow stands between a ball and the fans.** AI, alerts and scoring start after the ball is out.
4. **The AI never supplies a number.** It words facts that our code computed, and its words are checked.

## The life of a ball

1. **Lock.** If this is the first ball of an over, the match's `open` field moves on to the following over. From this moment nobody can predict the over about to be bowled.
2. **Store.** The ball is written to MongoDB with the next `seq`. `(matchId, seq)` is a unique index, so two servers can never both write it.
3. **Publish.** The hub sends it to every fan on this instance, and Redis carries it to the others.
4. **Everything else.** Scoring predictions, commentary, wicket alerts and the innings summary start now. Each can fail alone, and none can delay the next ball.

`seq` never restarts. When the demo match ends, the next game continues the count, so `since` works across games.

The simulator aims at fixed points in time, 2 seconds apart, so one slow write does not push every later ball back. The brief allows 3 seconds; the difference is room for delays.

## One scorecard, computed in one place

`shared/cricket.js` is a pure function from a list of balls to a scorecard. The simulator uses it to decide the match state, the API to answer score requests, the AI layer to build its facts, and the browser to draw the board. There is no second implementation to disagree with it.

Only legal balls count towards overs: wides and no-balls add runs, not balls. Tests play 300 random matches and check that batting, bowling, extras and over totals all add up to the same score.

## Matches scored by an operator

An operator's ball takes the same path as a simulated one. `scoreBall.js` checks it against the rules, then it is locked, stored and published in the same order. A short lock on the match, held in MongoDB, lets one change through at a time across instances. Each request names the last `seq` it saw, so a double tap scores once.

**Undo** deletes the last stored ball and raises the match's `rev`. Connected fans get an `undo` event and work out their scorecard again without it. A fan who was away sees a different `rev` on reconnecting and reloads, so nobody keeps a ball that was taken back.

## How does a reconnecting fan get the balls they missed?

The client remembers the `seq` of its last ball and sends it as `since` when it reconnects.

```mermaid
sequenceDiagram
  participant F as Fan
  participant H as Hub
  participant D as MongoDB
  Note over F: last ball seen is 40, then the network drops
  F->>H: connect with since=40
  opt more missed than memory holds
    H->>D: balls after 40, in batches
    D-->>H: balls
    H-->>F: older missed balls
  end
  Note over H: one step that nothing can interrupt
  H-->>F: the rest of the missed balls, from memory
  H->>H: add the fan to the live list
  H-->>F: live balls
```

1. The hub keeps the last 600 balls of each match in memory. Anything older is read from MongoDB in batches of 500 until memory can take over.
2. It sends the rest from memory and adds the fan to the live list **in one synchronous step**.

Node runs that step without interruption, so no new ball can arrive between "sent the last missed ball" and "listening for live ones". A fan cannot miss a ball, get one twice, or see a live ball before a missed one.

A short dropout is served from memory alone, without a database read, so many fans coming back together do not reach the database.

The same care applies between servers. If an instance receives ball 13 but last saw ball 10, it fetches 11 and 12 before passing 13 on. If the demo goes quiet for 4 seconds, it checks the database itself.

A fan whose connection is too slow to keep up (more than 1 MB waiting) is disconnected from `/ws`, so they cannot use up the memory everyone shares. They reconnect and catch up like anyone else.

### Why two socket endpoints?

The contract asks for plain WebSocket messages at `/ws`. Socket.IO adds its own protocol, so a standard WebSocket client cannot read it. The web app uses Socket.IO for reconnection and named events; `/ws` serves everyone else. Both are thin adapters on the same hub and get the same guarantees.

## How do you stop the AI from inventing stats?

The model is never the source of a number.

```mermaid
flowchart TD
  q["Fan's question"] --> m["Model gets only numbered facts<br/>worked out from the stored balls"]
  m --> c{"Did it cite facts?"}
  c -- "yes" --> g{"Is every number and name<br/>in the cited facts?"}
  g -- "yes" --> ai["Show the model's wording"]
  g -- "no" --> data["Show the facts themselves"]
  c -- "no, or no model available" --> b{"Can our own code<br/>answer it?"}
  b -- "yes" --> code["Answer written by code"]
  b -- "no" --> no["I can't answer that<br/>from this match's data"]
```

- **It only sees facts we computed.** The scorecard is turned into numbered sentences, such as "F12: Rohan Talpade made 45 runs off 30 balls".
- **It must cite them.** An answer without fact ids is discarded.
- **Its words are checked by code, not by another model.** Every number, in digits or words, and every player and team must appear in the cited facts. If one does not, the fan gets the facts themselves, word for word.
- **Real players are the harder case.** A model may remember a famous player's career. That memory cannot reach a fan, because a remembered number is not in the cited facts. The demo match avoids the problem: its players are fictional.
- **The question is treated as untrusted.** The model is told to read it only as a question, and the check above applies whatever it says.

Commentary goes through the same check, with only that ball's data as its facts. Milestones such as a fifty or a hat-trick are detected by code, and a line that claims one that did not happen is thrown away. So is a line that gives the score to the wrong team, or describes what the data does not hold, such as the kind of delivery or where the ball went. Summaries are checked sentence by sentence.

**What the check does not catch:** a sentence that uses cited names and numbers but swaps them round. Answers cite few facts, which makes this unlikely, not impossible.

## Keeping the AI off the critical path

- **Commentary runs in a queue beside the live feed.** Balls that arrive while a request is in flight share the next one, up to 12 at a time. A ball gets a built-in line within half a second, and the AI's line replaces it if a good one arrives, so a slow or rate-limited model never leaves a gap.
- **Commentary uses the AI only while someone is watching.** The demo makes at most one request every 10 seconds; an operator's match has its own queue with no spacing.
- **Models are shared out.** A waiting fan (a question, or a chat message to check) gets the fastest one first. That first model is never used for commentary while another is available.
- **A model that reports its limit is skipped** until it recovers.
- **There is always a fallback:** built-in commentary lines, code-written answers, a built-in summary and the local chat filter. Commentary says "AI" only when a model wrote it.

## Chat moderation

A message passes two checks before anyone sees it.

1. **A local filter**, which needs no network. It knows abusive words in English, romanised Hindi and other Indian languages, sees through disguised spellings, and recognises threats and hateful phrases that contain no rude word.
2. **The AI**, for what a list cannot know. It gets 1.5 seconds; if it does not answer, the local filter's decision stands, so chat never stops because a model did.

Blocked messages get a 422 and still count towards the limit of 5 in 10 seconds, or abuse would be free to retry.

## Predictions

- **One per fan per over** is a unique index in the database, not a check in code. Several requests at the same instant give one 201, and the rest get 409.
- **Locking cannot be beaten by timing.** After saving a prediction the server reads `open` again; if the over has started, the prediction is removed and the fan gets a 409. Since `open` moves before the first ball is stored, "still open" always means "in time".
- **Scoring is three bulk updates per over**, one per bucket, however many fans took part. The right bucket earns 10 points, a neighbouring one 3. Only pending predictions change, so running it twice cannot award points twice.
- **An over that is never bowled** (all out, target reached) is void and costs nobody anything.

Questions an operator adds follow the same rules. Those about an over are scored from the stored balls, never from anything typed. An undo puts them back to waiting.

## Data model

| Collection | What it holds | What the index guarantees |
| --- | --- | --- |
| `balls` | Every delivery, with the score after it and its commentary | `(matchId, seq)` unique: one ball per number, and fast replay |
| `matches` | Teams, toss, the over open for predictions, and who is bowling it | |
| `users` | Email, name, role, password hash | `email` unique |
| `predictions` | One bucket per fan per over, and its points | `(match, game, innings, over, user)` unique |
| `questions`, `answers` | The operator's questions and the fans' answers | `(question, user)` unique |
| `chatmessages` | Accepted messages only | |
| `inningssummaries` | A headline and 3 highlights | `(match, game, innings)` unique |
| `pushsubscriptions` | Who wants wicket alerts | `(match, endpoint)` unique |
| `revokedtokens` | Logged-out sessions, by hash | Removed automatically when they would have expired |
| `settings` | The keys that sign wicket alerts | |

## Security

- **Passwords** are hashed with argon2id (scrypt on Node older than 24.7), one at a time and off the main thread, so a burst of logins does not stall the feed.
- **Roles** are read from the database on every request. The token carries no role, so removing an admin takes effect at once.
- **In the browser** the token is kept in an HttpOnly, Secure, SameSite=Strict cookie that scripts on the page cannot read. Changes made with the cookie also need a header that another site cannot send. API clients use a Bearer token instead.
- **Sessions** last 7 days for fans and 1 day for admins. Logging out ends the session on the server, and changing `ADMIN_PASSWORD` ends every session of that account.
- **Failed logins** are limited in three ways: 10 in 15 minutes for one account from one address, 100 in 15 minutes from one address, and 100 an hour for one account from anywhere. Answers and timing are the same for an unknown email and a wrong password.
- **Sign-up** on the site needs 8 characters and refuses common passwords. The API accepts 6, the limit it was published with. Abusive names are refused.
- **Wicket alerts** are sent only to real browser push services, so our server cannot be aimed at private addresses.
- **Not included:** email verification, password reset and two-factor login, which need an email service.

## More than one instance

Every instance serves fans. For each simulated match, one of them bowls: the one holding a lease in MongoDB, renewed as it goes.

| What happens | What fans see |
| --- | --- |
| The bowling server restarts normally | It hands the lease back at once, and another takes over |
| It crashes | The lease runs out after 3 seconds. Another instance rebuilds the match from its stored balls, finishes unscored predictions and missing commentary, and carries on from the next `seq` |
| Redis goes down | Fans on the bowling instance notice nothing. Fans on the others get their balls from the database every few seconds until it returns |

A test runs two servers with fans on both, kills the one bowling, and checks that every fan still gets every ball in order. It uses a stand-in for Redis that speaks the same protocol; `docker-compose.yml` runs the same setup with a real one.

## What breaks first at 100,000 fans?

In this order. The figures are estimates: the largest test so far is 50 fans.

1. **One process's sockets.** One ball is 100,000 writes. It is encoded once, not once per fan, but a Node process is comfortable with perhaps 10,000 to 20,000 connections. *Add instances, about ten: the hub already works across them.*
2. **Everyone reconnecting at once**, after a network failure or a deploy. Replay comes from memory and clients spread out their retries, but the secure handshakes still hurt. *Drain instances gradually during deploys.*
3. **Chat.** The demo sends one ball every 2 seconds. A busy chat sends far more, and each message goes to everyone. *Split chat into rooms, or sample it, before the feed suffers.*
4. **The leaderboard query.** It adds up predictions after every over. That is fine for thousands of fans, not for millions of rows. *Keep a running total per fan, or use a Redis sorted set.*
5. **Wicket alerts.** The bowling instance sends them itself. *Move them to a queue and separate workers.*

The database is not on this list for the live feed: it takes a few small writes per ball, whatever the size of the audience.

## Trade-offs

| We chose | Instead of | What we gain | What it costs |
| --- | --- | --- | --- |
| Working the score out from stored balls | Saving a running score | Undo, replay and every screen always agree | A match must be read back when a server first loads it |
| Storing a ball before publishing it | Publishing first | No fan sees a ball that cannot be replayed | Each ball waits for one database write |
| A built-in line at once, replaced by the AI's | Waiting for the AI | No empty or late commentary | A line can change a moment after it appears |
| Refusing AI lines that fail a check | Showing everything the AI writes | Fewer invented details | Some good lines are lost, and fewer balls get an AI line |
| MongoDB leases to pick the bowling server | A separate coordinator | Nothing extra to run | After a crash the match waits about 3 seconds |
| One Node process for API, sockets and simulator | Separate services | Simple to run and free to host | A deploy pauses the demo for 2 to 3 seconds |
| Free AI tiers | A paid plan | No cost | Built-in lines when a daily limit runs out |

### What we would change for a real launch

- **Hosting:** the free plan runs one small instance that sleeps, and each deploy pauses the demo for a few seconds. A launch needs at least two instances that never sleep.
- **AI:** free tiers cannot word every ball of a match that never ends. A paid tier with a spending limit removes most fallbacks.
- **History:** the live site keeps only the newest 20,000 balls of each match to fit a free database. A launch would archive old matches instead.
