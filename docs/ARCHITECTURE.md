# How Krikbuzz Live works

```
  phone / browser                      server instance (one or more)
 +----------------+   Socket.IO   +--------------------------------------+
 | React client   |<------------->|  Hub: recent balls in memory,        |
 | folds balls    |               |  replay then live, one per match     |
 | into scorecard |      REST     |                                      |
 | saved offline  |<------------->|  API: auth, predictions, chat, ask   |      +---------+
 +----------------+               |                                      |<---->| MongoDB |
  any WebSocket client            |  Simulator: bowls if it holds the    |      +---------+
 <------- /ws ------------------->|  match's lease                       |      +---------+
                                  |  After each ball: predictions,       |<---->| Redis   |
                                  |  commentary, push, summary           |      | pub/sub |
                                  +------------------+-------------------+      +---------+
                                                     v
                                          LLM (Groq, Gemini, OpenRouter)
```

## The life of a ball

1. **Lock.** If this is the first ball of an over, the match's `open` field moves on to the following over. From this moment nobody can predict the over about to be bowled.
2. **Store.** The ball is written to MongoDB with the next `seq`. `(matchId, seq)` is unique, so two simulators can never both write it.
3. **Publish.** The hub sends it to every fan on this instance, and Redis carries it to the others.
4. **Everything else.** Scoring predictions, commentary, push notifications and the innings summary start now. Nothing waits for them.

Storing before publishing means that any ball a fan has seen can be replayed to another fan.

`seq` never restarts. When the demo match ends, the next game continues the count, so `since` works across games.

## One scorecard, computed in one place

`shared/cricket.js` is a pure function from a list of balls to a scorecard. The simulator uses it to decide the match state, the API to answer score requests, the AI layer to build its facts, and the browser to draw the board. There is no second implementation to disagree with it. Tests play 300 random matches and check that batting, bowling, extras and over totals all add up to the same score.

## Matches scored by an operator

An operator's ball takes the same path as a simulated one: `scoreBall.js` checks it against the laws, then it is locked, stored and published in the same order. Nothing downstream knows the difference. A short lock on the match, held in MongoDB, lets one change through at a time across instances.

Undo deletes the last stored ball and raises the match's `rev`. Connected fans get an `undo` event and fold their balls again without it. A fan who was away sees a different `rev` on reconnecting and reloads the scorecard, so nobody keeps a ball that was taken back.

## How does a reconnecting fan get the balls they missed?

The client remembers the `seq` of its last ball and sends it as `since` when it reconnects. The hub then:

1. reads older balls from MongoDB in batches, until its in-memory list of the last 600 balls can take over;
2. sends the rest from memory and adds the fan to the live list **in one synchronous step**.

Node runs that step without interruption, so no new ball can arrive between "sent the last missed ball" and "listening for live ones". A fan cannot miss a ball, get one twice, or see a live ball before a missed one.

A short dropout is served from memory alone. A thousand fans coming back together cause no database reads; there is a test for exactly that.

The same care applies between servers. If an instance receives ball 13 but last saw ball 10, it fetches 11 and 12 before passing 13 on. If the bus goes quiet for 4 seconds, it checks the database.

### Why two socket endpoints?

The contract asks for plain WebSocket messages at `/ws`. Socket.IO adds its own protocol, so a standard WebSocket client cannot read it. The web app uses Socket.IO for reconnection and named events; `/ws` serves everyone else. Both are thin adapters on the same hub and get the same guarantees.

## How do you stop the AI from inventing stats?

The model is never the source of a number.

- **It only sees facts we computed.** The scorecard is turned into numbered sentences ("F12: Rohan Talpade made 45 runs off 30 balls..."). The players and teams are fictional, so the model has no memorised careers to mix in.
- **It must cite them.** An answer without fact ids is discarded.
- **Its words are checked.** Every number (digits or words), player and team in the answer must appear in the cited facts. If one does not, the fan gets the facts themselves, word for word.
- **It may refuse.** Questions about other matches, careers, the weather or the future get a plain "I can't answer that from this match's data".

Commentary goes through the same check, with only that ball's data as its facts. Summaries are checked sentence by sentence.

What the check does not catch: a sentence that uses cited names and numbers but swaps them round. Answers cite few facts, which makes this unlikely, not impossible.

Free AI tiers are small, so the models are shared out: a waiting fan gets the fastest provider first, and commentary and summaries use another one. A model that reports its limit is skipped until it recovers.

Commentary runs in a queue beside the live feed, with one request about every 10 seconds, and only while someone is watching. Balls that arrive while a request is in flight share the next one, so a slow or rate-limited model gives later commentary, not a slower match. If the model fails, a built-in line is used and is not labelled as AI.

## Predictions

- **One per fan per over** is a unique index, not a check in code. Four simultaneous requests give one 201 and three 409s.
- **Locking** cannot be beaten by timing. After saving a prediction the server reads `open` again; if the over has started, the prediction is removed and the fan gets a 409. Since the simulator moves `open` before the first ball is stored, "still open" always means "in time".
- **Scoring** is three bulk updates per over, one per bucket, however many fans took part. They only touch pending predictions, so running them twice cannot award points twice.
- An over that is never bowled (all out, target reached) is void.

Questions an operator adds follow the same rules. The database allows one answer per fan, and an answer is checked again after it is saved, in case the question locked in between. Over questions are scored from the stored balls, never from anything typed. An undo puts them back to waiting.

## Security

- Passwords are hashed with argon2id on a worker thread, one at a time, so a burst of logins does not stall the feed even on a small CPU. Older scrypt hashes still work and are replaced at the next login.
- Tokens carry only a user id. The role is read from the database on every request, so removing an admin takes effect at once.
- In the browser the token is kept in an HttpOnly, Secure, SameSite=Strict cookie, so a script on the page cannot read it, and it is never put in a response the page can see. Changes made with the cookie also need a header that another site cannot send. API clients use a Bearer token instead.
- Logging out ends the session on the server. Sessions last 7 days for fans and 1 day for admins, and changing `ADMIN_PASSWORD` ends every admin session.
- Failed logins are limited in three ways: 10 in 15 minutes for one account from one address, 100 in 15 minutes from one address, and 100 an hour for one account from anywhere.
- Sign-up on the site needs 8 characters and refuses common passwords. The API itself accepts 6, the limit it was published with.
- Not included: email verification, password reset and two-factor login, which need an email service.
- Login answers and timing are the same for unknown emails and wrong passwords.
- Push subscriptions are accepted only for real browser push services, so our server cannot be aimed at private addresses.

## More than one instance

Every instance serves fans. For each match, one of them bowls: the one holding a lease in MongoDB, renewed while it is alive. If it dies, the lease runs out after 6 seconds, another instance rebuilds the match from its stored balls, finishes any unscored predictions and missing commentary, and carries on from the next `seq`. On a normal restart the lease is handed back at once.

If Redis goes down, fans on the bowling instance notice nothing. Fans on the others get their balls from the database every few seconds until it returns.

## What breaks first at 100,000 fans?

1. **A single process's sockets.** One ball is 100,000 writes. Encoding happens once per ball, but a Node process is comfortable with perhaps 10,000 to 20,000 connections (an estimate, not measured here). *Add instances: the hub already works across them. About ten.*
2. **Everyone reconnecting at once** after a network blip or deploy. Replay comes from memory and clients spread their retries over a few seconds, but TLS handshakes still hurt. *Drain instances gradually during deploys.*
3. **Presence and chat.** Balls are 0.4 messages a second. A busy chat is far more, and each message goes to everyone. *Split chat into rooms, or sample it, before the feed suffers.*
4. **The leaderboard query.** It adds up predictions after every over. That is fine for thousands of fans, not for millions of rows. *Keep running totals per fan, or a Redis sorted set.*
5. **Push notifications.** The bowling instance sends them itself. *Move them to a queue and workers.*

The database is not on this list for the live feed: it takes two or three small writes per ball, whatever the audience.
