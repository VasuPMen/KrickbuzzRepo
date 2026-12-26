import { once } from 'node:events';
import { raw, Router } from 'express';
import { currentInnings, previewLineUp, scoreOf } from '@krikbuzz/shared';
import { askMatch } from '../ai/ask.js';
import { locallyAbusive, moderate } from '../ai/moderation.js';
import { AUDIO_TYPES } from '../ai/transcribe.js';
import { FORCED_EVENTS } from '../engine/bowlBall.js';
import { DEMO_MATCH, teamsOf } from '../engine/teams.js';
import { HttpError } from '../errors.js';
import { clientIp, optionalAuth, requireAuth, requireRole } from '../middleware/auth.js';
import { Ball, ChatMessage, InningsSummary, Match } from '../models.js';
import { leaderboard, myPredictions, placePrediction } from '../services/predictions.js';
import { listQuestions, placeAnswer } from '../services/questions.js';
import { currentLineUp } from '../services/operator.js';
import { subscribe, unsubscribe } from '../services/push.js';
import { MAX_INTERVAL_MS } from '../services/simulator.js';

const publicTeam = ({ id, name, short, players }) => ({ id, name, short, players: players.map((p) => ({ id: p.id, name: p.name })) });

const publicMessage = (m) => ({
  id: String(m._id), userId: String(m.user), name: m.name, role: m.role, text: m.text, createdAt: m.createdAt,
});

export function matchRoutes({ hub, bus, limiter, llm, transcriber, activity, operator }) {
  const router = Router();

  function present(match, room, { squads = false } = {}) {
    const innings = room.state.innings.map((inn) => scoreOf(inn, match.oversPerInnings));
    const started = innings.length > 0;
    const teams = teamsOf(match);
    let status = 'upcoming';
    if (match.running) status = 'live';
    else if (match.abandoned) status = 'completed';
    else if (started) status = room.state.complete ? 'completed' : 'paused';
    return {
      id: match._id,
      title: match.title,
      venue: match.venue,
      startsAt: match.startsAt || null,
      status,
      loop: match.loop,
      manual: match.manual === true, // false: played by the simulator
      teams: teams.map((t) => (squads ? publicTeam(t) : { id: t.id, name: t.name, short: t.short })),
      oversPerInnings: match.oversPerInnings,
      game: room.state.game,
      score: scoreOf(currentInnings(room.state), match.oversPerInnings),
      innings,
      toss: match.toss ? `${teams.find((t) => t.id === match.toss.winner).name} won the toss and chose to ${match.toss.decision}` : null,
      battingFirst: match.battingFirst,
      abandoned: match.abandoned === true,
      askRuns: !match.manual || match.askRuns === true,
      rev: room.rev,
      lineup: currentLineUp({ match, lastSeq: room.lastSeq, rev: room.rev }),
      result: match.abandoned ? 'Match abandoned, no result' : room.state.result?.text || null,
      latestSeq: room.lastSeq,
      gameStartSeq: room.gameStartSeq,
      openOver: match.open,
      viewers: hub.viewers(match._id),
    };
  }

  router.get('/', async (req, res) => {
    const matches = await Match.find({ $or: [{ manual: true }, { _id: DEMO_MATCH._id }] }).lean();
    const rank = (m) => (m.running ? 0 : m.toss || m.abandoned ? 2 : 1); // live, then upcoming, then finished
    const soonest = (a, b) => (rank(a) === 1 ? (a.startsAt ?? Infinity) - (b.startsAt ?? Infinity) || 0 : 0);
    matches.sort((a, b) => (b._id === DEMO_MATCH._id ? -1 : 0) - (a._id === DEMO_MATCH._id ? -1 : 0) || rank(a) - rank(b) || soonest(a, b) || b.createdAt - a.createdAt);
    const rows = await Promise.all(matches.map(async (m) => present(m, await hub.room(m._id))));
    res.json({ matches: rows });
  });

  router.param('id', async (req, res, next, id) => {
    const room = await hub.room(id);
    if (!room) throw new HttpError(404, 'MATCH_NOT_FOUND', 'There is no match with that id.');
    req.room = room;
    next();
  });

  router.get('/:id', async (req, res) => {
    const match = await Match.findById(req.params.id).lean();
    if (!match) throw new HttpError(404, 'MATCH_NOT_FOUND', 'There is no match with that id.');
    res.json({ match: present(match, req.room, { squads: true }) });
  });

  // --- operator: matches scored by a person ---
  const admin = [requireAuth, requireRole('admin')];
  async function showMatch(res, id, extra = {}, status = 200) {
    await hub.settled(id);
    const room = await hub.room(id);
    res.status(status).json({ ...extra, match: present(await Match.findById(id).lean(), room, { squads: true }) });
  }
  router.post('/', ...admin, async (req, res) => showMatch(res, await operator.create(req.body), {}, 201));
  router.put('/:id', ...admin, async (req, res) => {
    await operator.edit(req.params.id, req.body);
    await showMatch(res, req.params.id);
  });
  router.put('/:id/players', ...admin, async (req, res) => {
    await operator.setPlayers(req.params.id, req.body);
    await showMatch(res, req.params.id);
  });
  router.post('/:id/start', ...admin, async (req, res) => {
    await operator.start(req.params.id, req.body);
    await showMatch(res, req.params.id);
  });
  router.post('/:id/lineup', ...admin, async (req, res) => {
    await operator.lineUp(req.params.id, req.body);
    res.json({ ok: true });
  });
  router.post('/:id/score', ...admin, async (req, res) => {
    const ball = await operator.score(req.params.id, req.body);
    await showMatch(res, req.params.id, { ball }, 201);
  });
  router.post('/:id/undo', ...admin, async (req, res) => {
    await operator.undo(req.params.id, req.body);
    await showMatch(res, req.params.id);
  });
  router.post('/:id/end-innings', ...admin, async (req, res) => {
    await operator.endInnings(req.params.id, req.body);
    await showMatch(res, req.params.id);
  });
  router.post('/:id/end', ...admin, async (req, res) => {
    await operator.end(req.params.id);
    await showMatch(res, req.params.id);
  });
  router.delete('/:id', ...admin, async (req, res) => {
    await operator.remove(req.params.id);
    res.json({ ok: true });
  });

  router.post('/:id/ask-runs', ...admin, async (req, res) => {
    await operator.askRuns(req.params.id, req.body.on);
    await showMatch(res, req.params.id);
  });
  router.post('/:id/questions', ...admin, async (req, res) => {
    res.status(201).json({ question: await operator.ask(req.params.id, req.body) });
  });
  router.post('/:id/questions/:question/close', ...admin, async (req, res) => {
    res.json({ question: await operator.closeQuestion(req.params.id, req.params.question) });
  });
  router.post('/:id/questions/:question/settle', ...admin, async (req, res) => {
    res.json({ question: await operator.answerQuestion(req.params.id, req.params.question, req.body.option) });
  });
  router.delete('/:id/questions/:question', ...admin, async (req, res) => {
    await operator.removeQuestion(req.params.id, req.params.question);
    res.json({ ok: true });
  });

  // Streamed, because "every ball after seq" can be a very long answer for a match that never ends.
  router.get('/:id/balls', async (req, res) => {
    const since = req.query.since === undefined ? 0 : Number(req.query.since);
    if (!Number.isInteger(since) || since < 0) throw new HttpError(400, 'BAD_SINCE', 'since must be a whole number, 0 or more.');
    activity.touch(req.params.id);
    if (hub.covers(req.room, since)) {
      res.json({ balls: req.room.ring.filter((b) => b.seq > since) });
      return;
    }
    const matchId = req.params.id;
    const cursor = Ball.find({ matchId, seq: { $gt: since } }, { _id: 0, matchId: 0 }).sort({ seq: 1 }).lean().cursor();
    res.type('json').write('{"balls":[');
    let first = true;
    try {
      for await (const doc of cursor) {
        if (res.destroyed) return;
        const chunk = (first ? '' : ',') + JSON.stringify({ type: 'ball', matchId, ...doc });
        first = false;
        if (!res.write(chunk)) await Promise.race([once(res, 'drain'), once(res, 'close')]);
      }
      res.end(']}');
    } catch (err) {
      console.error('[balls]', err.message);
      res.destroy(); // headers are gone: a broken response must not look like a short complete one
    }
  });

  // --- predictions ---
  router.post('/:id/predictions', requireAuth, async (req, res) => {
    const { innings, over, bucket } = req.body;
    const prediction = await placePrediction({ matchId: req.params.id, user: req.user, innings, over, bucket });
    res.status(201).json({ prediction });
  });

  router.get('/:id/predictions/me', requireAuth, async (req, res) => {
    res.json(await myPredictions(req.params.id, req.user._id));
  });

  router.get('/:id/questions', optionalAuth, async (req, res) => {
    res.json({ questions: await listQuestions(req.params.id, req.user) });
  });
  router.post('/:id/questions/:question/answer', requireAuth, async (req, res) => {
    const mine = await placeAnswer({ matchId: req.params.id, id: req.params.question, user: req.user, option: req.body.option });
    res.status(201).json({ mine });
  });

  router.get('/:id/leaderboard', async (req, res) => {
    const game = req.query.scope === 'game' ? req.room.state.game : null;
    res.json({ leaderboard: await leaderboard(req.params.id, { game }) });
  });

  // --- chat ---
  router.get('/:id/chat', async (req, res) => {
    const docs = await ChatMessage.find({ matchId: req.params.id }).sort({ _id: -1 }).limit(60).lean();
    // Messages sent before the word list knew a word are still stored, but no longer shown.
    res.json({ messages: docs.reverse().filter((m) => !locallyAbusive(m.text)).map(publicMessage) });
  });

  router.post('/:id/chat', requireAuth, async (req, res) => {
    const text = typeof req.body.text === 'string' ? req.body.text.trim() : '';
    if (!text) throw new HttpError(400, 'EMPTY_MESSAGE', 'Write a message first.');
    if (text.length > 300) throw new HttpError(400, 'MESSAGE_TOO_LONG', 'Keep messages under 300 characters.');

    // Blocked messages use up the allowance too, or abuse would be free to retry.
    const slot = await limiter.take(`chat:${req.params.id}:${req.user._id}`, 5, 10_000);
    if (!slot.ok) {
      res.set('Retry-After', String(Math.ceil(slot.retryAfterMs / 1000)));
      throw new HttpError(429, 'RATE_LIMITED', 'You can send 5 messages every 10 seconds.', { retryAfterMs: slot.retryAfterMs });
    }
    const verdict = await moderate(text, llm);
    if (verdict.blocked) {
      throw new HttpError(422, 'MESSAGE_BLOCKED', 'That message was blocked. Keep it about the cricket.');
    }
    const saved = await ChatMessage.create({ matchId: req.params.id, user: req.user._id, name: req.user.name, role: req.user.role, text });
    const message = publicMessage(saved);
    bus.publish({ type: 'chat', matchId: req.params.id, message });
    res.status(201).json({ message });
  });

  // --- AI ---
  router.post('/:id/ask', optionalAuth, async (req, res) => {
    const question = typeof req.body.question === 'string' ? req.body.question.trim() : '';
    if (!question) throw new HttpError(400, 'EMPTY_QUESTION', 'Ask a question first.');
    if (question.length > 300) throw new HttpError(400, 'QUESTION_TOO_LONG', 'Keep questions under 300 characters.');
    const slot = await limiter.take(`ask:${req.user?._id || clientIp(req)}`, 20, 60_000);
    if (!slot.ok) {
      res.set('Retry-After', String(Math.ceil(slot.retryAfterMs / 1000)));
      throw new HttpError(429, 'RATE_LIMITED', 'That is a lot of questions. Wait a moment and ask again.');
    }
    const { state, match } = req.room;
    // A batter who has just walked in is at the crease, even before facing a ball.
    const lineup = currentInnings(state)?.complete === false ? currentLineUp(req.room) : null;
    const now = previewLineUp(state, lineup && { ...lineup, bowlerId: null });
    res.json(await askMatch(question, { ...now, abandoned: match.abandoned }, llm));
  });

  // A recorded question in, its words out. The client then asks them like a typed question.
  router.post('/:id/voice', optionalAuth, async (req, res, next) => {
    const slot = await limiter.take(`voice:${req.user?._id || clientIp(req)}`, 10, 60_000);
    if (!slot.ok) {
      res.set('Retry-After', String(Math.ceil(slot.retryAfterMs / 1000)));
      throw new HttpError(429, 'RATE_LIMITED', 'That is a lot of questions. Wait a moment and ask again.');
    }
    next();
  }, raw({ type: AUDIO_TYPES, limit: '500kb' }), async (req, res) => {
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw new HttpError(400, 'NO_AUDIO', 'Send a recording of your question.');
    if (!transcriber.available) throw new HttpError(503, 'VOICE_UNAVAILABLE', 'Voice is not working right now. Type your question instead.');
    try {
      const names = teamsOf(req.room.match).flatMap((t) => t.players.map((p) => p.name));
      res.json({ text: await transcriber.text(req.body, req.get('content-type'), names) });
    } catch (err) {
      console.warn(`[voice] ${err.message}`);
      throw new HttpError(503, 'VOICE_UNAVAILABLE', 'Voice is not working right now. Type your question instead.');
    }
  });

  router.get('/:id/summaries', async (req, res) => {
    const docs = await InningsSummary.find({ matchId: req.params.id }).sort({ _id: -1 }).limit(4).lean();
    res.json({
      summaries: docs.map(({ game, innings, battingTeam, headline, highlights, source }) => ({ game, innings, battingTeam, headline, highlights, source })),
    });
  });

  // --- wicket notifications ---
  router.post('/:id/push', async (req, res) => {
    const slot = await limiter.take(`push:${clientIp(req)}`, 30, 60_000);
    if (!slot.ok) throw new HttpError(429, 'RATE_LIMITED', 'Try again in a minute.');
    await subscribe(req.params.id, req.body.subscription);
    res.status(201).json({ ok: true });
  });
  router.delete('/:id/push', async (req, res) => {
    await unsubscribe(req.params.id, req.body.endpoint);
    res.json({ ok: true });
  });

  // --- admin ---
  router.post('/:id/simulate', requireAuth, requireRole('admin'), async (req, res) => {
    const matchId = req.params.id;
    const { action = 'start', event = null, intervalMs } = req.body;
    if (req.room.match.manual) throw new HttpError(409, 'SCORED_BY_OPERATOR', 'An operator scores this match, so it cannot be simulated.');
    if (action === 'start') {
      await Match.updateOne({ _id: matchId }, { $set: { running: true } });
    } else if (action === 'stop') {
      if (matchId === 'demo') throw new HttpError(409, 'DEMO_ALWAYS_LIVE', 'The demo match is always live.');
      await Match.updateOne({ _id: matchId }, { $set: { running: false } });
    } else if (action === 'speed') {
      if (!Number.isInteger(intervalMs) || intervalMs < 500 || intervalMs > MAX_INTERVAL_MS) {
        throw new HttpError(400, 'BAD_INTERVAL', 'intervalMs must be between 500 and 2500.');
      }
      await Match.updateOne({ _id: matchId }, { $set: { intervalMs } });
    } else if (action === 'ball') {
      if (event !== null && !FORCED_EVENTS.includes(event)) {
        throw new HttpError(400, 'BAD_EVENT', `event must be one of ${FORCED_EVENTS.join(', ')}.`);
      }
      const { running } = await Match.findById(matchId, { running: 1 }).lean();
      if (!running) throw new HttpError(409, 'NOT_RUNNING', 'Start the match first.');
    } else {
      throw new HttpError(400, 'BAD_ACTION', 'action must be start, stop, speed or ball.');
    }
    bus.publish({ type: 'control', matchId, action, event, intervalMs });
    const match = present(await Match.findById(matchId).lean(), req.room);
    if (action === 'start' || action === 'stop') bus.publish({ type: 'status', matchId, status: match.status });
    res.json({ ok: true, action, match });
  });

  return router;
}
