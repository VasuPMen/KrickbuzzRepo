import { currentInnings } from '@krikbuzz/shared';
import { sidesOf } from './ai/commentary.js';
import { summariseInnings } from './ai/summary.js';
import { Ball, InningsSummary } from './models.js';
import { ballStore } from './services/ballStore.js';
import { leaderboard, settleOver, voidRemaining } from './services/predictions.js';
import { publicQuestion, settleQuestions } from './services/questions.js';
import { pushWicket } from './services/push.js';

/**
 * What follows a ball once fans already have it. Runs only on the instance bowling the match.
 * Each job fails alone, and none can delay the next ball.
 */
export function createAfterBall({ bus, llm, commentary, historyBalls = 0, useLlm = () => true }) {
  const job = (name, fn) => fn().catch((err) => console.error(`[after-ball] ${name}:`, err.message));

  /**
   * Resolves once predictions are scored. Only an operator's match waits for that, so an undo is exact.
   * `again`: fans have had this ball before, and only what it ended has changed.
   */
  return ({ matchId, ball, state, again = false }) => {
    let scored = Promise.resolve();
    if (!again) commentary.push({ ...ball, matchId, sides: sidesOf(state.teams, ball) });

    if (ball.wicket && !again) {
      const team = state.teams.find((t) => t.id === ball.battingTeam);
      job('push', () => pushWicket(matchId, ball, team.name));
    }

    if (ball.overComplete || ball.inningsComplete) {
      const over = currentInnings(state).overs.at(-1);
      const key = { matchId, game: ball.game, innings: ball.innings };
      scored = job('predictions', async () => {
        const questions = state.manual ? await settleQuestions(matchId) : [];
        const settled = await settleOver({ ...key, over: over.over, runs: over.runs });
        if (ball.inningsComplete) await voidRemaining(key);
        bus.publish({
          type: 'over_scored', ...key, over: over.over, runs: over.runs,
          leaderboard: settled || questions.length ? await leaderboard(matchId, { limit: 50 }) : null,
        });
        for (const q of questions) bus.publish({ type: 'question', matchId, question: publicQuestion(q) });
      });
    }

    if (ball.matchComplete) job('history', () => ballStore.prune(matchId, ball.seq, historyBalls));

    if (ball.inningsComplete) {
      job('summary', async () => {
        const inn = currentInnings(state);
        // The demo ends an innings every few minutes, day and night: no AI unless someone is watching,
        // and never the models that fans' chat and questions depend on.
        const writer = useLlm(matchId) ? llm : { available: false };
        const written = await summariseInnings(state, inn, writer, { anyModel: Boolean(state.manual) });
        const summary = { game: ball.game, innings: ball.innings, battingTeam: inn.battingTeam, ...written };
        // The operator may have taken this ball back while the summary was being written.
        if (!(await Ball.exists({ matchId, seq: ball.seq, ts: ball.ts, inningsComplete: true }))) return;
        await InningsSummary.updateOne({ matchId, game: ball.game, innings: ball.innings }, { $setOnInsert: summary }, { upsert: true });
        bus.publish({ type: 'summary', matchId, summary });
      });
    }
    return scored;
  };
}
