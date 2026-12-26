import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applyBall, bucketForRuns, createGame, pointsFor } from '@krikbuzz/shared';
import { contractClient, until } from './client.js';

/**
 * The hackathon contract, over real HTTP and WebSocket.
 *   npm run test:contract                                a private server with fast balls
 *   TARGET_URL=https://your-app npm run test:contract      the same checks against a live link
 */
const LIVE = process.env.TARGET_URL?.replace(/\/$/, '');
let api;
let stop = async () => {};
let base = LIVE;
let admin = null;

beforeAll(async () => {
  if (LIVE) {
    console.log(`testing the live link ${LIVE}`);
    api = contractClient(LIVE);
    if (process.env.ADMIN_EMAIL) {
      admin = (await api.post('/api/auth/login', { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD })).body.token;
    }
    return;
  }
  const { startEmbeddedMongo } = await import('../../src/embeddedMongo.js');
  const mongo = await startEmbeddedMongo();
  Object.assign(process.env, {
    MONGODB_URI: mongo.uri, REDIS_URL: '', TEST_BALL_INTERVAL_MS: '250', JWT_SECRET: 'contract-tests',
    ADMIN_EMAIL: 'admin@example.com', ADMIN_PASSWORD: 'admin-password',
  });
  const { startServer } = await import('../../src/server.js');
  const { Llm } = await import('../../src/ai/llm.js');
  const server = await startServer({ port: 0, llm: new Llm({ providers: [] }) });
  base = `http://localhost:${server.port}`;
  api = contractClient(base);
  admin = (await api.post('/api/auth/login', { email: 'admin@example.com', password: 'admin-password' })).body.token;
  stop = async () => { await server.close(); await mongo.stop(); };
});
afterAll(() => stop());

describe('health and auth', () => {
  it('GET /api/health', async () => {
    expect(await api.get('/api/health')).toMatchObject({ status: 200, body: { status: 'ok' } });
  });

  it('signs up, logs in, and never returns a password', async () => {
    const fan = await api.fan('Asha');
    expect(fan.status).toBe(201);
    expect(fan.token).toBeTruthy();
    expect(fan.user).toMatchObject({ name: 'Asha', email: fan.email, role: 'fan' });
    const login = await api.post('/api/auth/login', { email: fan.email.toUpperCase(), password: 'correct-horse' });
    expect(login.status).toBe(200);
    expect(login.body.user.id).toBe(fan.user.id);
    expect(JSON.stringify(login.body)).not.toMatch(/hash|scrypt|correct-horse/i);
  });

  it('refuses bad credentials, duplicates and bad input', async () => {
    const fan = await api.fan();
    expect((await api.post('/api/auth/login', { email: fan.email, password: 'wrong-password' })).status).toBe(401);
    expect((await api.post('/api/auth/login', { email: { $gt: '' }, password: { $gt: '' } })).status).toBe(400);
    expect((await api.post('/api/auth/signup', { email: fan.email, password: 'correct-horse', name: 'Again' })).status).toBe(409);
    expect((await api.post('/api/auth/signup', { email: 'nope', password: 'correct-horse', name: 'X' })).status).toBe(400);
    expect((await api.post('/api/auth/signup', { email: 'a@example.com', password: '123', name: 'X' })).status).toBe(400);
  });

  it('refuses an abusive name', async () => {
    const res = await api.post('/api/auth/signup', { email: `name-${Date.now()}@example.com`, password: 'secret-pass', name: 'KingChutiya' });
    expect(res.status).toBe(422);
    expect(res.body.error.message).toMatch(/Choose another/);
  });

  it('ends the session on logout, for that login only', async () => {
    const fan = await api.fan('Leaver');
    const other = (await api.post('/api/auth/login', { email: fan.email, password: 'correct-horse' })).body.token;
    expect((await api.post('/api/auth/logout', {}, fan.token)).status).toBe(200);
    expect((await api.get('/api/auth/me', fan.token)).status).toBe(401);
    expect((await api.get('/api/auth/me', other)).status).toBe(200);
  });

  it('keeps the token of the web client in a cookie that scripts and other sites cannot use', async () => {
    const web = (method, path, body, headers = {}) => fetch(`${base}${path}`, { method, headers: { 'content-type': 'application/json', 'x-requested-with': 'krikbuzz', ...headers }, body: body && JSON.stringify(body) });
    const form = { email: `web-${Date.now()}-${Math.random()}@example.com`, password: 'Password123', name: 'Web Fan' };
    expect((await web('POST', '/api/auth/signup', form)).status).toBe(400); // too common
    const res = await web('POST', '/api/auth/signup', { ...form, password: 'mango river 42' });
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ user: expect.objectContaining({ name: 'Web Fan', role: 'fan' }) });
    const set = res.headers.get('set-cookie');
    expect(set).toMatch(/HttpOnly/);
    expect(set).toMatch(/SameSite=Strict/);
    if (LIVE) expect(set).toMatch(/^__Host-.*Secure/);
    const cookie = set.split(';')[0];
    expect((await web('GET', '/api/auth/me', null, { cookie })).status).toBe(200);
    const place = { innings: 1, over: -1, bucket: '0-5' };
    expect((await web('POST', '/api/matches/demo/predictions', place, { cookie })).status).toBe(400); // logged in, bad over
    expect((await web('POST', '/api/matches/demo/predictions', place, { cookie, 'x-requested-with': '' })).status).toBe(401); // forged from elsewhere
    await web('POST', '/api/auth/logout', {}, { cookie });
    expect((await web('GET', '/api/auth/me', null, { cookie })).status).toBe(401);
  });

  it('stops password guessing, without holding up anyone else', async () => {
    const [victim, other] = [await api.fan('Target'), await api.fan('Bystander')];
    const login = (fan, password) => api.post('/api/auth/login', { email: fan.email, password });
    const codes = (await Promise.all(Array.from({ length: 12 }, () => login(victim, 'wrong-guess')))).map((r) => r.status);
    expect(codes.filter((c) => c === 401)).toHaveLength(10);
    expect(codes.filter((c) => c === 429)).toHaveLength(2);
    expect((await login(victim, 'correct-horse')).status).toBe(429);
    for (let i = 0; i < 12; i += 1) expect((await login(other, 'correct-horse')).status).toBe(200);
  });

  it('ignores a role sent by the client', async () => {
    const email = `sneaky-${Date.now()}@example.com`;
    const res = await api.post('/api/auth/signup', { email, password: 'correct-horse', name: 'Sneaky', role: 'admin' });
    expect(res.body.user.role).toBe('fan');
    expect((await api.post('/api/matches/demo/simulate', {}, res.body.token)).status).toBe(403);
  });

  it('keeps simulate for admins', async () => {
    const fan = await api.fan();
    expect((await api.post('/api/matches/demo/simulate', {})).status).toBe(401);
    expect((await api.post('/api/matches/demo/simulate', {}, 'not-a-token')).status).toBe(401);
    expect((await api.post('/api/matches/demo/simulate', {}, fan.token)).status).toBe(403);
    if (admin) expect((await api.post('/api/matches/demo/simulate', {}, admin)).status).toBe(200);
  });
});

describe('matches and balls', () => {
  it('lists the demo match, live', async () => {
    const { status, body } = await api.get('/api/matches');
    expect(status).toBe(200);
    expect(body.matches.find((m) => m.id === 'demo')).toMatchObject({ status: 'live' });
  });

  it('returns every ball after seq, in order and without gaps', async () => {
    await until(async () => (await api.get('/api/matches/demo')).body.match.latestSeq > 8);
    const { match } = (await api.get('/api/matches/demo')).body;
    const since = match.latestSeq - 5;
    const { balls } = (await api.get(`/api/matches/demo/balls?since=${since}`)).body;
    expect(balls.length).toBeGreaterThanOrEqual(5);
    balls.forEach((b, i) => expect(b.seq).toBe(since + 1 + i));
    expect((await api.get('/api/matches/demo/balls?since=abc')).status).toBe(400);
    expect((await api.get('/api/matches/nope/balls?since=0')).status).toBe(404);
  });

  it('shows a scorecard that equals its balls added up', async () => {
    // Balls keep coming, so compare at a moment when both answers describe the same one.
    await until(async () => {
      const { match } = (await api.get('/api/matches/demo')).body;
      const { balls } = (await api.get(`/api/matches/demo/balls?since=${match.gameStartSeq - 1}`)).body;
      const mine = balls.filter((b) => b.seq <= match.latestSeq);
      const inn = mine.filter((b) => b.innings === match.score.innings);
      const legal = inn.filter((b) => b.legal).length;
      expect(match.score.runs).toBe(inn.reduce((t, b) => t + b.runs, 0));
      expect(match.score.wickets).toBe(inn.filter((b) => b.wicket).length);
      expect(match.score.overs).toBe(`${Math.floor(legal / 6)}.${legal % 6}`);
      expect(match.score.runRate).toBeCloseTo(legal ? (match.score.runs * 6) / legal : 0, 1);
      const rebuilt = mine.reduce(applyBall, createGame({ teams: match.teams, oversPerInnings: match.oversPerInnings, game: match.game }));
      expect(rebuilt.innings.at(-1).runs).toBe(match.score.runs);
      return true;
    });
  });
});

describe('websocket', () => {
  it('delivers every ball once, in order, within a second and never more than 3 s apart', async () => {
    const feed = api.feed();
    const arrivals = [];
    feed.ws.on('message', (raw) => { if (JSON.parse(raw).type === 'ball') arrivals.push(Date.now()); });
    await feed.until((f) => f.balls.length >= 5);
    feed.close();
    feed.balls.forEach((b, i) => {
      expect(b.seq).toBe(feed.balls[0].seq + i);
      if (!LIVE) expect(arrivals[i] - Date.parse(b.ts)).toBeLessThan(1000);
      if (i) expect(arrivals[i] - arrivals[i - 1]).toBeLessThan(3000);
    });
  });

  it('gives a reconnecting fan every missed ball before the live ones', async () => {
    const first = api.feed();
    await first.until((f) => f.balls.length >= 2);
    const last = first.balls.at(-1).seq;
    first.close();
    await until(async () => (await api.get('/api/matches/demo')).body.match.latestSeq >= last + 3);
    const second = api.feed(`matchId=demo&since=${last}`);
    await second.until((f) => f.balls.length >= 6);
    second.close();
    second.balls.forEach((b, i) => expect(b.seq).toBe(last + 1 + i));
  });

  it('replays from the very beginning', async () => {
    if (LIVE) return; // could be days of cricket
    const feed = api.feed('matchId=demo&since=0');
    await feed.until((f) => f.messages.some((m) => m.type === 'ready') && f.balls.length > 5);
    feed.close();
    feed.balls.forEach((b, i) => expect(b.seq).toBe(i + 1));
  });

  it('closes on an unknown match', async () => {
    const feed = api.feed('matchId=nope');
    await feed.until((f) => f.messages.length > 0);
    expect(feed.messages[0]).toMatchObject({ type: 'error', error: { code: 'MATCH_NOT_FOUND' } });
    feed.close();
    if (LIVE) return; // a hosting proxy may swallow the close code
    await feed.until((f) => f.closeCode !== null);
    expect(feed.closeCode).toBe(4404);
  });
});

describe('predictions', () => {
  const openOver = async () => (await api.get('/api/matches/demo')).body.match.openOver;
  const place = (body, token) => api.post('/api/matches/demo/predictions', body, token);

  it('needs a login and a valid bucket', async () => {
    const fan = await api.fan();
    const open = await openOver();
    expect((await place({ ...open, bucket: '0-5' })).status).toBe(401);
    expect((await place({ ...open, bucket: '7-9' }, fan.token)).status).toBe(400);
    expect((await place({ innings: 1, over: -1, bucket: '0-5' }, fan.token)).status).toBe(400);
  });

  it('takes one per fan per over, even when they are sent together', async () => {
    const fan = await api.fan();
    const statuses = await until(async () => {
      const { innings, over } = await openOver();
      const all = await Promise.all(['0-5', '6-10', '11+', '6-10'].map((bucket) => place({ innings, over, bucket }, fan.token)));
      const codes = all.map((r) => r.status).sort();
      return codes[0] === 201 ? codes : null; // the over can start under us: try the next one
    });
    expect(statuses).toEqual([201, 409, 409, 409]);
  });

  it('locks the over once it starts', async () => {
    const fan = await api.fan();
    const feed = api.feed();
    await feed.until((f) => f.balls.length >= 1);
    const { innings, over } = feed.balls.at(-1);
    feed.close();
    const res = await place({ innings, over, bucket: '0-5' }, fan.token);
    expect(res.status).toBe(409);
  });

  it('scores 10, 3 and 0 after the over and updates the leaderboard', async () => {
    const buckets = ['0-5', '6-10', '11+'];
    const fans = await Promise.all(buckets.map((b) => api.fan(`Bucket ${b}`)));
    const feed = api.feed();
    const placed = await until(async () => {
      const { game, innings, over } = await openOver();
      const all = await Promise.all(fans.map((f, i) => place({ innings, over, bucket: buckets[i] }, f.token)));
      return all.every((r) => r.status === 201) && { game, innings, over };
    });
    const inOver = (b) => b.game === placed.game && b.innings === placed.innings && b.over === placed.over;
    const finished = await until(() => {
      const end = feed.balls.find((b) => inOver(b) && (b.overComplete || b.inningsComplete));
      if (end) return feed.balls.filter(inOver);
      // The innings can end before this over is bowled; then there is nothing to score.
      return feed.balls.some((b) => b.game === placed.game && b.innings === placed.innings && b.inningsComplete) && [];
    }, 60_000);
    feed.close();
    if (!finished.length) return;
    const actual = bucketForRuns(finished.reduce((t, b) => t + b.runs, 0));

    for (const [i, fan] of fans.entries()) {
      const mine = await until(async () => {
        const { predictions } = (await api.get('/api/matches/demo/predictions/me', fan.token)).body;
        return predictions[0].status === 'scored' && predictions[0];
      });
      expect(mine.points).toBe(pointsFor(buckets[i], actual));
    }
    const { leaderboard } = (await api.get('/api/matches/demo/leaderboard')).body;
    const winner = fans[buckets.indexOf(actual)];
    const row = leaderboard.find((r) => r.userId === winner.user.id);
    if (!LIVE || leaderboard.length < 1000) expect(row).toMatchObject({ points: 10, correct: 1 });
    expect(JSON.stringify(leaderboard)).not.toContain('@');
  });
});

describe('chat', () => {
  const say = (text, token) => api.post('/api/matches/demo/chat', { text }, token);

  it('delivers a message to other fans in real time', async () => {
    const fan = await api.fan('Chatty');
    const feed = api.feed();
    await feed.until((f) => f.messages.length > 0);
    const text = `What an over! ${Date.now()}`;
    expect((await say(text, fan.token)).status).toBe(201);
    const event = await feed.until((f) => f.messages.find((m) => m.type === 'chat' && m.message.text === text));
    feed.close();
    expect(event.message).toMatchObject({ name: 'Chatty' });
    const { messages } = (await api.get('/api/matches/demo/chat')).body;
    expect(messages.some((m) => m.text === text)).toBe(true);
  });

  it('needs a login and some text', async () => {
    const fan = await api.fan();
    expect((await say('hi')).status).toBe(401);
    expect((await say('   ', fan.token)).status).toBe(400);
    expect((await say('x'.repeat(301), fan.token)).status).toBe(400);
  });

  it('blocks abuse with 422 and does not store it', async () => {
    const fan = await api.fan();
    expect((await say('you are a fucking idiot', fan.token)).status).toBe(422);
    const { messages } = (await api.get('/api/matches/demo/chat')).body;
    expect(messages.some((m) => m.userId === fan.user.id)).toBe(false);
  });

  it('allows 5 messages in 10 seconds, then 429', async () => {
    const fan = await api.fan();
    const codes = [];
    for (let i = 0; i < 6; i += 1) codes.push((await say(`Come on! ${i}`, fan.token)).status);
    expect(codes).toEqual([201, 201, 201, 201, 201, 429]);
  });
});

describe('AI', () => {
  it('writes one line for every ball, after the ball', async () => {
    const feed = api.feed();
    const line = await feed.until((f) => f.messages.find((m) => m.type === 'commentary' && f.balls.some((b) => b.seq === m.seq)));
    feed.close();
    expect(line.text.length).toBeGreaterThan(5);
    expect(line.text).not.toContain('\n');
    expect(feed.balls[0].commentary).toBeNull();
  });

  it('answers from the scorecard and refuses the rest', async () => {
    const ask = (question) => api.post('/api/matches/demo/ask', { question });
    const { match } = (await api.get('/api/matches/demo')).body;
    const { balls } = (await api.get(`/api/matches/demo/balls?since=${match.gameStartSeq - 1}`)).body;
    const res = await ask('Who is the top scorer?');
    expect(res.status).toBe(200);
    expect(balls.some((b) => res.body.answer.includes(b.striker.name))).toBe(true);
    expect((await ask('What will the weather be tomorrow in Paris?')).body.answer).toMatch(/can't answer/i);
    expect((await ask('')).status).toBe(400);
  });
});

describe.skipIf(LIVE)('history limit', () => {
  it('removes only the oldest balls, and only of that match', async () => {
    const { Ball } = await import('../../src/models.js');
    const { ballStore } = await import('../../src/services/ballStore.js');
    const rows = (matchId) => Array.from({ length: 30 }, (_, i) => ({ matchId, seq: i + 1 }));
    await Ball.collection.insertMany([...rows('old-a'), ...rows('old-b')]);
    expect(await ballStore.prune('old-a', 30, 0)).toBe(0);
    expect(await ballStore.prune('old-a', 30, 30)).toBe(0);
    expect(await ballStore.prune('old-a', 30, 10)).toBe(20);
    expect((await ballStore.ballsSince('old-a', 0, 100)).map((b) => b.seq)).toEqual([21, 22, 23, 24, 25, 26, 27, 28, 29, 30]);
    expect(await ballStore.ballsSince('old-b', 0, 100)).toHaveLength(30);
  });
});
