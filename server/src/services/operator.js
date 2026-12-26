import { randomBytes, randomUUID } from 'node:crypto';
import { applyBall, createGame, currentInnings, nextOpenOver } from '@krikbuzz/shared';
import { completeBall } from '../engine/completeBall.js';
import { readLineUp, scoreBall } from '../engine/scoreBall.js';
import { teamsOf } from '../engine/teams.js';
import { HttpError } from '../errors.js';
import { Answer, Ball, ChatMessage, InningsSummary, Match, Prediction, PushSubscription, Question } from '../models.js';
import { ballStore } from './ballStore.js';
import { withoutListNumber } from './playerNames.js';
import { leaderboard, reopenOver, voidAll } from './predictions.js';
import {
  addQuestion, answerQuestion, closeQuestion, findQuestion, publicQuestion, removeQuestion, reopenQuestions, voidQuestions,
} from './questions.js';

const LOCK_MS = 15_000;
const NAME = /^[\p{L}\p{M}\p{N} .,'’()&-]+$/u;
const bad = (code, message) => { throw new HttpError(400, code, message); };
const conflict = (code, message) => { throw new HttpError(409, code, message); };
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

function readName(value, what, max = 40) {
  const name = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
  if (!name) bad('BAD_NAME', `Enter ${what}.`);
  if (name.length > max) bad('BAD_NAME', `Keep ${what} under ${max} characters.`);
  if (!NAME.test(name) || !/\p{L}/u.test(name)) bad('BAD_NAME', `"${name}" has characters that cannot be used in a name.`);
  return name;
}

/** "Mumbai Indians" -> "MI", "Mumbai" -> "MUM". */
export function shortName(name) {
  const words = name.match(/[\p{L}\p{M}\p{N}]+/gu) || [];
  const short = words.length > 1 ? words.map((w) => [...w][0]).join('') : (words[0] || '').slice(0, 3);
  return short.slice(0, 4).toUpperCase();
}

/** An ISO time, or nothing if the start is not decided yet. */
function readStart(value) {
  if (value === undefined || value === null || value === '') return null;
  const at = new Date(typeof value === 'string' ? value : NaN);
  if (Number.isNaN(at.getTime())) bad('BAD_START', 'Enter a real date and time for the start.');
  if (at.getTime() > Date.now() + 2 * 365 * 24 * 60 * 60 * 1000) bad('BAD_START', 'The start must be within the next two years.');
  return at;
}

/** A match already on the list may keep a start that has slipped by. */
function assertAhead(startsAt, before = null) {
  if (startsAt && startsAt.getTime() < Date.now() - 60_000 && startsAt.getTime() !== before?.getTime()) bad('BAD_START', 'That start time has already passed.');
}

function readPlayers(players, side, team, least = 2) {
  if (!Array.isArray(players)) bad('BAD_PLAYERS', `Add the players for ${team}.`);
  const names = players.map((p) => readName(typeof p === 'string' ? withoutListNumber(p) : p, `a player name for ${team}`));
  if (names.length < least || names.length > 11) bad('BAD_PLAYERS', `${team} needs ${least || 'up'} to 11 players.`);
  if (new Set(names.map((n) => n.toLowerCase())).size !== names.length) bad('BAD_PLAYERS', `${team} has the same player twice.`);
  return names.map((n, i) => ({ id: `${side + 1}-${i + 1}`, name: n }));
}

/** `upcoming`: the lineups may follow later. Check what the operator typed and turn it into what a match stores. */
export function readDetails({ teams, venue, oversPerInnings, startsAt, upcoming = false }) {
  if (!Array.isArray(teams) || teams.length !== 2) bad('BAD_TEAMS', 'A match needs two teams.');
  const overs = Number(oversPerInnings);
  if (!Number.isInteger(overs) || overs < 1 || overs > 50) bad('BAD_OVERS', 'Overs must be from 1 to 50.');
  const squads = teams.map((team, side) => {
    const name = readName(team?.name, side ? 'the second team name' : 'the first team name');
    const short = String(team.short || shortName(name)).trim().toUpperCase();
    if (!/^[\p{L}\p{N}]{1,5}$/u.test(short)) bad('BAD_SHORT', `The short name for ${name} must be 1 to 5 letters.`);
    return { id: short, name, short, players: readPlayers(team.players, side, name, upcoming === true ? 0 : 2) };
  });
  const [a, b] = squads;
  if (a.name.toLowerCase() === b.name.toLowerCase()) bad('BAD_TEAMS', 'The two teams need different names.');
  if (a.short === b.short) bad('BAD_SHORT', 'The two teams need different short names.');
  return {
    title: `${a.name} v ${b.name}`,
    venue: readName(venue, 'the venue', 80),
    startsAt: readStart(startsAt),
    oversPerInnings: overs,
    teams: [a.id, b.id],
    squads,
  };
}

/** The operator's choice for the next ball, unless a ball or an undo has overtaken it. */
export const currentLineUp = ({ match, lastSeq, rev }) => {
  const { lineup, running } = match;
  return running && lineup && lineup.after === lastSeq && lineup.rev === rev ? lineup : null;
};

/** Matches scored by a person. Every number fans see here comes from a ball the operator entered. */
export class Operator {
  constructor({ bus, hub, onBall, commentary }) {
    Object.assign(this, { bus, hub, onBall, commentary });
  }

  async create(body) {
    const details = readDetails(body);
    assertAhead(details.startsAt);
    const slug = details.teams.join('-').toLowerCase().replace(/[^a-z0-9-]/g, '');
    const match = await Match.create({
      _id: `${slug}-${randomBytes(3).toString('hex')}`, ...details, manual: true, open: { game: 1, innings: 1, over: 0 },
    });
    return match._id;
  }

  /**
   * One change at a time per match, across every server instance. Without this, an undo and a
   * new ball sent together could leave a hole in the sequence.
   */
  async locked(matchId, work) {
    const owner = randomUUID();
    let match = null;
    for (let tries = 0; !match && tries < 30; tries += 1) {
      if (tries) await sleep(100);
      const now = Date.now();
      match = await Match.findOneAndUpdate(
        { _id: matchId, manual: true, 'lease.until': { $lt: new Date(now) } },
        { $set: { lease: { owner, until: new Date(now + LOCK_MS) } } },
        { returnDocument: 'after' },
      ).lean();
      if (!match && !tries && !(await Match.exists({ _id: matchId, manual: true }))) {
        conflict('NOT_MANUAL', 'This match is not scored by an operator.');
      }
    }
    if (!match) conflict('BUSY', 'Another change is being saved. Try again.');
    try {
      return await work(match);
    } finally {
      await Match.updateOne({ _id: matchId, 'lease.owner': owner }, { $set: { 'lease.until': new Date(0) } });
    }
  }

  /** The match as stored. This instance's copy is used only when it is certainly current. */
  async state(match) {
    const [last, room] = await Promise.all([
      Ball.findOne({ matchId: match._id }, { seq: 1 }).sort({ seq: -1 }).lean(),
      this.hub.room(match._id),
    ]);
    if (room.rev === match.rev && room.lastSeq === (last?.seq ?? 0) && last) return room.state;
    const balls = await ballStore.ballsOfGame(match._id, 1);
    return balls.reduce(applyBall, createGame({ teams: teamsOf(match), oversPerInnings: match.oversPerInnings, manual: true }));
  }

  changed(matchId) {
    this.bus.publish({ type: 'match_updated', matchId });
  }

  assertPlaying(match) {
    if (!match.running) conflict('NOT_LIVE', 'Start the match before scoring.');
    if (!match.toss) conflict('NO_TOSS', 'Enter the toss before scoring.');
  }

  assertNotStarted(match) {
    if (match.abandoned) conflict('ENDED', 'This match was ended, so it can no longer be changed.');
    if (match.toss) conflict('STARTED', 'The match has started, so its details are fixed.');
  }

  /**
   * Matches go live by themselves at their start time; the operator can still start one earlier.
   * The toss may follow. Safe on several instances: only one of them makes the change.
   */
  async startDue() {
    const due = { manual: true, running: false, toss: null, abandoned: { $ne: true }, startsAt: { $ne: null, $lte: new Date() } };
    for (const { _id } of await Match.find(due, { _id: 1 }).lean()) {
      const { modifiedCount } = await Match.updateOne({ ...due, _id }, { $set: { running: true } });
      if (modifiedCount) this.changed(_id);
    }
  }

  edit(matchId, body) {
    const details = readDetails(body);
    return this.locked(matchId, async (match) => {
      this.assertNotStarted(match);
      assertAhead(details.startsAt, match.startsAt);
      // A match that went live on time but is delayed goes back to upcoming with its new time.
      const running = Boolean(match.running && details.startsAt && details.startsAt <= new Date());
      await Match.updateOne({ _id: matchId }, { $set: { ...details, running } });
      this.changed(matchId);
    });
  }

  /** Both lineups. They may come after the toss, but not once a ball has been bowled to them. */
  setPlayers(matchId, { players }) {
    return this.locked(matchId, async (match) => {
      if (match.abandoned) conflict('ENDED', 'This match was ended, so it can no longer be changed.');
      if (await Ball.exists({ matchId })) conflict('STARTED', 'A ball has been bowled, so the lineups are fixed.');
      if (!Array.isArray(players) || players.length !== 2) bad('BAD_PLAYERS', 'Add the players for both teams.');
      const squads = match.squads.map((team, side) => ({ ...team, players: readPlayers(players[side], side, team.name) }));
      // The openers may have been chosen from the old lineup.
      await Match.updateOne({ _id: matchId }, { $set: { squads, lineup: null } });
      this.changed(matchId);
    });
  }

  start(matchId, { tossWinner, decision }) {
    return this.locked(matchId, async (match) => {
      this.assertNotStarted(match);
      if (!match.teams.includes(tossWinner)) bad('BAD_TOSS', 'Choose who won the toss.');
      if (!['bat', 'bowl'].includes(decision)) bad('BAD_TOSS', 'Choose whether they bat or bowl first.');
      const battingFirst = decision === 'bat' ? tossWinner : match.teams.find((t) => t !== tossWinner);
      await Match.updateOne({ _id: matchId }, { $set: { toss: { winner: tossWinner, decision }, battingFirst, running: true } });
      this.changed(matchId);
    });
  }

  /**
   * Show fans the next batter or bowler as soon as they are chosen. Needs no lock: a choice names
   * the ball it follows, so one that arrives late is simply out of date.
   */
  async lineUp(matchId, { after, strikerId, nonStrikerId, bowlerId, retired = [], changeBowler = false }) {
    const match = await Match.findById(matchId).lean();
    if (!match?.manual) conflict('NOT_MANUAL', 'This match is not scored by an operator.');
    this.assertPlaying(match);
    const state = await this.state(match);
    if (after !== state.lastSeq) conflict('OUT_OF_DATE', 'The score has moved on.');
    const { batting, striker, nonStriker, bowler } = readLineUp(state, { battingFirst: match.battingFirst, strikerId, nonStrikerId, bowlerId, retired, changeBowler }, { partial: true });
    const lineup = {
      after, rev: match.rev, battingTeam: batting.id, strikerId: striker?.id ?? null, nonStrikerId: nonStriker?.id ?? null, bowlerId: bowler?.id ?? null,
      retired, changeBowler: changeBowler === true,
    };
    await Match.updateOne({ _id: matchId, rev: match.rev }, { $set: { lineup } });
    this.bus.publish({ type: 'lineup', matchId, lineup });
  }

  /** `after` is the last ball the operator had on screen, so a double tap cannot score twice. */
  score(matchId, { after, ...input }) {
    return this.locked(matchId, async (match) => {
      this.assertPlaying(match);
      const before = await this.state(match);
      if (after !== before.lastSeq) conflict('OUT_OF_DATE', 'The score has moved on. Check the last ball, then try again.');
      const { ball, state } = completeBall(before, scoreBall(before, { ...input, battingFirst: match.battingFirst }));

      // Same order as the simulator: lock predictions, store, publish, then everything slow.
      const open = nextOpenOver(state, { loop: false });
      if (JSON.stringify(open) !== JSON.stringify(match.open)) await Match.updateOne({ _id: matchId }, { $set: { open } });
      await Ball.create({ ...ball, matchId });
      this.bus.publish({ ...ball, matchId, commentary: null });
      await this.onBall({ matchId, ball, state });
      if (state.complete) {
        await Match.updateOne({ _id: matchId }, { $set: { running: false } });
        this.changed(matchId);
      }
      return ball;
    });
  }

  /** Take back the last ball, along with everything that followed from it. */
  undo(matchId, { seq }) {
    return this.locked(matchId, async (match) => {
      if (match.abandoned) conflict('ENDED', 'This match was ended, so it can no longer be changed.');
      const last = await Ball.findOne({ matchId }).sort({ seq: -1 }).lean();
      if (!last) conflict('NOTHING_TO_UNDO', 'No ball has been scored yet.');
      if (seq !== last.seq) conflict('OUT_OF_DATE', 'The score has moved on. Check the last ball, then try again.');
      if (last.closes) return this.setClosed(match, false); // the innings reopens, and the ball stays

      this.commentary.drop(matchId, seq);
      await Ball.deleteOne({ _id: last._id });
      const balls = await ballStore.ballsOfGame(matchId, 1);
      const state = balls.reduce(applyBall, createGame({ teams: teamsOf(match), oversPerInnings: match.oversPerInnings, manual: true }));
      await Match.updateOne({ _id: matchId }, { $set: { open: nextOpenOver(state, { loop: false }), running: true }, $inc: { rev: 1 } });
      await reopenOver(matchId, last);
      await reopenQuestions(matchId, last);
      if (last.inningsComplete) await InningsSummary.deleteOne({ matchId, game: last.game, innings: last.innings });
      this.bus.publish({ type: 'undo', matchId, seq, rev: match.rev + 1 });
      if (last.matchComplete) this.changed(matchId);
      return undefined;
    });
  }

  /** Declared, or cut short: the next side bats, or the match is decided on the runs scored. */
  endInnings(matchId, { seq }) {
    return this.locked(matchId, async (match) => {
      if (!match.running) conflict('NOT_LIVE', 'Only a live match has an innings to end.');
      const state = await this.state(match);
      if (seq !== state.lastSeq) conflict('OUT_OF_DATE', 'The score has moved on. Check it, then try again.');
      const inn = currentInnings(state);
      if (!inn || inn.complete) conflict('NO_INNINGS', 'No innings is in progress.');
      await this.setClosed(match, true);
    });
  }

  /**
   * End or reopen an innings by changing its last ball. Everyone folds the same balls, so the score,
   * target and result follow. Fans get it as an undo and then the same ball again.
   */
  async setClosed(match, closes) {
    const matchId = match._id;
    const balls = await ballStore.ballsOfGame(matchId, 1);
    const last = balls.pop();
    const before = balls.reduce(applyBall, createGame({ teams: teamsOf(match), oversPerInnings: match.oversPerInnings, manual: true }));
    const { ball, state } = completeBall(before, { ...last, closes }, () => new Date(last.ts));
    const { overComplete, inningsComplete, matchComplete, result, moments } = ball;

    // Lock predictions first, as for any ball.
    await Match.updateOne({ _id: matchId }, { $set: { open: nextOpenOver(state, { loop: false }), running: !state.complete }, $inc: { rev: 1 } });
    const stored = await Ball.findOneAndUpdate(
      { matchId, seq: last.seq },
      { $set: { closes, overComplete, inningsComplete, matchComplete, result, moments } },
      { returnDocument: 'after', projection: { commentary: 1 } },
    ).lean();
    if (!closes) {
      await reopenOver(matchId, last);
      await reopenQuestions(matchId, last);
      await InningsSummary.deleteOne({ matchId, game: last.game, innings: last.innings });
    }
    this.bus.publish({ type: 'undo', matchId, seq: last.seq, rev: match.rev + 1 });
    this.bus.publish({ ...ball, commentary: stored.commentary });
    await this.onBall({ matchId, ball, state, again: true });
    if (matchComplete || last.matchComplete) this.changed(matchId);
  }

  // --- prediction questions ---
  showQuestion(question, extra = {}) {
    const shown = publicQuestion(question);
    this.bus.publish({ type: 'question', matchId: question.matchId, question: shown, ...extra });
    return shown;
  }

  ask(matchId, body) {
    return this.locked(matchId, async (match) => this.showQuestion(await addQuestion(match, body)));
  }

  closeQuestion(matchId, id) {
    return this.locked(matchId, async () => this.showQuestion(await closeQuestion(await findQuestion(matchId, id))));
  }

  answerQuestion(matchId, id, option) {
    return this.locked(matchId, async () => {
      const question = await answerQuestion(await findQuestion(matchId, id), option);
      return this.showQuestion(question, { leaderboard: await leaderboard(matchId, { limit: 50 }) });
    });
  }

  removeQuestion(matchId, id) {
    return this.locked(matchId, async () => {
      await removeQuestion(await findQuestion(matchId, id));
      this.bus.publish({ type: 'question_removed', matchId, id });
    });
  }

  /** Ask fans for the runs in every over, without adding each question by hand. */
  askRuns(matchId, on) {
    if (typeof on !== 'boolean') bad('BAD_VALUE', 'on must be true or false.');
    return this.locked(matchId, async () => {
      await Match.updateOne({ _id: matchId }, { $set: { askRuns: on } });
      this.changed(matchId);
    });
  }

  /** Rain, bad light: stop with no result. */
  end(matchId) {
    return this.locked(matchId, async (match) => {
      if (!match.running) conflict('NOT_LIVE', 'Only a live match can be ended.');
      await Match.updateOne({ _id: matchId }, { $set: { running: false, abandoned: true, open: null } });
      await voidAll(matchId);
      for (const q of await voidQuestions(matchId)) this.showQuestion(q);
      this.changed(matchId);
    });
  }

  remove(matchId) {
    return this.locked(matchId, async () => {
      await Match.deleteOne({ _id: matchId });
      await Promise.all([Ball, Prediction, Question, Answer, ChatMessage, InningsSummary, PushSubscription].map((m) => m.deleteMany({ matchId })));
      this.bus.publish({ type: 'match_deleted', matchId });
    });
  }
}
