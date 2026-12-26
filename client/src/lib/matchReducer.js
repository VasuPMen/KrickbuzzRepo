import { applyBall, createGame } from '@krikbuzz/shared';

export const initialMatch = {
  phase: 'loading', // loading | ready | error
  error: null,
  match: null,
  game: null, // scorecard, folded from balls by the same code the server uses
  balls: [], // every ball of the current game, oldest first
  lastSeq: 0,
  viewers: 0,
  fromCache: false,
};

const freshGame = (match, game) => createGame({ teams: match.teams, oversPerInnings: match.oversPerInnings, manual: match.manual, game });

function addBalls(state, incoming) {
  let { game, balls, lastSeq } = state;
  let copied = false;
  for (const ball of incoming) {
    if (ball.seq <= lastSeq) continue;
    if (ball.game !== game.game) {
      game = freshGame(state.match, ball.game);
      balls = [];
      copied = true;
    }
    if (!copied) {
      balls = balls.slice();
      copied = true;
    }
    game = applyBall(game, ball);
    balls.push(ball);
    lastSeq = ball.seq;
  }
  return { ...state, game, balls, lastSeq };
}

/** A ball gets its built-in line at once; the AI's line may replace that, never the other way round. */
const improves = (now, next) => next && (!now || (now.source !== 'ai' && next.source === 'ai'));

function addCommentary(state, lines) {
  const bySeq = new Map(lines.filter((l) => l.commentary).map((l) => [l.seq, l.commentary]));
  if (!bySeq.size) return state;
  return {
    ...state,
    balls: state.balls.map((b) => (improves(b.commentary, bySeq.get(b.seq)) ? { ...b, commentary: bySeq.get(b.seq) } : b)),
  };
}

export function matchReducer(state, action) {
  switch (action.type) {
    case 'loaded': {
      const { match, balls = [], fromCache = false } = action;
      const base = {
        ...state,
        phase: 'ready',
        error: null,
        match,
        fromCache,
        game: freshGame(match, balls[0]?.game ?? match.game),
        balls: [],
        lastSeq: balls.length ? balls[0].seq - 1 : match.gameStartSeq - 1,
        viewers: match.viewers || 0,
      };
      return addBalls(base, balls);
    }
    case 'refreshed': // newer match details for the scorecard already on screen
      return {
        ...state,
        match: action.match,
        viewers: action.match.viewers,
        // Teams can still change until the first ball.
        game: state.balls.length ? state.game : freshGame(action.match, action.match.game),
      };
    case 'undo': { // the operator took back a ball
      const balls = state.balls.filter((b) => b.seq < action.seq);
      if (balls.length === state.balls.length) return state;
      return addBalls({ ...state, match: { ...state.match, lineup: null }, game: freshGame(state.match, state.game.game), balls: [], lastSeq: action.seq - 1 - balls.length }, balls);
    }
    case 'balls': return addBalls(state, action.balls);
    case 'commentary': return addCommentary(state, action.lines);
    case 'lineup': return { ...state, match: { ...state.match, lineup: action.lineup } };
    case 'viewers': return { ...state, viewers: action.count };
    case 'live': return { ...state, fromCache: false, viewers: action.viewers ?? state.viewers };
    case 'status': return { ...state, match: { ...state.match, status: action.status } };
    case 'failed': return state.phase === 'ready' ? state : { ...state, phase: 'error', error: action.error };
    case 'reset': return initialMatch;
    default: return state;
  }
}

/** Where to resume from: the saved scorecard if it is still the game being played. */
export function resumable(saved, match) {
  if (!saved?.balls?.length) return false;
  const last = saved.balls[saved.balls.length - 1].seq;
  if ((saved.match?.rev || 0) !== (match.rev || 0)) return false; // a ball was taken back since
  return saved.balls[0].seq === match.gameStartSeq && last <= match.latestSeq;
}
