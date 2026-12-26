import { createGame } from '@krikbuzz/shared';
import { bowlBall } from '../src/engine/bowlBall.js';
import { TEAMS } from '../src/engine/teams.js';

/** Small deterministic PRNG so a failing match can be replayed from its seed. */
export function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const newGame = (overs = 20) =>
  createGame({ teams: [TEAMS.MUM, TEAMS.CHE], oversPerInnings: overs });

export function playMatch(seed, overs = 20) {
  const rng = seeded(seed);
  let state = newGame(overs);
  const balls = [];
  let seq = 0;
  while (!state.complete) {
    seq += 1;
    const next = bowlBall(state, { seq, rng });
    balls.push(next.ball);
    state = next.state;
    if (seq > 1000) throw new Error('match never ended');
  }
  return { state, balls };
}

/** Bowl a list of forced outcomes ("four", "wide", ...) from a fresh match. */
export function bowl(outcomes, { overs = 20, seed = 1, state = newGame(overs) } = {}) {
  const rng = seeded(seed);
  const balls = [];
  for (const force of outcomes) {
    const next = bowlBall(state, { seq: state.lastSeq + 1, rng, force, firstBat: 'MUM' });
    balls.push(next.ball);
    state = next.state;
  }
  return { state, balls };
}
