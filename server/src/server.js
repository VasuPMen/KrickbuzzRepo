import { createServer } from 'node:http';
import { createAfterBall } from './afterBall.js';
import { CommentaryQueue, sidesOf } from './ai/commentary.js';
import { DEMO_MATCH, teamsOf } from './engine/teams.js';
import { Llm } from './ai/llm.js';
import { Transcriber } from './ai/transcribe.js';
import { createApp } from './app.js';
import { config } from './config.js';
import { closeDb, connectDb } from './db.js';
import { Ball, Match } from './models.js';
import { Bus } from './realtime/bus.js';
import { Hub } from './realtime/hub.js';
import { createSocketIo } from './realtime/socketIo.js';
import { createWsTransport } from './realtime/wsServer.js';
import { tidySavedNames } from './services/playerNames.js';
import { ballStore } from './services/ballStore.js';
import { Operator } from './services/operator.js';
import { settleLeftovers } from './services/predictions.js';
import { settleQuestions } from './services/questions.js';
import { initPush } from './services/push.js';
import { RateLimiter } from './services/rateLimiter.js';
import { Simulator } from './services/simulator.js';

/** Remembers when a match was last looked at over REST, so AI quota is not spent on an empty room. */
function createActivity() {
  const seen = new Map();
  return {
    touch: (matchId) => seen.set(matchId, Date.now()),
    recent: (matchId) => Date.now() - (seen.get(matchId) || 0) < 60_000,
  };
}

const START_CHECK_MS = 2000; // how late a match may go live

export async function startServer({ port = config.port, llm = new Llm(), transcriber = new Transcriber() } = {}) {
  await connectDb();
  await initPush();

  const bus = new Bus();
  await bus.connect(config.redisUrl);
  const hub = new Hub({ bus, store: ballStore });
  const limiter = new RateLimiter({ redis: bus.pub });
  const activity = createActivity();

  const useLlm = (matchId) => !config.ai.saveQuotaWhenIdle || hub.viewers(matchId) > 0 || activity.recent(matchId);
  const commentaryOptions = {
    llm,
    useLlm,
    async save(ball, { text, source }) {
      // ts as well as seq: an operator may have replaced this ball in the meantime.
      const { matchedCount } = await Ball.updateOne({ matchId: ball.matchId, seq: ball.seq, ts: ball.ts }, { $set: { commentary: { text, source } } });
      if (!matchedCount) return;
      bus.publish({ type: 'commentary', matchId: ball.matchId, seq: ball.seq, text, source });
    },
  };
  // The simulated demo never stops, so its requests are spaced out. A match scored by an operator
  // has its own queue, with no spacing, and never waits behind the demo.
  const demoLines = new CommentaryQueue({ ...commentaryOptions, intervalMs: config.ai.commentaryIntervalMs });
  const liveLines = new CommentaryQueue({ ...commentaryOptions, intervalMs: 0, live: true });
  const queueFor = (matchId) => (matchId === DEMO_MATCH._id ? demoLines : liveLines);
  const commentary = {
    push: (ball) => queueFor(ball.matchId).push(ball),
    drop: (matchId, seq) => queueFor(matchId).drop(matchId, seq),
    close: () => [demoLines, liveLines].forEach((q) => q.close()),
  };

  const onBall = createAfterBall({ bus, llm, commentary, historyBalls: config.historyBalls, useLlm });
  const operator = new Operator({ bus, hub, onBall, commentary });
  const app = createApp({ hub, bus, limiter, llm, transcriber, activity, operator });
  const http = createServer(app);
  const io = createSocketIo(http, hub);
  const ws = createWsTransport(hub);
  http.on('upgrade', (req, socket, head) => {
    const { pathname } = new URL(req.url, 'http://localhost');
    if (pathname === '/ws' || pathname === '/ws/') ws.handleUpgrade(req, socket, head);
    else if (!pathname.startsWith('/socket.io')) socket.destroy();
  });

  // Before anyone connects, so a match whose time came while the server slept is already live.
  const startDue = () => operator.startDue().catch((err) => console.error('[start]', err.message));
  await startDue();
  const startTimer = setInterval(startDue, START_CHECK_MS);

  await tidySavedNames().catch((err) => console.error('[names]', err.message));

  // Load rooms before the first ball, so this instance never starts behind.
  const matches = await Match.find({}, { _id: 1 }).lean();
  await Promise.all(matches.map((m) => hub.room(m._id)));

  await new Promise((resolve, reject) => {
    http.once('error', reject);
    http.listen(port, resolve);
  });
  /** Score predictions and write commentary that a crash or restart left undone. */
  async function onTakeOver({ matchId, lastSeq = Infinity }) {
    try {
      await settleLeftovers(matchId);
      await settleQuestions(matchId);
      const silent = await Ball.find({ matchId, seq: { $lte: lastSeq }, commentary: null }).sort({ seq: -1 }).limit(100).lean();
      const teams = silent.length ? teamsOf(await Match.findById(matchId).lean()) : [];
      for (const ball of silent.reverse()) commentary.push({ ...ball, sides: sidesOf(teams, ball) });
    } catch (err) {
      console.error('[take-over]', err.message);
    }
  }
  const simulator = new Simulator({ bus, config, onBall, onTakeOver });
  await simulator.start();
  for (const m of await Match.find({ manual: true, toss: { $ne: null } }, { _id: 1 }).lean()) onTakeOver({ matchId: m._id });

  const actualPort = http.address().port;
  console.log(`[server] http://localhost:${actualPort} (AI: ${llm.available ? llm.providers.map((p) => p.model).join(', ') : 'no key set, using built-in fallbacks'})`);

  return {
    port: actualPort,
    hub,
    bus,
    simulator,
    async close() {
      // Give up the lease first, so another instance is bowling before fans reconnect.
      clearInterval(startTimer);
      await simulator.close();
      commentary.close();
      ws.close();
      hub.close();
      io.disconnectSockets(true);
      await io.close(); // also closes the HTTP server
      limiter.close();
      bus.close();
      await closeDb();
    },
  };
}
