import { BUCKETS, bucketForRuns, pointsFor } from '@krikbuzz/shared';
import mongoose from 'mongoose';
import { HttpError } from '../errors.js';
import { Answer, Ball, Match, Prediction } from '../models.js';

const DUPLICATE_KEY = 11000;

export const publicPrediction = (p) => ({
  id: String(p._id),
  game: p.game,
  innings: p.innings,
  over: p.over,
  bucket: p.bucket,
  status: p.status,
  points: p.points,
  overRuns: p.overRuns,
});

function assertOpen(open, { innings, over }) {
  if (!open) throw new HttpError(409, 'PREDICTIONS_CLOSED', 'This match is not taking predictions.');
  if (open.innings === innings && open.over === over) return;
  const passed = innings < open.innings || (innings === open.innings && over < open.over);
  if (passed) throw new HttpError(409, 'OVER_LOCKED', 'That over has already started.', { open });
  throw new HttpError(409, 'OVER_NOT_OPEN', 'You can only predict the next over.', { open });
}

export async function placePrediction({ matchId, user, innings, over, bucket }) {
  if (![1, 2].includes(innings)) throw new HttpError(400, 'BAD_INNINGS', 'innings must be 1 or 2.');
  if (!Number.isInteger(over) || over < 0) throw new HttpError(400, 'BAD_OVER', 'over must be a whole number, starting at 0.');
  if (!BUCKETS.includes(bucket)) throw new HttpError(400, 'BAD_BUCKET', `bucket must be one of ${BUCKETS.join(', ')}.`);

  const match = await Match.findById(matchId, { open: 1, manual: 1, askRuns: 1 }).lean();
  if (match.manual && !match.askRuns) throw new HttpError(409, 'PREDICTIONS_CLOSED', 'This match is not asking for the runs in each over.');
  assertOpen(match.open, { innings, over });
  const { game } = match.open;

  let saved;
  try {
    saved = await Prediction.create({ matchId, game, innings, over, bucket, user: user._id, name: user.name });
  } catch (err) {
    if (err.code === DUPLICATE_KEY) throw new HttpError(409, 'ALREADY_PREDICTED', 'You have already predicted this over.');
    throw err;
  }

  // The over may have started between the check and the insert. The simulator moves `open` on
  // before it stores the first ball, so if `open` is unchanged now, we were in time.
  const after = await Match.findById(matchId, { open: 1 }).lean();
  try {
    assertOpen(after.open, { innings, over });
    if (after.open.game !== game) throw new HttpError(409, 'OVER_LOCKED', 'That over has already started.');
  } catch (err) {
    await Prediction.deleteOne({ _id: saved._id });
    throw err;
  }
  return publicPrediction(saved);
}

/**
 * Score one finished over: three updates however many fans predicted it.
 * Only 'pending' rows change, so running it twice cannot award points twice.
 */
export async function settleOver({ matchId, game, innings, over, runs }) {
  const actual = bucketForRuns(runs);
  const results = await Promise.all(BUCKETS.map((bucket) => Prediction.updateMany(
    { matchId, game, innings, over, bucket, status: 'pending' },
    { $set: { status: 'scored', points: pointsFor(bucket, actual), overRuns: runs } },
  )));
  return results.reduce((n, r) => n + r.modifiedCount, 0);
}

/** Overs that were never bowled (side all out, target reached) cost nobody anything. */
export async function voidRemaining({ matchId, game, innings }) {
  const res = await Prediction.updateMany(
    { matchId, game, innings, status: 'pending' },
    { $set: { status: 'void', points: 0 } },
  );
  return res.modifiedCount;
}

/** The operator took back a ball: if it had ended an over, that over is waiting to be scored again. */
export async function reopenOver(matchId, { game, innings, over, overComplete, inningsComplete }) {
  const pending = { $set: { status: 'pending', points: 0, overRuns: null } };
  if (overComplete || inningsComplete) await Prediction.updateMany({ matchId, game, innings, over, status: 'scored' }, pending);
  if (inningsComplete) await Prediction.updateMany({ matchId, game, innings, status: 'void' }, pending);
}

export const voidAll = (matchId) => Prediction.updateMany({ matchId, status: 'pending' }, { $set: { status: 'void', points: 0 } });

/** After a crash: settle anything left pending for overs that have since finished. */
export async function settleLeftovers(matchId) {
  const pending = await Prediction.aggregate([
    { $match: { matchId, status: 'pending' } },
    { $group: { _id: { game: '$game', innings: '$innings', over: '$over' } } },
  ]);
  for (const { _id: key } of pending) {
    const balls = await Ball.find({ matchId, ...key }).sort({ seq: 1 }).lean();
    const inningsOver = await Ball.exists({ matchId, game: key.game, innings: key.innings, inningsComplete: true });
    const last = balls[balls.length - 1];
    if (last && (last.overComplete || last.inningsComplete)) {
      await settleOver({ matchId, ...key, runs: balls.reduce((t, b) => t + b.runs, 0) });
    } else if (!last && inningsOver) {
      await voidRemaining({ matchId, game: key.game, innings: key.innings });
    }
  }
}

/** Every scorer, within reason: a fan who has just scored must find themself, however full the top is. */
export async function leaderboard(matchId, { game = null, limit = 1000 } = {}) {
  const rows = await Prediction.aggregate([
    { $match: { matchId, status: 'scored', ...(game ? { game } : {}) } },
    { $set: { right: { $eq: ['$points', 10] } } },
    // Questions the operator added count on the same board.
    {
      $unionWith: {
        coll: Answer.collection.name,
        pipeline: [{ $match: { matchId, status: 'scored' } }, { $set: { right: { $gt: ['$points', 0] } } }],
      },
    },
    { $sort: { createdAt: 1 } },
    {
      $group: {
        _id: '$user',
        name: { $last: '$name' },
        points: { $sum: '$points' },
        predictions: { $sum: 1 },
        correct: { $sum: { $cond: ['$right', 1, 0] } },
      },
    },
    // Equal points: more exact calls first, then fewer attempts.
    { $sort: { points: -1, correct: -1, predictions: 1, _id: 1 } },
    { $limit: limit },
  ]);
  return rows.map((r, i) => ({
    rank: i + 1,
    userId: String(r._id),
    name: r.name,
    points: r.points,
    correct: r.correct,
    predictions: r.predictions,
  }));
}

export async function myPredictions(matchId, userId) {
  const scored = { $match: { matchId, user: new mongoose.Types.ObjectId(String(userId)), status: 'scored' } };
  const [recent, [totals]] = await Promise.all([
    Prediction.find({ matchId, user: userId }).sort({ createdAt: -1 }).limit(20).lean(),
    Prediction.aggregate([
      scored,
      { $unionWith: { coll: Answer.collection.name, pipeline: [scored] } },
      { $group: { _id: null, points: { $sum: '$points' }, predictions: { $sum: 1 } } },
    ]),
  ]);
  return { predictions: recent.map(publicPrediction), points: totals?.points || 0, settled: totals?.predictions || 0 };
}
