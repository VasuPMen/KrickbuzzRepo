import { applyBall, createGame, nextOpenOver } from '@krikbuzz/shared';
import { bowlBall } from '../engine/bowlBall.js';
import { teamsOf } from '../engine/teams.js';
import { Ball, Match } from '../models.js';

const sameOver = (a, b) => (!a && !b) || (a && b && a.game === b.game && a.innings === b.innings && a.over === b.over);
const DUPLICATE_KEY = 11000;
/** The brief asks for a ball at least every 3 seconds; stay clear of that so a slow write cannot break it. */
export const MAX_INTERVAL_MS = 2500;

/**
 * Bowls every running match. Any instance may do it, but only the one holding the match's
 * lease in MongoDB; if that instance dies, the lease runs out and another picks the match up.
 */
export class Simulator {
  constructor({ bus, config, onBall, onTakeOver }) {
    this.bus = bus;
    this.config = config;
    this.onBall = onBall; // after a ball is out: settle predictions, commentary, push, summaries
    this.onTakeOver = onTakeOver; // finish whatever the previous bowler left undone
    this.matches = new Map(); // matchId -> { state, timer, ... } for matches this instance bowls
    this.stopped = false;
    this.onEvent = (event) => { if (event.type === 'control') this.control(event); };
    bus.on('event', this.onEvent);
  }

  async start() {
    await this.scan();
    this.scanner = setInterval(() => this.scan().catch((err) => console.error('[sim] scan', err.message)), 1500);
  }

  /** Look for running matches nobody is bowling. */
  async scan() {
    if (this.stopped) return;
    const now = new Date();
    const free = await Match.find({ running: true, manual: { $ne: true }, 'lease.until': { $lt: now } }, { _id: 1 }).lean();
    for (const { _id } of free) if (!this.matches.has(_id)) await this.acquire(_id);
  }

  async acquire(matchId) {
    const now = Date.now();
    const match = await Match.findOneAndUpdate(
      { _id: matchId, running: true, manual: { $ne: true }, 'lease.until': { $lt: new Date(now) } },
      { $set: { lease: { owner: this.bus.instanceId, until: new Date(now + this.config.leaseMs) } } },
      { returnDocument: 'after' },
    ).lean();
    if (!match || this.stopped) return;

    const run = {
      matchId,
      loop: match.loop,
      intervalMs: Math.min(match.intervalMs || this.config.ballIntervalMs, MAX_INTERVAL_MS),
      open: match.open,
      force: null,
      busy: false,
      nextAt: Date.now(),
      leaseUntil: now + this.config.leaseMs,
      state: await this.restore(match),
    };
    this.matches.set(matchId, run);
    console.log(`[sim] bowling ${matchId} from seq ${run.state.lastSeq + 1}`);
    this.onTakeOver?.({ matchId, lastSeq: run.state.lastSeq });
    this.schedule(run);
  }

  /** Rebuild the match from its stored balls: they are the only source of truth. */
  async restore(match) {
    const teams = teamsOf(match);
    const last = await Ball.findOne({ matchId: match._id }).sort({ seq: -1 }).lean();
    if (!last) return createGame({ teams, oversPerInnings: match.oversPerInnings });
    const balls = await Ball.find({ matchId: match._id, game: last.game }).sort({ seq: 1 }).lean();
    const state = balls.reduce(applyBall, createGame({ teams, oversPerInnings: match.oversPerInnings, game: last.game }));
    return state;
  }

  schedule(run) {
    clearTimeout(run.timer);
    if (this.stopped || !this.matches.has(run.matchId)) return;
    run.timer = setTimeout(() => this.tick(run), Math.max(0, run.nextAt - Date.now()));
  }

  async tick(run) {
    if (run.busy) return;
    run.busy = true;
    try {
      await this.bowl(run);
      // Aim at fixed points in time, so a slow write does not push every later ball back.
      run.nextAt = Math.max(Date.now(), run.nextAt + run.intervalMs);
    } catch (err) {
      if (err.code === DUPLICATE_KEY || err.lostLease) {
        console.warn(`[sim] ${run.matchId}: another instance took over`);
        this.matches.delete(run.matchId);
      } else {
        console.error(`[sim] ${run.matchId}:`, err.message);
        run.nextAt = Date.now() + 500;
      }
    } finally {
      run.busy = false;
    }
    this.schedule(run);
  }

  async bowl(run) {
    // A finished game rolls into a new one; seq keeps counting, so "since" works across games.
    const state = run.state.complete ? this.nextGame(run.state) : run.state;
    const force = run.force;
    run.force = null;
    const { ball, state: after } = bowlBall(state, { seq: state.lastSeq + 1, force });
    const open = nextOpenOver(after, { loop: run.loop });
    const newGame = !state.innings.length;

    // 1. Lock the over (and renew the lease) before its first ball can exist anywhere.
    const now = Date.now();
    if (!sameOver(open, run.open) || newGame || run.leaseUntil - now < this.config.leaseMs / 2) {
      const until = new Date(now + this.config.leaseMs);
      const res = await Match.updateOne(
        { _id: run.matchId, 'lease.owner': this.bus.instanceId },
        { $set: { open, 'lease.until': until, ...(newGame ? { gameStartSeq: ball.seq } : {}) } },
      );
      if (!res.matchedCount) throw Object.assign(new Error('lease lost'), { lostLease: true });
      run.open = open;
      run.leaseUntil = until.getTime();
    }
    // 2. Store, then 3. publish: a ball a fan has seen can always be replayed.
    await Ball.create({ ...ball, matchId: run.matchId });
    run.state = after;
    this.bus.publish({ ...ball, matchId: run.matchId, commentary: null });

    // 4. Everything slow happens after the ball is out and is never awaited here.
    this.onBall?.({ matchId: run.matchId, ball, state: after });

    if (after.complete && !run.loop) await this.finish(run);
  }

  nextGame(state) {
    const fresh = createGame({ teams: state.teams, oversPerInnings: state.oversPerInnings, game: state.game + 1 });
    return { ...fresh, lastSeq: state.lastSeq };
  }

  async finish(run) {
    this.matches.delete(run.matchId);
    await Match.updateOne(
      { _id: run.matchId, 'lease.owner': this.bus.instanceId },
      { $set: { running: false, open: null, 'lease.until': new Date(0) } },
    );
    this.bus.publish({ type: 'status', matchId: run.matchId, status: 'completed' });
  }

  /** Admin commands arrive over the bus, so they work whichever instance took the request. */
  control({ matchId, action, event, intervalMs }) {
    const run = this.matches.get(matchId);
    if (!run) {
      if (action === 'start') this.scan().catch((err) => console.error('[sim] start', err.message));
      return;
    }
    if (action === 'stop') {
      clearTimeout(run.timer);
      this.release(run).catch((err) => console.error('[sim] stop', err.message));
    } else if (action === 'speed') {
      run.intervalMs = intervalMs;
    } else if (action === 'ball') {
      run.force = event || null;
      run.nextAt = Date.now();
      this.schedule(run);
    }
  }

  async release(run) {
    this.matches.delete(run.matchId);
    clearTimeout(run.timer);
    await Match.updateOne(
      { _id: run.matchId, 'lease.owner': this.bus.instanceId },
      { $set: { 'lease.until': new Date(0) } },
    );
  }

  async close() {
    this.stopped = true;
    clearInterval(this.scanner);
    this.bus.off('event', this.onEvent);
    await Promise.all([...this.matches.values()].map((run) => this.release(run)));
  }
}
