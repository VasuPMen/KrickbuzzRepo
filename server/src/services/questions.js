import mongoose from 'mongoose';
import { overStarted } from '@krikbuzz/shared';
import { HttpError } from '../errors.js';
import { Answer, Ball, Match, Question } from '../models.js';

/**
 * Prediction questions an operator adds to a match.
 *
 * About an over (runs, wickets, fours, sixes): locks when that over starts, and is scored from the
 * stored balls. The operator's own question ("custom"): open until they stop it, and they pick the
 * right answer.
 */
const DUPLICATE_KEY = 11000;
const MAX_ACTIVE = 20;
const MAX_OPTIONS = 10;
const bad = (code, message) => { throw new HttpError(400, code, message); };
const conflict = (code, message) => { throw new HttpError(409, code, message); };

const COUNT = {
  runs: (balls) => balls.reduce((n, b) => n + b.runs, 0),
  wickets: (balls) => balls.filter((b) => b.wicket).length,
  fours: (balls) => balls.filter((b) => b.boundary === 4).length,
  sixes: (balls) => balls.filter((b) => b.boundary === 6).length,
};
const LABEL = { runs: 'Runs', wickets: 'Wickets', fours: 'Fours', sixes: 'Sixes' };

export const publicQuestion = (q) => ({
  id: String(q._id),
  subject: q.subject,
  text: q.text,
  innings: q.innings,
  over: q.over,
  options: q.options,
  points: q.points,
  status: q.status,
  closed: q.closed,
  answer: q.answer,
  result: q.result,
});
const publicAnswer = (a) => ({ option: a.option, status: a.status, points: a.points });

function readText(value, max, what) {
  const text = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
  if (!text) bad('BAD_QUESTION', `Enter ${what}.`);
  if (text.length > max) bad('BAD_QUESTION', `Keep ${what} under ${max} characters.`);
  return text;
}

/** "0-5", "3" and "11+" as numbers, in any order. No result may have two right answers; one may have none. */
export function readRanges(options) {
  const ranges = options.map((option) => {
    const m = /^(\d{1,3})(?:\s*[-–]\s*(\d{1,3})|\s*(\+))?$/.exec(option);
    if (!m) bad('BAD_OPTIONS', `Write "${option}" as a number, a range with "-", or a number followed by "+". For options in words, choose "My own question".`);
    const min = Number(m[1]);
    const max = m[3] ? null : Number(m[2] ?? min);
    if (max !== null && max < min) bad('BAD_OPTIONS', `"${option}" is the wrong way round.`);
    return { min, max };
  });
  const order = ranges.map((r, i) => i).sort((a, b) => ranges[a].min - ranges[b].min);
  order.slice(1).forEach((b, n) => {
    const a = order[n];
    if (ranges[a].max === null || ranges[a].max >= ranges[b].min) bad('BAD_OPTIONS', `"${options[a]}" and "${options[b]}" overlap. Only one option can be right.`);
  });
  return ranges;
}

/** Check what the operator typed and turn it into what a question stores. */
export function readQuestion(body, match) {
  const { subject, points = 10 } = body;
  if (subject !== 'custom' && !Object.hasOwn(COUNT, subject)) bad('BAD_SUBJECT', 'Choose what to ask about.');
  if (!Number.isInteger(points) || points < 1 || points > 100) bad('BAD_POINTS', 'Points must be from 1 to 100.');
  if (!Array.isArray(body.options) || body.options.length < 2 || body.options.length > MAX_OPTIONS) bad('BAD_OPTIONS', `Give 2 to ${MAX_OPTIONS} options.`);
  const options = body.options.map((o) => readText(o, 40, 'each option'));
  if (new Set(options.map((o) => o.toLowerCase())).size !== options.length) bad('BAD_OPTIONS', 'Two options are the same.');
  if (subject === 'custom') {
    if (!match.open) conflict('MATCH_OVER', 'This match is over.');
    return { subject, points, options, text: readText(body.text, 120, 'the question') };
  }
  const { innings, over } = body;
  if (![1, 2].includes(innings) || !Number.isInteger(over) || over < 0 || over >= match.oversPerInnings) bad('BAD_OVER', 'Choose an over of this match.');
  if (overStarted(match.open, { innings, over })) conflict('OVER_LOCKED', 'That over has already started. Choose a later one.');
  return { subject, points, options, innings, over, ranges: readRanges(options), text: `${LABEL[subject]} in over ${over + 1}?` };
}

/** Called with the match locked, so no over can start or end halfway through. */
export async function addQuestion(match, body) {
  const question = readQuestion(body, match);
  if (await Question.countDocuments({ matchId: match._id, status: 'open' }) >= MAX_ACTIVE) conflict('TOO_MANY', `Finish or remove a prediction first. ${MAX_ACTIVE} can be open at once.`);
  return Question.create({ ...question, matchId: match._id });
}

export async function findQuestion(matchId, id) {
  const question = mongoose.isValidObjectId(id) ? await Question.findOne({ _id: id, matchId }).lean() : null;
  if (!question) throw new HttpError(404, 'QUESTION_NOT_FOUND', 'That prediction is no longer there.');
  return question;
}

function assertTaking(question, match) {
  const locked = question.status !== 'open' || question.closed || !match?.open
    || (question.subject !== 'custom' && overStarted(match.open, question));
  if (locked) conflict('QUESTION_LOCKED', 'This prediction is closed.');
}

export async function placeAnswer({ matchId, id, user, option }) {
  const read = () => Promise.all([findQuestion(matchId, id), Match.findById(matchId, { open: 1 }).lean()]);
  const [question, match] = await read();
  if (!Number.isInteger(option) || option < 0 || option >= question.options.length) bad('BAD_OPTION', 'Choose one of the answers.');
  assertTaking(question, match);
  let saved;
  try {
    saved = await Answer.create({ matchId, question: question._id, user: user._id, name: user.name, option });
  } catch (err) {
    if (err.code === DUPLICATE_KEY) conflict('ALREADY_PREDICTED', 'You have already answered this one.');
    throw err;
  }
  // It may have locked between the check and the insert. Locking always comes before scoring.
  try {
    assertTaking(...await read());
  } catch (err) {
    await Answer.deleteOne({ _id: saved._id });
    throw err;
  }
  return publicAnswer(saved);
}

export async function closeQuestion(question) {
  if (question.subject !== 'custom') conflict('LOCKS_ITSELF', 'This one closes by itself when the over starts.');
  return Question.findByIdAndUpdate(question._id, { $set: { closed: true } }, { returnDocument: 'after' }).lean();
}

/** An answer of null means none of them was right. Safe to run again: the same answer gives the same points, and a corrected one replaces them. */
async function settle(question, answer, result = null) {
  const { _id } = question;
  await Question.updateOne({ _id }, { $set: { closed: true } });
  await Promise.all([
    Answer.updateMany({ question: _id, option: answer }, { $set: { status: 'scored', points: question.points } }),
    Answer.updateMany({ question: _id, option: { $ne: answer } }, { $set: { status: 'scored', points: 0 } }),
  ]);
  return Question.findByIdAndUpdate(_id, { $set: { status: 'settled', answer, result } }, { returnDocument: 'after' }).lean();
}

async function cancel(question) {
  await Answer.updateMany({ question: question._id }, { $set: { status: 'void', points: 0 } });
  return Question.findByIdAndUpdate(question._id, { $set: { status: 'void', closed: true } }, { returnDocument: 'after' }).lean();
}

export async function answerQuestion(question, option) {
  if (question.subject !== 'custom') conflict('SCORES_ITSELF', 'This one is scored from the balls.');
  if (question.status === 'void') conflict('QUESTION_LOCKED', 'This prediction was cancelled.');
  if (!Number.isInteger(option) || option < 0 || option >= question.options.length) bad('BAD_OPTION', 'Choose one of the answers.');
  return settle(question, option);
}

export async function removeQuestion(question) {
  if (question.status === 'settled') conflict('ALREADY_SCORED', 'Fans already have points for this one, so it stays.');
  await Question.deleteOne({ _id: question._id });
  await Answer.deleteMany({ question: question._id });
}

/** Score every over question whose over has finished. Returns the ones that changed. */
export async function settleQuestions(matchId) {
  const waiting = await Question.find({ matchId, status: 'open', subject: { $ne: 'custom' } }).lean();
  const changed = [];
  for (const q of waiting) {
    const balls = await Ball.find({ matchId, innings: q.innings, over: q.over }).sort({ seq: 1 }).lean();
    const last = balls.at(-1);
    if (last && (last.overComplete || last.inningsComplete)) {
      const count = COUNT[q.subject](balls);
      const right = q.ranges.findIndex((r) => count >= r.min && (r.max === null || count <= r.max));
      changed.push(await settle(q, right === -1 ? null : right, count));
    } else if (!last && await Ball.exists({ matchId, innings: q.innings, inningsComplete: true })) {
      changed.push(await cancel(q)); // the innings ended before this over
    }
  }
  return changed;
}

/** The operator took back a ball: what it settled is waiting again. */
export async function reopenQuestions(matchId, { innings, over, overComplete, inningsComplete }) {
  if (!overComplete && !inningsComplete) return;
  const settled = { status: 'settled', over };
  const undone = await Question.find({
    matchId, innings, subject: { $ne: 'custom' }, $or: inningsComplete ? [settled, { status: 'void' }] : [settled],
  }, { _id: 1 }).lean();
  const ids = undone.map((q) => q._id);
  await Answer.updateMany({ question: { $in: ids } }, { $set: { status: 'pending', points: 0 } });
  await Question.updateMany({ _id: { $in: ids } }, { $set: { status: 'open', closed: false, answer: null, result: null } });
}

export async function voidQuestions(matchId) {
  const changed = [];
  for (const q of await Question.find({ matchId, status: 'open' }).lean()) changed.push(await cancel(q));
  return changed;
}

/** Newest first, with this fan's own answers. */
export async function listQuestions(matchId, user) {
  const questions = await Question.find({ matchId }).sort({ _id: -1 }).limit(100).lean();
  const mine = user ? await Answer.find({ user: user._id, question: { $in: questions.map((q) => q._id) } }).lean() : [];
  const byQuestion = new Map(mine.map((a) => [String(a.question), publicAnswer(a)]));
  return questions.map((q) => ({ ...publicQuestion(q), mine: byQuestion.get(String(q._id)) || null }));
}
