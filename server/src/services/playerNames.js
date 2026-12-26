import { Ball, InningsSummary, Match } from '../models.js';

/** "3. Virat Kohli", "3) Virat Kohli" or "- Virat Kohli", as pasted from a list -> "Virat Kohli". */
export const withoutListNumber = (name) => name.replace(/^[\s•*–-]*(?:\(?\d{1,3}[\s.):-]+)?(?=\p{L})/u, '');

const BALL_FIELDS = ['striker', 'nonStriker', 'bowler', 'wicket', 'moments', 'commentary'];

/**
 * Take list numbers out of matches saved before names were cleaned on entry: lineups, balls and
 * summaries. Safe to repeat, and the lineup goes last, so a run that is cut short starts again.
 */
export async function tidySavedNames() {
  for (const match of await Match.find({ manual: true, 'squads.players.name': /^[\s•*–(-]*\d/ }, { squads: 1 }).lean()) {
    const renamed = match.squads.flatMap((t) => t.players)
      .map((p) => [p.name, withoutListNumber(p.name)])
      .filter(([old, name]) => old !== name)
      .sort((a, b) => b[0].length - a[0].length);
    if (!renamed.length) continue;
    const clean = (value) => (value === undefined ? undefined : JSON.parse(renamed.reduce((text, [old, name]) => text.replaceAll(old, name), JSON.stringify(value))));

    const balls = await Ball.find({ matchId: match._id }, Object.fromEntries(BALL_FIELDS.map((f) => [f, 1]))).lean();
    const changes = balls.map((ball) => ({
      updateOne: { filter: { _id: ball._id }, update: { $set: Object.fromEntries(BALL_FIELDS.filter((f) => ball[f]).map((f) => [f, clean(ball[f])])) } },
    }));
    if (changes.length) await Ball.bulkWrite(changes);
    for (const s of await InningsSummary.find({ matchId: match._id }).lean()) {
      await InningsSummary.updateOne({ _id: s._id }, { $set: { headline: clean(s.headline), highlights: clean(s.highlights) } });
    }
    await Match.updateOne({ _id: match._id }, { $set: { squads: clean(match.squads) } });
    console.log(`[names] removed list numbers from ${renamed.length} players in ${match._id}`);
  }
}
