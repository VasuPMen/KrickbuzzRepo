import { once } from 'node:events';
import { Router } from 'express';
import { currentInnings, scoreOf } from '@krikbuzz/shared';
import { askMatch } from '../ai/ask.js';
import { moderate } from '../ai/moderation.js';
import { FORCED_EVENTS } from '../engine/bowlBall.js';
import { TEAMS } from '../engine/teams.js';
import { HttpError } from '../errors.js';
import { optionalAuth, requireAuth, requireRole } from '../middleware/auth.js';
import { Ball, ChatMessage, InningsSummary, Match } from '../models.js';
import { leaderboard, myPredictions, placePrediction } from '../services/predictions.js';
import { subscribe, unsubscribe } from '../services/push.js';

const publicTeam = (id) => {
  const { name, short, players } = TEAMS[id];
  return { id, name, short, players: players.map((p) => ({ id: p.id, name: p.name })) };
};

const publicMessage = (m) => ({
  id: String(m._id), userId: String(m.user), name: m.name, role: m.role, text: m.text, createdAt: m.createdAt,
});

export function matchRoutes({ hub, bus, limiter, llm, activity }) {
  const router = Router();

  function present(match, room, { squads = false } = {}) {
    const innings = room.state.innings.map((inn) => scoreOf(inn, match.oversPerInnings));
    const started = innings.length > 0;
    let status = 'upcoming';
    if (match.running) status = 'live';
    else if (started) status = room.state.complete ? 'completed' : 'paused';
    return {
      id: match._id,
      title: match.title,
      venue: match.venue,
      status,
      loop: match.loop,
      teams: match.teams.map((id) => (squads ? publicTeam(id) : { id, name: TEAMS[id].name, short: TEAMS[id].short })),
      oversPerInnings: match.oversPerInnings,
      game: room.state.game,
      score: scoreOf(currentInnings(room.state), match.oversPerInnings),
      innings,
      result: room.state.result?.text || null,
      latestSeq: room.lastSeq,
      gameStartSeq: room.gameStartSeq,
      openOver: match.open,
      viewers: hub.viewers(match._id),
    };
  }

  router.get('/', async (req, res) => {
    const matches = await Match.find().lean();
    matches.sort((a, b) => (b._id === 'demo') - (a._id === 'demo') || b.running - a.running);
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
    res.json({ match: present(match, req.room, { squads: true }) });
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

  router.get('/:id/leaderboard', async (req, res) => {
    const game = req.query.scope === 'game' ? req.room.state.game : null;
    res.json({ leaderboard: await leaderboard(req.params.id, { game }) });
  });

  // --- chat ---
  router.get('/:id/chat', async (req, res) => {
    const docs = await ChatMessage.find({ matchId: req.params.id }).sort({ _id: -1 }).limit(60).lean();
    res.json({ messages: docs.reverse().map(publicMessage) });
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
    const slot = await limiter.take(`ask:${req.user?._id || req.ip}`, 20, 60_000);
    if (!slot.ok) {
      res.set('Retry-After', String(Math.ceil(slot.retryAfterMs / 1000)));
      throw new HttpError(429, 'RATE_LIMITED', 'That is a lot of questions. Wait a moment and ask again.');
    }
    res.json(await askMatch(question, req.room.state, llm));
  });

  router.get('/:id/summaries', async (req, res) => {
    const docs = await InningsSummary.find({ matchId: req.params.id }).sort({ _id: -1 }).limit(4).lean();
    res.json({
      summaries: docs.map(({ game, innings, battingTeam, headline, highlights, source }) => ({ game, innings, battingTeam, headline, highlights, source })),
    });
  });

  // --- wicket notifications ---
  router.post('/:id/push', async (req, res) => {
    const slot = await limiter.take(`push:${req.ip}`, 30, 60_000);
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
    if (action === 'start') {
      await Match.updateOne({ _id: matchId }, { $set: { running: true } });
    } else if (action === 'stop') {
      if (matchId === 'demo') throw new HttpError(409, 'DEMO_ALWAYS_LIVE', 'The demo match is always live.');
      await Match.updateOne({ _id: matchId }, { $set: { running: false } });
    } else if (action === 'speed') {
      if (!Number.isInteger(intervalMs) || intervalMs < 500 || intervalMs > 3000) {
        throw new HttpError(400, 'BAD_INTERVAL', 'intervalMs must be between 500 and 3000.');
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
