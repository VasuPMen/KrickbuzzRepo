import { Ball, Match } from '../models.js';

const FIELDS = { _id: 0, matchId: 0 };
const wire = (matchId) => (doc) => ({ type: 'ball', matchId, ...doc });

/** Everything the realtime layer needs from the database. */
export const ballStore = {
  match: (id) => Match.findById(id).lean(),

  async ballsSince(matchId, seq, limit) {
    const docs = await Ball.find({ matchId, seq: { $gt: seq } }, FIELDS).sort({ seq: 1 }).limit(limit).lean();
    return docs.map(wire(matchId));
  },

  async recentBalls(matchId, count) {
    const docs = await Ball.find({ matchId }, FIELDS).sort({ seq: -1 }).limit(count).lean();
    return docs.reverse().map(wire(matchId));
  },

  /** A looping match never ends, so a small database needs a limit. Removes the oldest balls first. */
  async prune(matchId, lastSeq, keep) {
    if (!keep || lastSeq <= keep) return 0;
    return (await Ball.deleteMany({ matchId, seq: { $lte: lastSeq - keep } })).deletedCount;
  },

  async ballsOfGame(matchId, game) {
    const docs = await Ball.find({ matchId, game }, FIELDS).sort({ seq: 1 }).lean();
    return docs.map(wire(matchId));
  },
};
