import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { startEmbeddedMongo } from '../../src/embeddedMongo.js';
import { contractClient, until } from './client.js';

/**
 * Two real server processes sharing MongoDB and pub/sub. Set REDIS_TEST_URL to use a real Redis;
 * otherwise a tiny server here speaks just enough of the Redis protocol to relay messages.
 */
function pubsubServer() {
  const subscribers = new Set();
  const bulk = (s) => `$${Buffer.byteLength(s)}\r\n${s}\r\n`;
  const server = createServer((socket) => {
    let buffer = Buffer.alloc(0);
    socket.on('error', () => {});
    socket.on('close', () => subscribers.delete(socket));
    socket.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      for (;;) {
        const parsed = readCommand(buffer);
        if (!parsed) return;
        buffer = buffer.subarray(parsed.end);
        const [name, ...args] = parsed.args;
        switch (name.toUpperCase()) {
          case 'INFO': socket.write(bulk('redis_version:7.0.0\r\nloading:0\r\n')); break;
          case 'SUBSCRIBE':
            subscribers.add(socket);
            socket.write(`*3\r\n${bulk('subscribe')}${bulk(args[0])}:1\r\n`);
            break;
          case 'PUBLISH':
            for (const s of subscribers) s.write(`*3\r\n${bulk('message')}${bulk(args[0])}${bulk(args[1])}`);
            socket.write(`:${subscribers.size}\r\n`);
            break;
          case 'PING': case 'CLIENT': socket.write('+OK\r\n'); break;
          default: socket.write(`-ERR unknown command '${name}'\r\n`);
        }
      }
    });
  });
  return new Promise((resolve) => { server.listen(0, () => resolve(server)); });
}

function readCommand(buffer) {
  const line = (from) => {
    const i = buffer.indexOf('\r\n', from);
    return i < 0 ? null : { text: buffer.toString('utf8', from, i), next: i + 2 };
  };
  const head = line(0);
  if (!head) return null;
  let at = head.next;
  const args = [];
  for (let i = 0; i < Number(head.text.slice(1)); i += 1) {
    const size = line(at);
    if (!size) return null;
    const length = Number(size.text.slice(1));
    if (buffer.length < size.next + length + 2) return null;
    args.push(buffer.toString('utf8', size.next, size.next + length));
    at = size.next + length + 2;
  }
  return { args, end: at };
}

let mongo;
let redis;
const servers = [];

async function startInstance() {
  const child = spawn(process.execPath, [fileURLToPath(new URL('../../src/index.js', import.meta.url))], {
    env: {
      ...process.env, PORT: '0', MONGODB_URI: mongo.uri, JWT_SECRET: 'two-instances', TEST_BALL_INTERVAL_MS: '300', LEASE_MS: '1500',
      REDIS_URL: process.env.REDIS_TEST_URL || `redis://127.0.0.1:${redis.address().port}`,
      GROQ_API_KEY: '', GEMINI_API_KEY: '', OPENROUTER_API_KEY: '', LLM_BASE_URL: '',
    },
  });
  const instance = { child, log: '' };
  child.stdout.on('data', (d) => { instance.log += d; });
  child.stderr.on('data', (d) => { instance.log += d; });
  servers.push(instance);
  const url = await until(() => {
    if (child.exitCode !== null) throw new Error(`server exited:\n${instance.log}`);
    return instance.log.match(/http:\/\/localhost:\d+/)?.[0];
  }, 60_000);
  return { ...instance, instance, api: contractClient(url) };
}

beforeAll(async () => {
  [mongo, redis] = await Promise.all([startEmbeddedMongo(), pubsubServer()]);
});
afterAll(async () => {
  for (const { child } of servers) child.kill('SIGKILL');
  redis.close();
  await mongo.stop();
});

it('fans on both instances get the same balls, chat crosses over, and a dead bowler is replaced', async () => {
  const a = await startInstance();
  const b = await startInstance();
  expect(a.instance.log).toContain('bowling demo');
  expect(b.instance.log).not.toContain('bowling demo');
  expect(b.instance.log).toContain('Redis pub/sub connected');

  const onA = a.api.feed();
  const onB = b.api.feed();
  await until(() => onA.balls.length >= 6 && onB.balls.length >= 6);
  const arrival = (feed) => new Map(feed.balls.map((x) => [x.seq, x]));
  const shared = [...arrival(onA).keys()].filter((s) => arrival(onB).has(s));
  expect(shared.length).toBeGreaterThanOrEqual(5);

  const fan = await a.api.fan('Crosser');
  await a.api.post('/api/matches/demo/chat', { text: 'hello from A' }, fan.token);
  await onB.until((f) => f.messages.some((m) => m.type === 'chat' && m.message.text === 'hello from A'));

  // Pull the plug on the instance that is bowling: no goodbye, no lease handed back.
  const before = onB.balls.at(-1).seq;
  a.child.kill('SIGKILL');
  await onB.until((f) => f.balls.at(-1).seq >= before + 5);
  expect(b.instance.log).toContain('bowling demo');
  onB.balls.forEach((ball, i) => expect(ball.seq).toBe(onB.balls[0].seq + i));
  onB.close();
});
