import { applyBall, createGame } from '@krikbuzz/shared';
import { teamsOf } from '../engine/teams.js';

const RING_SIZE = 600; // a little over two innings: enough to load a scorecard without touching MongoDB
const REPLAY_BATCH = 500;

/**
 * One per server instance. Holds, for each match, the recent balls, the current scorecard
 * and the connected fans, and guarantees every fan sees every ball once and in order.
 *
 * A fan is any object with:
 *   sendBall(ball)   deliver one ball during replay
 *   goLive()         start receiving the live broadcast (must be synchronous)
 *   drained()        promise that resolves when its socket has room again
 *   closed           true once it has gone away
 *
 * A transport is { broadcast(matchId, event, json), count(matchId) }.
 */
export class Hub {
  constructor({ bus, store, watchdogMs = 1000, silenceMs = 4000 }) {
    this.bus = bus;
    this.store = store;
    this.rooms = new Map(); // loaded rooms
    this.loading = new Map(); // matchId -> promise, so concurrent first joins load once
    this.transports = [];
    this.presence = new Map();
    this.silenceMs = silenceMs;
    this.onEvent = (event) => this.handle(event);
    bus.on('event', this.onEvent);
    this.watchdog = setInterval(() => this.checkSilence(), watchdogMs);
    this.presenceTimer = setInterval(() => this.announcePresence(), 5000);
  }

  addTransport(transport) {
    this.transports.push(transport);
  }

  /** Load a match into memory (once); null if it does not exist. */
  async room(matchId) {
    if (typeof matchId !== 'string') return null;
    if (this.rooms.has(matchId)) return this.rooms.get(matchId);
    if (!this.loading.has(matchId)) {
      const loading = this.load(matchId)
        .then((room) => {
          if (room) this.rooms.set(matchId, room);
          return room;
        })
        .finally(() => this.loading.delete(matchId));
      this.loading.set(matchId, loading);
    }
    return this.loading.get(matchId);
  }

  async load(matchId) {
    const match = await this.store.match(matchId);
    if (!match) return null;
    const room = {
      matchId,
      match,
      ring: [],
      rev: match.rev || 0,
      lastSeq: 0,
      state: createGame({ teams: teamsOf(match), oversPerInnings: match.oversPerInnings, manual: match.manual }),
      gameStartSeq: 1,
      chain: Promise.resolve(),
      lastArrival: Date.now(),
      viewers: 0,
    };
    const recent = await this.store.recentBalls(matchId, RING_SIZE);
    if (recent.length) {
      // Fold only the game in progress. Its first ball must be in the ring, or be fetched.
      const { game } = recent[recent.length - 1];
      let current = recent.filter((b) => b.game === game);
      if (current.length === recent.length) current = await this.store.ballsOfGame(matchId, game);
      room.ring = recent;
      room.lastSeq = recent[recent.length - 1].seq;
      this.startGame(room, game, current[0].seq);
      for (const ball of current) room.state = applyBall(room.state, ball);
    }
    return room;
  }

  startGame(room, game, seq) {
    room.state = createGame({ teams: room.state.teams, oversPerInnings: room.state.oversPerInnings, manual: room.state.manual, game });
    room.gameStartSeq = seq;
  }

  /** Every event, local or from another instance, enters here. */
  handle(event) {
    if (event.type === 'presence') {
      this.presence.set(event.instanceId, { counts: event.counts, at: Date.now() });
      return;
    }
    if (event.type === 'control') return; // for the simulator, not for fans
    if (event.type === 'ball') {
      this.enqueue(event.matchId, (room) => this.ingest(room, event));
      return;
    }
    if (event.type === 'undo') {
      this.enqueue(event.matchId, (room) => this.undo(room, event));
      return;
    }
    if (event.type === 'lineup') {
      if (!this.rooms.has(event.matchId)) return;
      this.enqueue(event.matchId, (room) => {
        room.match = { ...room.match, lineup: event.lineup };
        this.broadcast(room, event);
      });
      return;
    }
    if (event.type === 'match_updated') {
      this.enqueue(event.matchId, (room) => this.refresh(room, event));
      return;
    }
    if (event.type === 'match_deleted') {
      if (!this.rooms.has(event.matchId)) return;
      this.enqueue(event.matchId, (room) => {
        this.broadcast(room, event);
        this.rooms.delete(event.matchId);
      });
      return;
    }
    if (event.type === 'commentary') {
      // Attach it to the stored ball, so later replays carry it; then tell connected fans.
      this.enqueue(event.matchId, (room) => {
        const ball = room.ring.find((b) => b.seq === event.seq);
        if (ball) ball.commentary = { text: event.text, source: event.source };
        this.broadcast(room, event);
      });
      return;
    }
    if (this.rooms.has(event.matchId)) this.enqueue(event.matchId, (room) => this.broadcast(room, event));
  }

  /** One queue per match keeps order even when a gap has to be filled from the database. */
  async enqueue(matchId, work) {
    try {
      const room = await this.room(matchId);
      if (!room) return;
      room.chain = room.chain.then(() => work(room)).catch((err) => console.error('[hub]', err));
      await room.chain;
    } catch (err) {
      console.error('[hub]', err);
    }
  }

  async ingest(room, ball) {
    room.lastArrival = Date.now();
    if (ball.seq <= room.lastSeq) return; // duplicate
    if (ball.seq > room.lastSeq + 1) {
      // Something was lost between instances: fetch the missing balls before this one.
      const missing = await this.store.ballsSince(room.matchId, room.lastSeq, REPLAY_BATCH * 4);
      for (const m of missing) if (m.seq < ball.seq) this.deliver(room, m);
    }
    this.deliver(room, ball);
  }

  /** Synchronous on purpose: adding to the ring and sending to live fans is one step. */
  deliver(room, ball) {
    if (ball.seq <= room.lastSeq) return;
    if (ball.game !== room.state.game) this.startGame(room, ball.game, ball.seq);
    room.state = applyBall(room.state, ball);
    room.lastSeq = ball.seq;
    room.ring.push(ball);
    if (room.ring.length > RING_SIZE * 1.25) room.ring = room.ring.slice(-RING_SIZE);
    this.broadcast(room, ball);
  }

  /** An operator took back a ball. Its seq will be used again by the ball that replaces it. */
  async undo(room, event) {
    if (event.rev <= room.rev) return; // loaded from the database after this happened
    const balls = (await this.store.ballsOfGame(room.matchId, room.state.game)).filter((b) => b.seq < event.seq);
    this.startGame(room, room.state.game, room.gameStartSeq);
    for (const ball of balls) room.state = applyBall(room.state, ball);
    room.ring = room.ring.filter((b) => b.seq < event.seq);
    room.lastSeq = event.seq - 1;
    room.rev = event.rev;
    this.broadcast(room, event);
  }

  /** Teams, toss or status changed. Squads can only change before the first ball. */
  async refresh(room, event) {
    const match = await this.store.match(room.matchId);
    if (!match) return;
    room.match = match;
    if (!room.lastSeq) room.state = createGame({ teams: teamsOf(match), oversPerInnings: match.oversPerInnings, manual: match.manual });
    this.broadcast(room, event);
  }

  /** Resolves once everything published so far for this match has been applied here. */
  settled(matchId) {
    return this.enqueue(matchId, () => {});
  }

  broadcast(room, event) {
    const json = JSON.stringify(event);
    for (const t of this.transports) t.broadcast(room.matchId, event, json);
  }

  /** True when memory alone can continue a fan from `seq` with nothing missing. */
  covers(room, seq) {
    return seq >= room.lastSeq || (room.ring.length > 0 && room.ring[0].seq <= seq + 1);
  }

  /**
   * Replay everything after `since`, then join the live feed.
   *
   * Old balls come from MongoDB in batches until the in-memory ring can take over. The last
   * step (send the rest of the ring, go live) has no `await` in it, so no ball can slip in
   * between: a fan cannot miss one, see one twice, or get a live ball before a missed one.
   */
  async join(matchId, fan, since = null) {
    const room = await this.room(matchId);
    if (!room) return null;
    let cursor = since ?? room.lastSeq;
    while (!fan.closed && !this.covers(room, cursor)) {
      const batch = await this.store.ballsSince(matchId, cursor, REPLAY_BATCH);
      if (!batch.length) break;
      for (const ball of batch) fan.sendBall(ball);
      cursor = batch[batch.length - 1].seq;
      await fan.drained();
    }
    if (fan.closed) return room;
    for (const ball of room.ring) {
      if (ball.seq > cursor) fan.sendBall(ball);
    }
    fan.goLive();
    return room;
  }

  /** If no ball arrives for a while (e.g. Redis is down), pull from the database instead. */
  checkSilence() {
    for (const [matchId, open] of this.rooms) {
      if (Date.now() - open.lastArrival < this.silenceMs || !this.localCount(matchId)) continue;
      // Minutes between balls are normal when a person is scoring, so look less often.
      if (open.match.manual) open.lastArrival = Date.now();
      this.enqueue(matchId, async (room) => {
        const missed = await this.store.ballsSince(matchId, room.lastSeq, REPLAY_BATCH);
        for (const ball of missed) this.deliver(room, ball);
      });
    }
  }

  localCount(matchId) {
    return this.transports.reduce((sum, t) => sum + t.count(matchId), 0);
  }

  announcePresence() {
    const counts = {};
    for (const matchId of this.rooms.keys()) counts[matchId] = this.localCount(matchId);
    this.bus.publish({ type: 'presence', instanceId: this.bus.instanceId, counts });
    for (const [id, p] of this.presence) if (Date.now() - p.at > 15_000) this.presence.delete(id);
    for (const [matchId, room] of this.rooms) {
      const viewers = this.viewers(matchId);
      if (viewers === room.viewers) continue;
      room.viewers = viewers;
      this.broadcast(room, { type: 'viewers', matchId, count: viewers });
    }
  }

  /** Fans watching across all instances. */
  viewers(matchId) {
    let total = this.localCount(matchId);
    for (const [id, p] of this.presence) {
      if (id !== this.bus.instanceId) total += p.counts[matchId] || 0;
    }
    return total;
  }

  close() {
    clearInterval(this.watchdog);
    clearInterval(this.presenceTimer);
    this.bus.off('event', this.onEvent);
  }
}
