import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { contractClient } from './client.js';

/** An operator creates a match and scores it by hand, over real HTTP and WebSocket. */
let api;
let admin;
let stop;
let base;
const team = (name, letters) => ({ name, players: letters.split('').map((l) => `${l}man Test`) });
const details = { venue: 'Town Ground', oversPerInnings: 1, teams: [team('North Stars', 'ABCD'), team('South Winds', 'EFGH')] };

beforeAll(async () => {
  const { startEmbeddedMongo } = await import('../../src/embeddedMongo.js');
  const mongo = await startEmbeddedMongo();
  Object.assign(process.env, {
    MONGODB_URI: mongo.uri, REDIS_URL: '', TEST_BALL_INTERVAL_MS: '500', JWT_SECRET: 'operator-tests',
    ADMIN_EMAIL: 'admin@example.com', ADMIN_PASSWORD: 'admin-password',
  });
  const { startServer } = await import('../../src/server.js');
  const { Llm } = await import('../../src/ai/llm.js');
  const server = await startServer({ port: 0, llm: new Llm({ providers: [] }), transcriber: { available: true, text: async (audio, type, names) => `${audio} ${type} ${names[0]}` } });
  base = `http://localhost:${server.port}`;
  api = contractClient(`http://localhost:${server.port}`);
  admin = (await api.post('/api/auth/login', { email: 'admin@example.com', password: 'admin-password' })).body.token;
  stop = async () => { await server.close(); await mongo.stop(); };
});
afterAll(() => stop?.());

const create = async (change = {}) => (await api.post('/api/matches', { ...details, ...change }, admin)).body.match;
const start = (id) => api.post(`/api/matches/${id}/start`, { tossWinner: 'NS', decision: 'bat' }, admin);
const get = async (id) => (await api.get(`/api/matches/${id}`)).body.match;
/** Scores a ball for whoever is given; `after` defaults to the latest ball. */
async function score(id, input) {
  const { latestSeq } = await get(id);
  return api.post(`/api/matches/${id}/score`, { after: latestSeq, strikerId: '1-1', nonStrikerId: '1-2', bowlerId: '2-1', ...input }, admin);
}

describe('voice questions', () => {
  const speak = (id, type, body) => fetch(`${base}/api/matches/${id}/voice`, { method: 'POST', headers: { 'content-type': type }, body });
  it('turns a recording into text and refuses anything else', async () => {
    const { id } = await create();
    expect(await (await speak(id, 'audio/webm;codecs=opus', 'sound')).json()).toEqual({ text: 'sound audio/webm;codecs=opus Aman Test' });
    expect((await speak(id, 'application/json', '{"a":1}')).status).toBe(400);
    expect((await speak(id, 'audio/webm', 'x'.repeat(600_000))).status).toBe(413);
  });
});

describe('operator access', () => {
  it('is for admins only', async () => {
    const fan = await api.fan();
    const { id } = await create();
    for (const [path, body] of [['', details], [`/${id}/start`, {}], [`/${id}/score`, {}], [`/${id}/undo`, {}], [`/${id}/end-innings`, {}], [`/${id}/end`, {}]]) {
      expect((await api.post(`/api/matches${path}`, body)).status).toBe(401);
      expect((await api.post(`/api/matches${path}`, body, fan.token)).status).toBe(403);
    }
  });

  it('keeps hand scoring and simulation apart', async () => {
    const { id } = await create();
    expect((await api.post(`/api/matches/${id}/simulate`, {}, admin)).status).toBe(409);
    expect((await api.post('/api/matches/demo/undo', { seq: 1 }, admin)).status).toBe(409);
    expect((await api.post('/api/matches/demo/score', {}, admin)).status).toBe(409);
  });
});

describe('a hand-scored match', () => {
  it('stays empty until the operator scores, then shows exactly what was entered', async () => {
    const made = await create();
    const { id } = made;
    expect(made).toMatchObject({ status: 'upcoming', manual: true, title: 'North Stars v South Winds', latestSeq: 0 });
    expect(made.teams[0].players).toHaveLength(4);
    expect((await score(id, {})).status).toBe(409); // not started

    const edited = await fetchPut(id, { ...details, venue: 'New Ground' });
    expect(edited.body.match.venue).toBe('New Ground');
    expect((await start(id)).body.match).toMatchObject({ status: 'live', toss: 'North Stars won the toss and chose to bat' });
    expect((await fetchPut(id, details)).status).toBe(409);
    await new Promise((r) => { setTimeout(r, 1800); }); // the simulator must leave it alone
    expect((await get(id)).latestSeq).toBe(0);

    const feed = api.feed(`matchId=${id}`);
    await feed.until((f) => f.messages.some((m) => m.type === 'ready'));
    const sent = Date.now();
    expect((await score(id, { runs: 4 })).status).toBe(201);
    await feed.until((f) => f.balls.length === 1);
    expect(Date.now() - sent).toBeLessThan(1000);
    feed.close();
    expect((await get(id)).score).toMatchObject({ runs: 4, wickets: 0, overs: '0.1' });
    expect((await api.get('/api/matches')).body.matches.find((m) => m.id === id).score.runs).toBe(4);
  });

  it('lets the lineups of an upcoming match follow later, even after the toss', async () => {
    const bare = { ...details, teams: details.teams.map((t) => ({ ...t, players: [] })) };
    expect((await api.post('/api/matches', bare, admin)).status).toBe(400); // only when upcoming
    const { id, teams } = (await api.post('/api/matches', { ...bare, upcoming: true }, admin)).body.match;
    expect(teams.map((t) => t.players)).toEqual([[], []]);
    expect((await start(id)).body.match.status).toBe('live');
    expect((await score(id, { runs: 1 })).status).toBe(400); // nobody to face it

    const put = (players, token = admin) => fetchPut(`${id}/players`, { players }, token);
    const names = details.teams.map((t) => t.players);
    const fan = await api.fan();
    expect((await put(names, null)).status).toBe(401);
    expect((await put(names, fan.token)).status).toBe(403);
    for (const wrong of [undefined, [names[0]], [names[0], ['Solo One']], [names[0], ['Ram', 'ram']]]) expect((await put(wrong)).status).toBe(400);
    const saved = (await put(names)).body.match;
    expect(saved.teams[1].players.map((p) => p.name)).toEqual(names[1]);
    expect((await get(id)).teams[0].players).toHaveLength(4); // what a fan is served
    expect((await put(names)).status).toBe(200); // still open for corrections
    expect((await score(id, { runs: 1 })).status).toBe(201);
    expect((await put(names)).status).toBe(409);
  });

  it('cleans list numbers out of matches saved before', async () => {
    const { Match, Ball, InningsSummary } = await import('../../src/models.js');
    const { tidySavedNames } = await import('../../src/services/playerNames.js');
    const { id } = await create();
    await start(id);
    await score(id, { runs: 4 });
    const { squads } = await Match.findById(id).lean();
    squads[0].players[0].name = '1. Aman Test';
    squads[1].players[0].name = '11. Eman Test';
    await Match.updateOne({ _id: id }, { $set: { squads } });
    await Ball.updateOne({ matchId: id }, { $set: { striker: squads[0].players[0], bowler: squads[1].players[0], commentary: { text: 'FOUR! 1. Aman Test beats 11. Eman Test. 4. More to come', source: 'ai' } } });
    await InningsSummary.create({ matchId: id, game: 1, innings: 1, headline: '1. Aman Test shone.', highlights: ['11. Eman Test toiled.'] });
    await tidySavedNames();
    await tidySavedNames(); // nothing left to do
    const [match, ball, summary] = [await Match.findById(id).lean(), await Ball.findOne({ matchId: id }).lean(), await InningsSummary.findOne({ matchId: id }).lean()];
    expect([match.squads[0].players[0].name, match.squads[1].players[0].name]).toEqual(['Aman Test', 'Eman Test']);
    expect(ball).toMatchObject({ seq: 1, runs: 4, striker: { id: '1-1', name: 'Aman Test' }, bowler: { name: 'Eman Test' }, commentary: { text: 'FOUR! Aman Test beats Eman Test. 4. More to come', source: 'ai' } });
    expect(summary).toMatchObject({ headline: 'Aman Test shone.', highlights: ['Eman Test toiled.'] });
  });

  it('announces upcoming matches, soonest first, and lets the time move until the toss', async () => {
    const inHours = (h) => new Date(Date.now() + h * 3600_000).toISOString();
    const post = (startsAt) => api.post('/api/matches', { ...details, startsAt }, admin);
    const [late, soon] = [inHours(48), inHours(24)];
    const later = (await post(late)).body.match;
    const sooner = (await post(soon)).body.match;
    expect(later).toMatchObject({ status: 'upcoming', startsAt: late });
    for (const wrong of ['tomorrow', 5, inHours(-2), inHours(24 * 365 * 3)]) expect((await post(wrong)).status, String(wrong)).toBe(400);
    const upcoming = async () => (await api.get('/api/matches')).body.matches.filter((m) => m.status === 'upcoming').map((m) => m.id);
    let ids = await upcoming();
    expect(ids.slice(0, 2)).toEqual([sooner.id, later.id]); // before any without a time
    await fetchPut(later.id, { ...details, startsAt: inHours(1) });
    ids = await upcoming();
    expect(ids.slice(0, 2)).toEqual([later.id, sooner.id]);
    expect((await fetchPut(sooner.id, details)).body.match.startsAt).toBeNull();
    expect((await start(later.id)).body.match.status).toBe('live');
  });

  it('goes live by itself at its start time, with the toss still to come', async () => {
    const at = (ms) => new Date(Date.now() + ms).toISOString();
    const [due, later, open] = [await create({ startsAt: at(1500) }), await create({ startsAt: at(3600_000) }), await create()];
    expect(due.status).toBe('upcoming');
    const feed = api.feed(`matchId=${due.id}`);
    await feed.until((f) => f.messages.some((m) => m.type === 'match_updated'), 8000);
    expect(await get(due.id)).toMatchObject({ status: 'live', toss: null });
    for (const m of [later, open]) expect((await get(m.id)).status).toBe('upcoming');

    expect((await score(due.id, { runs: 1 })).body.error.code).toBe('NO_TOSS');
    // Delayed: back to upcoming with a new time. Then the operator starts it early.
    expect((await fetchPut(due.id, { ...details, startsAt: at(3600_000) })).body.match.status).toBe('upcoming');
    expect((await start(due.id)).body.match.status).toBe('live');
    expect((await score(due.id, { runs: 1 })).status).toBe(201);
    feed.close();
  });

  it('can end a match that went live before any toss', async () => {
    const { id } = await create({ startsAt: new Date(Date.now() - 1000).toISOString() });
    await expect.poll(async () => (await get(id)).status, { timeout: 8000 }).toBe('live');
    expect((await start(id)).body.match).toMatchObject({ status: 'live', battingFirst: 'NS' }); // the toss can be entered late
    const other = await create({ startsAt: new Date(Date.now() - 1000).toISOString() });
    await expect.poll(async () => (await get(other.id)).status, { timeout: 8000 }).toBe('live');
    expect((await api.post(`/api/matches/${other.id}/end`, {}, admin)).body.match.status).toBe('completed');
    expect((await start(other.id)).status).toBe(409);
  });

  it('scores a double tap once', async () => {
    const { id } = await create();
    await start(id);
    const body = { after: 0, strikerId: '1-1', nonStrikerId: '1-2', bowlerId: '2-1', runs: 1 };
    const codes = await Promise.all([1, 2, 3].map(async () => (await api.post(`/api/matches/${id}/score`, body, admin)).status));
    expect(codes.sort()).toEqual([201, 409, 409]);
    expect((await get(id)).latestSeq).toBe(1);
  });

  it('shows a new batter and bowler as soon as they are chosen', async () => {
    const { id } = await create({ oversPerInnings: 2 });
    const choose = (body, token = admin) => api.post(`/api/matches/${id}/lineup`, body, token);
    expect((await choose({ after: 0 })).status).toBe(409); // not started
    await start(id);
    expect((await choose({ after: 0 }, (await api.fan()).token)).status).toBe(403);
    expect((await choose({ after: 0, strikerId: '1-3' })).status).toBe(200);
    expect((await get(id)).lineup).toMatchObject({ after: 0, strikerId: '1-3', nonStrikerId: null });

    await score(id, { wicket: { kind: 'bowled' } });
    expect((await get(id)).lineup).toBeNull(); // the earlier choice is spent
    const feed = api.feed(`matchId=${id}`);
    await feed.until((f) => f.messages.some((m) => m.type === 'ready'));
    expect((await choose({ after: 1, strikerId: '1-1', nonStrikerId: '1-2' })).status).toBe(400); // already out
    expect((await choose({ after: 0, strikerId: '1-4', nonStrikerId: '1-2' })).status).toBe(409); // late
    expect((await choose({ after: 1, strikerId: '1-4', nonStrikerId: '1-2' })).status).toBe(200);
    const seen = await feed.until((f) => f.messages.find((m) => m.type === 'lineup'));
    expect(seen.lineup).toMatchObject({ after: 1, strikerId: '1-4', nonStrikerId: '1-2' });
    expect(feed.balls).toHaveLength(0);
    feed.close();
    expect((await get(id)).score).toMatchObject({ runs: 0, wickets: 1, overs: '0.1' });
    expect((await api.post(`/api/matches/${id}/ask`, { question: 'who is at the crease?' })).body.answer).toMatch(/Dman Test on 0 off 0/);

    await api.post(`/api/matches/${id}/undo`, { seq: 1 }, admin);
    await score(id, { runs: 0 });
    expect((await get(id)).lineup).toBeNull(); // must not come back when its seq is reused
  });

  it('undoes a ball everywhere, and scores its over and predictions again', async () => {
    const { id } = await create({ oversPerInnings: 2 });
    const fan = await api.fan('Predictor');
    expect((await api.post(`/api/matches/${id}/predictions`, { innings: 1, over: 0, bucket: '0-5' }, fan.token)).status).toBe(409); // off until asked for
    expect((await api.post(`/api/matches/${id}/ask-runs`, { on: true }, admin)).body.match.askRuns).toBe(true);
    expect((await api.post(`/api/matches/${id}/predictions`, { innings: 1, over: 0, bucket: '0-5' }, fan.token)).status).toBe(201);
    await start(id);
    const feed = api.feed(`matchId=${id}`);
    await feed.until((f) => f.messages.some((m) => m.type === 'ready'));
    for (let i = 0; i < 5; i += 1) await score(id, { runs: 0 });
    await score(id, { runs: 6 });
    const points = async () => (await api.get(`/api/matches/${id}/predictions/me`, fan.token)).body.points;
    expect(await points()).toBe(3); // 6 runs: the bucket next door

    expect((await api.post(`/api/matches/${id}/undo`, { seq: 5 }, admin)).status).toBe(409);
    const undone = await api.post(`/api/matches/${id}/undo`, { seq: 6 }, admin);
    expect(undone.body.match).toMatchObject({ latestSeq: 5, score: { runs: 0, overs: '0.5' } });
    expect(await points()).toBe(0);
    await score(id, { runs: 2 });
    expect(await points()).toBe(10);
    await feed.until((f) => f.balls.length === 7);
    expect(feed.messages.find((m) => m.type === 'undo')).toMatchObject({ seq: 6, rev: 1 });
    expect(feed.balls.map((b) => b.seq)).toEqual([1, 2, 3, 4, 5, 6, 6]);
    feed.close();
    const { balls } = (await api.get(`/api/matches/${id}/balls?since=0`)).body;
    expect(balls.map((b) => b.runs)).toEqual([0, 0, 0, 0, 0, 2]);
  });

  it('plays to a result, can take back the winning ball, and summarises', async () => {
    const { id } = await create();
    await start(id);
    for (let i = 0; i < 6; i += 1) await score(id, { runs: 0 });
    const chase = { strikerId: '2-1', nonStrikerId: '2-2', bowlerId: '1-1' };
    const win = await score(id, { ...chase, runs: 1 });
    expect(win.body.match).toMatchObject({ status: 'completed', result: 'South Winds won by 3 wickets' });
    expect((await score(id, chase)).status).toBe(409);
    expect((await api.post(`/api/matches/${id}/ask`, { question: 'who won?' })).body.answer).toMatch(/South Winds won/);
    const back = await api.post(`/api/matches/${id}/undo`, { seq: 7 }, admin);
    expect(back.body.match).toMatchObject({ status: 'live', result: null, latestSeq: 6 });
    expect((await score(id, { ...chase, runs: 0 })).status).toBe(201);
  });

  it('ends an innings early, reopens it, and decides the match on the runs scored', async () => {
    const { id } = await create({ oversPerInnings: 3 });
    const endInnings = async (seq) => api.post(`/api/matches/${id}/end-innings`, { seq }, admin);
    const undo = (seq) => api.post(`/api/matches/${id}/undo`, { seq }, admin);
    const ask = async (body) => (await api.post(`/api/matches/${id}/questions`, body, admin)).body.question;
    const question = async (q) => (await api.get(`/api/matches/${id}/questions`)).body.questions.find((x) => x.id === q.id);
    const wickets = { subject: 'wickets', innings: 1, options: ['0', '1+'] };
    const [now, later] = [await ask({ ...wickets, over: 0 }), await ask({ ...wickets, over: 2 })];
    expect((await endInnings(0)).status).toBe(409); // not started
    await start(id);
    expect((await endInnings(0)).status).toBe(409); // nothing bowled
    const feed = api.feed(`matchId=${id}`);
    await feed.until((f) => f.messages.some((m) => m.type === 'ready'));
    await score(id, { runs: 4 });
    await score(id, { runs: 1 });

    expect((await endInnings(1)).status).toBe(409); // out of date
    const ended = (await endInnings(2)).body.match;
    expect(ended).toMatchObject({ status: 'live', latestSeq: 2, openOver: { innings: 2, over: 0 } });
    expect((await endInnings(2)).status).toBe(409); // already ended
    expect(await question(now)).toMatchObject({ status: 'settled', answer: 0 });
    expect((await question(later)).status).toBe('void');
    await feed.until((f) => f.balls.length === 3); // the last ball again, now ending the innings
    expect(feed.balls.at(-1)).toMatchObject({ seq: 2, runs: 1, inningsComplete: true });

    const reopened = (await undo(2)).body.match;
    expect(reopened).toMatchObject({ latestSeq: 2, score: { innings: 1, runs: 5 }, openOver: { innings: 1, over: 1 } });
    expect((await question(now)).status).toBe('open');
    expect((await question(later)).status).toBe('open');
    expect((await score(id, { runs: 2, strikerId: '1-2', nonStrikerId: '1-1' })).status).toBe(201);
    await endInnings(3);

    const chase = { strikerId: '2-1', nonStrikerId: '2-2', bowlerId: '1-1' };
    const first = await score(id, { ...chase, runs: 3 });
    expect(first.body.match.score).toMatchObject({ innings: 2, target: 8, runsNeeded: 5 });
    const done = (await endInnings(4)).body.match;
    expect(done).toMatchObject({ status: 'completed', result: 'North Stars won by 4 runs', openOver: null });
    expect((await undo(4)).body.match).toMatchObject({ status: 'live', result: null, latestSeq: 4 });
    const { balls } = (await api.get(`/api/matches/${id}/balls?since=0`)).body;
    expect(balls.map((b) => [b.seq, b.runs, Boolean(b.inningsComplete)])).toEqual([[1, 4, false], [2, 1, false], [3, 2, true], [4, 3, false]]);
    feed.close();
  });

  it('stores a retirement and a change of bowler, shows them first, and takes them back with undo', async () => {
    const { id } = await create({ oversPerInnings: 2 });
    await start(id);
    await score(id, { runs: 2 });
    const change = { strikerId: '1-3', bowlerId: '2-2', retired: ['1-1'], changeBowler: true };
    expect((await api.post(`/api/matches/${id}/lineup`, { after: 1, nonStrikerId: '1-2', ...change }, admin)).status).toBe(200);
    expect((await get(id)).lineup).toMatchObject({ retired: ['1-1'], changeBowler: true, strikerId: '1-3', bowlerId: '2-2' });
    expect((await score(id, { ...change, runs: 1 })).status).toBe(201);
    const { balls } = (await api.get(`/api/matches/${id}/balls?since=1`)).body;
    expect(balls[0]).toMatchObject({ retired: [{ id: '1-1', name: 'Aman Test' }], bowler: { id: '2-2' } });
    expect((await api.post(`/api/matches/${id}/undo`, { seq: 2 }, admin)).status).toBe(200);
    expect((await score(id, { runs: 1 })).status).toBe(201); // the first pair and bowler carry on
  });

  it('can be ended without a result, and deleted', async () => {
    const { id } = await create();
    await start(id);
    await score(id, { runs: 1 });
    const ended = await api.post(`/api/matches/${id}/end`, {}, admin);
    expect(ended.body.match).toMatchObject({ status: 'completed', result: 'Match abandoned, no result', openOver: null });
    expect((await score(id, {})).status).toBe(409);
    expect((await call('DELETE', id)).status).toBe(200);
    expect((await api.get(`/api/matches/${id}`)).status).toBe(404);
  });
});

const call = async (method, id, body, token = admin) => {
  const res = await fetch(`${api.base}/api/matches/${id}`, {
    method, headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) }, body: body && JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
};
const fetchPut = (id, body, token) => call('PUT', id, body, token);

describe('predictions the operator adds', () => {
  const ask = (id, body, token = admin) => api.post(`/api/matches/${id}/questions`, { points: 10, ...body }, token);
  const wickets = { subject: 'wickets', innings: 1, over: 0, options: ['0', '1', '2+'] };
  const answer = (id, q, option, token) => api.post(`/api/matches/${id}/questions/${q.id}/answer`, { option }, token);
  const list = async (id, token) => (await api.get(`/api/matches/${id}/questions`, token)).body.questions;
  const board = async (id) => (await api.get(`/api/matches/${id}/leaderboard`)).body.leaderboard;

  it('lets only the operator add, close, answer and remove them', async () => {
    const { id } = await create();
    const fan = await api.fan();
    const { question } = (await ask(id, wickets)).body;
    expect((await ask(id, wickets, fan.token)).status).toBe(403);
    for (const path of ['ask-runs', `questions/${question.id}/close`, `questions/${question.id}/settle`]) {
      expect((await api.post(`/api/matches/${id}/${path}`, {}, fan.token)).status).toBe(403);
    }
    expect((await answer(id, question, 0)).status).toBe(401);
    expect((await ask('demo', wickets)).status).toBe(409);
  });

  it('takes any answers the operator types, unless two could both be right', async () => {
    const { id } = await create();
    for (const options of [['0'], ['', ''], ['0-5', '5+'], ['5+', '0-5'], ['0+', '1+'], ['0', 'lots'], ['0', '0'], ['0', '3-1', '4+'], Array.from({ length: 11 }, (_, i) => `${i}`)]) {
      expect((await ask(id, { ...wickets, options })).status, options.join()).toBe(400);
    }
    for (const options of [['1', '2+'], ['0', '3'], ['11+', '6-10', '0-5'], Array.from({ length: 10 }, (_, i) => `${i}`)]) {
      const res = await ask(id, { ...wickets, options });
      expect(res.status, options.join()).toBe(201);
      expect(res.body.question.options).toEqual(options);
    }
    expect((await ask(id, { ...wickets, over: 1 })).status).toBe(400); // a one-over match
    expect((await ask(id, { subject: 'custom', text: ' ', options: ['Yes', 'No'] })).status).toBe(400);
    expect((await ask(id, { ...wickets, points: 5000 })).status).toBe(400);
  });

  it('locks when the over starts, scores itself, and follows an undo', async () => {
    const { id } = await create({ oversPerInnings: 2 });
    const [a, b] = [await api.fan('Right'), await api.fan('Wrong')];
    const { question } = (await ask(id, { ...wickets, points: 20 })).body;
    const later = (await ask(id, { ...wickets, subject: 'sixes', over: 1 })).body.question;
    expect((await answer(id, question, 1, a.token)).status).toBe(201);
    expect((await answer(id, question, 0, a.token)).status).toBe(409); // one each
    expect((await answer(id, question, 0, b.token)).status).toBe(201);
    expect((await answer(id, question, 9, b.token)).status).toBe(400);
    await start(id);
    const feed = api.feed(`matchId=${id}`);
    await feed.until((f) => f.messages.some((m) => m.type === 'ready'));
    await score(id, { wicket: { kind: 'bowled' } });
    const late = await api.fan('Late');
    expect((await answer(id, question, 1, late.token)).status).toBe(409);
    expect((await answer(id, later, 0, late.token)).status).toBe(201);
    expect((await ask(id, wickets)).status).toBe(409);

    const next = { strikerId: '1-3', nonStrikerId: '1-2' };
    for (let i = 0; i < 5; i += 1) await score(id, next);
    expect((await list(id, a.token)).find((q) => q.id === question.id)).toMatchObject({ status: 'settled', answer: 1, result: 1, mine: { option: 1, points: 20 } });
    expect((await board(id)).map((r) => [r.name, r.points, r.correct])).toEqual([['Right', 20, 1], ['Wrong', 0, 0]]);
    expect((await api.get(`/api/matches/${id}/predictions/me`, a.token)).body.points).toBe(20);
    await feed.until((f) => f.messages.some((m) => m.type === 'question' && m.question.status === 'settled'));
    feed.close();

    await api.post(`/api/matches/${id}/undo`, { seq: 6 }, admin);
    expect(await board(id)).toEqual([]);
    await score(id, { ...next, wicket: { kind: 'bowled' } });
    expect((await board(id)).map((r) => [r.name, r.points])).toEqual([['Right', 0], ['Wrong', 0]]); // now 2 wickets
    // One more wicket ends the innings, so the sixes are counted for the over as far as it went.
    await score(id, { strikerId: '1-2', nonStrikerId: '1-4', bowlerId: '2-2', wicket: { kind: 'bowled' } });
    expect((await list(id, late.token)).find((q) => q.id === later.id)).toMatchObject({ status: 'settled', result: 0, mine: { points: 10 } });
  });

  it('gives nobody points when no answer matches, and scores it again after an undo', async () => {
    const { id } = await create({ oversPerInnings: 2 });
    const fan = await api.fan();
    const { question } = (await ask(id, { subject: 'runs', innings: 1, over: 0, options: ['12+', '3'] })).body;
    await answer(id, question, 1, fan.token);
    await start(id);
    for (let i = 0; i < 6; i += 1) await score(id, {});
    const mine = async () => (await list(id, fan.token))[0];
    expect(await mine()).toMatchObject({ status: 'settled', answer: null, result: 0, mine: { status: 'scored', points: 0 } });
    await api.post(`/api/matches/${id}/undo`, { seq: 6 }, admin);
    await score(id, { runs: 3 });
    expect(await mine()).toMatchObject({ status: 'settled', answer: 1, result: 3, mine: { status: 'scored', points: 10 } });
  });

  it('cancels a question about an over that is never bowled', async () => {
    const { id } = await create({ oversPerInnings: 3 });
    const fan = await api.fan();
    const { question } = (await ask(id, { ...wickets, over: 2 })).body;
    await answer(id, question, 0, fan.token);
    await start(id);
    for (const strikerId of ['1-1', '1-3', '1-4']) await score(id, { strikerId, wicket: { kind: 'bowled' } });
    expect((await list(id, fan.token))[0]).toMatchObject({ status: 'void', mine: { status: 'void', points: 0 } });
    await api.post(`/api/matches/${id}/undo`, { seq: 3 }, admin);
    expect((await list(id, fan.token))[0]).toMatchObject({ status: 'open', mine: { status: 'pending' } });
  });

  it('takes the operator\'s own question, and lets them correct the answer', async () => {
    const { id } = await create();
    const [a, b] = [await api.fan('Ann'), await api.fan('Bob')];
    const { question } = (await ask(id, { subject: 'custom', text: 'Who will win?', options: ['North', 'South'] })).body;
    await answer(id, question, 0, a.token);
    expect((await api.post(`/api/matches/${id}/questions/${question.id}/close`, {}, admin)).body.question.closed).toBe(true);
    expect((await answer(id, question, 1, b.token)).status).toBe(409);
    const settle = (option) => api.post(`/api/matches/${id}/questions/${question.id}/settle`, { option }, admin);
    expect((await settle(1)).status).toBe(200);
    expect((await board(id))[0]).toMatchObject({ name: 'Ann', points: 0 });
    await settle(0);
    expect((await board(id))[0]).toMatchObject({ name: 'Ann', points: 10 });
    const remove = (q) => fetch(`${api.base}/api/matches/${id}/questions/${q.id}`, { method: 'DELETE', headers: { authorization: `Bearer ${admin}` } });
    expect((await remove(question)).status).toBe(409); // points are out
    const spare = (await ask(id, wickets)).body.question;
    expect((await remove(spare)).status).toBe(200);
    expect((await list(id)).map((q) => q.id)).toEqual([question.id]);
  });
});

describe('a crowded leaderboard', () => {
  it('still shows a fan who has only just scored', async () => {
    const { id } = await create();
    const { Prediction } = await import('../../src/models.js');
    const { default: mongoose } = await import('mongoose');
    const row = (points) => ({ matchId: id, game: 1, innings: 1, over: 0, bucket: '0-5', status: 'scored', points, name: 'Fan', user: new mongoose.Types.ObjectId() });
    const last = row(0);
    await Prediction.insertMany([...Array.from({ length: 60 }, () => row(10)), last]);
    const { leaderboard } = (await api.get(`/api/matches/${id}/leaderboard`)).body;
    expect(leaderboard).toHaveLength(61);
    expect(leaderboard.at(-1)).toMatchObject({ rank: 61, userId: String(last.user), points: 0 });
  });
});
