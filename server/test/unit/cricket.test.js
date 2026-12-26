import { describe, expect, it } from 'vitest';
import {
  applyBall, bucketForRuns, createGame, currentInnings, formatOvers, nextOpenOver, pointsFor, runRate,
} from '@krikbuzz/shared';
import { bowl, newGame, playMatch } from '../helpers.js';

describe('overs and run rate', () => {
  it('counts legal balls only', () => {
    const { state } = bowl(['single', 'wide', 'noball', 'dot']);
    const inn = currentInnings(state);
    expect(inn.legalBalls).toBe(2);
    expect(formatOvers(inn.legalBalls)).toBe('0.2');
  });

  it('formats and rates correctly', () => {
    expect(formatOvers(75)).toBe('12.3');
    expect(runRate(100, 75)).toBe(8);
    expect(runRate(0, 0)).toBe(0);
  });
});

describe('strike rotation', () => {
  it('swaps on a single and at the end of an over', () => {
    let { state } = bowl(['single']);
    expect(currentInnings(state).striker).toBe('mum-2');
    ({ state } = bowl(['dot', 'dot', 'dot', 'dot', 'dot', 'dot']));
    expect(currentInnings(state).striker).toBe('mum-2');
    ({ state } = bowl(['dot', 'dot', 'dot', 'dot', 'dot', 'single']));
    expect(currentInnings(state).striker).toBe('mum-1');
  });

  it('does not swap for a one-run wide', () => {
    const base = newGame();
    const { balls } = bowl(['wide']);
    const wide = { ...balls[0], extras: 1, runs: 1 };
    expect(currentInnings(applyBall(base, wide)).striker).toBe('mum-1');
    expect(currentInnings(applyBall(base, { ...wide, extras: 2, runs: 2 })).striker).toBe('mum-2');
  });
});

describe('who gets charged', () => {
  it('gives leg-byes to extras, not to batter or bowler', () => {
    const { state } = bowl(['legbye']);
    const inn = currentInnings(state);
    expect(inn.batting[0].runs).toBe(0);
    expect(inn.batting[0].balls).toBe(1);
    expect(inn.bowling[0].runs).toBe(0);
    expect(inn.extras.total).toBe(inn.runs);
  });

  it('does not credit a run out to the bowler', () => {
    const { balls } = bowl(['wicket']);
    const runOut = { ...balls[0], wicket: { kind: 'run out', playerOut: { id: 'mum-2', name: 'Kabir Rane' }, fielder: 'Arun Prakash' } };
    const inn = currentInnings(applyBall(newGame(), runOut));
    expect(inn.wickets).toBe(1);
    expect(inn.bowling[0].wickets).toBe(0);
    expect(inn.nonStriker).toBe('mum-3');
    expect(inn.striker).toBe('mum-1');
  });

  it('counts a maiden only when the bowler concedes nothing', () => {
    expect(currentInnings(bowl(Array(6).fill('dot')).state).bowling[0].maidens).toBe(1);
    expect(currentInnings(bowl(['wide', ...Array(6).fill('dot')]).state).bowling[0].maidens).toBe(0);
  });
});

describe('free hit', () => {
  it('follows a no-ball, survives a wide, and ends on the next legal ball', () => {
    expect(currentInnings(bowl(['noball']).state).freeHit).toBe(true);
    expect(currentInnings(bowl(['noball', 'wide']).state).freeHit).toBe(true);
    expect(currentInnings(bowl(['noball', 'dot']).state).freeHit).toBe(false);
  });

  it('only allows a run out', () => {
    for (let seed = 0; seed < 40; seed += 1) {
      const { balls } = bowl(['noball', 'wicket'], { seed });
      expect(balls[1].wicket.kind).toBe('run out');
    }
  });
});

describe('the over open for prediction', () => {
  it('moves on as soon as the first ball is bowled, even a wide', () => {
    expect(nextOpenOver(newGame())).toEqual({ game: 1, innings: 1, over: 0 });
    expect(nextOpenOver(bowl(['wide']).state)).toEqual({ game: 1, innings: 1, over: 1 });
    expect(nextOpenOver(bowl(Array(6).fill('dot')).state)).toEqual({ game: 1, innings: 1, over: 1 });
    expect(nextOpenOver(bowl(Array(7).fill('dot')).state)).toEqual({ game: 1, innings: 1, over: 2 });
  });

  it('rolls into the second innings and then the next game', () => {
    const lastOverStarted = bowl(Array(7).fill('dot'), { overs: 2 }).state;
    expect(nextOpenOver(lastOverStarted)).toEqual({ game: 1, innings: 2, over: 0 });
    const { state } = playMatch(3, 2);
    expect(nextOpenOver(state)).toEqual({ game: 2, innings: 1, over: 0 });
    expect(nextOpenOver(state, { loop: false })).toBeNull();
  });
});

describe('prediction scoring', () => {
  it('buckets runs at the boundaries', () => {
    expect([0, 5, 6, 10, 11, 36].map(bucketForRuns)).toEqual(['0-5', '0-5', '6-10', '6-10', '11+', '11+']);
  });
  it('gives 10, 3 or 0', () => {
    expect(pointsFor('6-10', '6-10')).toBe(10);
    expect(pointsFor('0-5', '6-10')).toBe(3);
    expect(pointsFor('11+', '6-10')).toBe(3);
    expect(pointsFor('0-5', '11+')).toBe(0);
  });
});

describe('300 random matches', () => {
  const matches = Array.from({ length: 300 }, (_, seed) => playMatch(seed));

  it('keep every scorecard internally consistent', () => {
    for (const { state, balls } of matches) {
      balls.forEach((b, i) => expect(b.seq).toBe(i + 1));
      for (const inn of state.innings) {
        const mine = balls.filter((b) => b.innings === inn.number);
        const sum = (list, f) => list.reduce((t, x) => t + f(x), 0);
        expect(inn.runs).toBe(sum(mine, (b) => b.runs));
        expect(inn.runs).toBe(sum(inn.batting, (b) => b.runs) + inn.extras.total);
        expect(inn.runs).toBe(sum(inn.overs, (o) => o.runs));
        expect(inn.runs).toBe(sum(inn.bowling, (b) => b.runs) + inn.extras.bye + inn.extras.legbye);
        expect(inn.wickets).toBe(mine.filter((b) => b.wicket).length);
        expect(inn.legalBalls).toBe(mine.filter((b) => b.legal).length);
        expect(inn.legalBalls).toBe(sum(inn.bowling, (b) => b.balls));
        expect(inn.legalBalls).toBeLessThanOrEqual(120);
        expect(inn.wickets).toBeLessThanOrEqual(10);
        for (const b of inn.bowling) expect(b.balls).toBeLessThanOrEqual(24);
        for (let i = 1; i < inn.overs.length; i += 1) expect(inn.overs[i].bowler).not.toBe(inn.overs[i - 1].bowler);
        const last = mine[mine.length - 1].score;
        expect([last.runs, last.wickets, last.legalBalls]).toEqual([inn.runs, inn.wickets, inn.legalBalls]);
      }
    }
  });

  it('end with a result, and rebuild identically from stored balls', () => {
    for (const { state, balls } of matches) {
      expect(state.result.text).toMatch(/won by|tied/);
      const stored = JSON.parse(JSON.stringify(balls));
      const rebuilt = stored.reduce(applyBall, createGame({ teams: state.teams, oversPerInnings: 20 }));
      expect(JSON.parse(JSON.stringify(rebuilt.innings))).toEqual(JSON.parse(JSON.stringify(state.innings)));
    }
  });

  it('look like T20 cricket', () => {
    const firsts = matches.map((m) => m.state.innings[0].runs);
    const mean = firsts.reduce((a, b) => a + b, 0) / firsts.length;
    expect(mean).toBeGreaterThan(130);
    expect(mean).toBeLessThan(200);
  });
});
