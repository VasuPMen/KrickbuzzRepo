import { describe, expect, it } from 'vitest';
import { playMatch } from '../../server/test/helpers.js';
import { TEAMS } from '../../server/src/engine/teams.js';
import { initialMatch, matchReducer, resumable } from '../src/lib/matchReducer.js';

const { state: finished, balls } = playMatch(5);
const match = { id: 'demo', teams: [TEAMS.MUM, TEAMS.CHE], oversPerInnings: 20, game: 1, gameStartSeq: 1, latestSeq: balls.length, status: 'live' };
const loaded = matchReducer(initialMatch, { type: 'loaded', match });

describe('client scorecard', () => {
  it('matches the server however the balls are batched', () => {
    let s = loaded;
    for (let i = 0; i < balls.length; i += 17) s = matchReducer(s, { type: 'balls', balls: balls.slice(i, i + 17) });
    expect(s.game.innings).toEqual(finished.innings);
    expect(s.balls).toHaveLength(balls.length);
  });

  it('ignores balls it already has', () => {
    const s = matchReducer(loaded, { type: 'balls', balls: balls.slice(0, 10) });
    expect(matchReducer(s, { type: 'balls', balls: balls.slice(0, 10) }).game.innings[0].runs).toBe(s.game.innings[0].runs);
  });

  it('starts a clean card when the next game begins', () => {
    const s = matchReducer(loaded, { type: 'balls', balls });
    const next = { ...balls[0], game: 2, seq: balls.length + 1 };
    const after = matchReducer(s, { type: 'balls', balls: [next] });
    expect(after.balls).toEqual([next]);
    expect(after.game.innings[0].runs).toBe(next.runs);
  });

  it('lets an AI line replace the built-in one, but never the reverse', () => {
    const say = (s, text, source) => matchReducer(s, { type: 'commentary', lines: [{ seq: 2, commentary: { text, source } }] });
    const first = say(matchReducer(loaded, { type: 'balls', balls: balls.slice(0, 3) }), 'quick', 'built-in');
    const better = say(first, 'lively', 'ai');
    expect([first, better, say(better, 'quick', 'built-in')].map((s) => s.balls[1].commentary.text)).toEqual(['quick', 'lively', 'lively']);
  });

  it('attaches commentary that arrives after its ball', () => {
    const s = matchReducer(loaded, { type: 'balls', balls: balls.slice(0, 3) });
    const after = matchReducer(s, { type: 'commentary', lines: [{ seq: 2, commentary: { text: 'hello', source: 'ai' } }] });
    expect(after.balls[1].commentary.text).toBe('hello');
    expect(after.balls[0].commentary).toBeUndefined();
  });

  it('only resumes a saved card if that game is still on', () => {
    const saved = { match, balls: balls.slice(0, 20) };
    expect(resumable(saved, match)).toBe(true);
    expect(resumable(saved, { ...match, gameStartSeq: 300, latestSeq: 320 })).toBe(false);
    expect(resumable(saved, { ...match, latestSeq: 5 })).toBe(false);
    expect(resumable(null, match)).toBe(false);
  });

  it('takes back a ball, then accepts its replacement under the same seq', () => {
    const before = matchReducer(loaded, { type: 'balls', balls: balls.slice(0, 9) });
    const full = matchReducer(before, { type: 'balls', balls: balls.slice(9, 10) });
    const undone = matchReducer(full, { type: 'undo', seq: 10 });
    expect(undone.lastSeq).toBe(9);
    expect(undone.game.innings).toEqual(before.game.innings);
    expect(matchReducer(undone, { type: 'balls', balls: balls.slice(9, 10) }).game.innings).toEqual(full.game.innings);
    expect(matchReducer(full, { type: 'undo', seq: 11 })).toBe(full);
    const none = matchReducer(matchReducer(loaded, { type: 'balls', balls: balls.slice(0, 1) }), { type: 'undo', seq: 1 });
    expect(none).toMatchObject({ lastSeq: 0, balls: [] });
  });

  it('does not resume a saved card from before an undo', () => {
    expect(resumable({ match, balls: balls.slice(0, 20) }, { ...match, rev: 1 })).toBe(false);
  });
});
