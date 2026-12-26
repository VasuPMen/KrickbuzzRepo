import { applyBall, currentInnings, scoreOf } from '@krikbuzz/shared';
import { momentsOf } from './moments.js';

/** Fold a delivery into the match and stamp on it what fans need: the score, what it ended, and what was special. */
export function completeBall(state, draft, now = () => new Date()) {
  const next = applyBall(state, draft);
  const inn = currentInnings(next);
  const ball = {
    ...draft,
    score: scoreOf(inn, state.oversPerInnings),
    overComplete: !inn.overInProgress,
    inningsComplete: inn.complete,
    matchComplete: next.complete,
    result: next.result ? next.result.text : null,
    moments: momentsOf(state, next, draft),
    ts: now().toISOString(),
  };
  return { ball, state: { ...next, lastBall: ball } };
}
