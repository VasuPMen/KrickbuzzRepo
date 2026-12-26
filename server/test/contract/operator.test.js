import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { contractClient } from './client.js';

/** An operator creates a match and scores it by hand, over real HTTP and WebSocket. */
let api;
let admin;
let stop;
const team = (name, letters) => ({ name, players: letters.split('').map((l) => `${l}man Test`) });
const details = { venue: 'Town Ground', oversPerInnings: 1, teams: [team('North Stars', 'ABCD'), team('South Winds', 'EFGH')] };

beforeAll(async () => {
  const { startEmbeddedMongo } = await import('../../src/embeddedMongo.js');
  const mongo = await startEmbeddedMongo();
  Object.assign(process.env, {
    MONGODB_URI: mongo.uri, REDIS_URL: '', BALL_INTERVAL_MS: '500', JWT_SECRET: 'operator-tests',
    ADMIN_EMAIL: 'admin@example.com', ADMIN_PASSWORD: 'admin-password',
  });
  const { startServer } = await import('../../src/server.js');
  const { Llm } = await import('../../src/ai/llm.js');
  const server = await startServer({ port: 0, llm: new Llm({ providers: [] }) });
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

describe('operator access', () => {
  it('is for admins only', async () => {
    const fan = await api.fan();
    const { id } = await create();
    for (const [path, body] of [['', details], [`/${id}/start`, {}], [`/${id}/score`, {}], [`/${id}/undo`, {}], [`/${id}/end`, {}]]) {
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

const call = async (method, id, body) => {
  const res = await fetch(`${api.base}/api/matches/${id}`, {
    method, headers: { 'content-type': 'application/json', authorization: `Bearer ${admin}` }, body: body && JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
};
const fetchPut = (id, body) => call('PUT', id, body);
