import { applyBall, currentInnings, scoreOf } from '@krikbuzz/shared';

/** Fold a delivery into the match and stamp on it what fans need: the score, and what it ended. */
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
    ts: now().toISOString(),
  };
  return { ball, state: { ...next, lastBall: ball } };
}
