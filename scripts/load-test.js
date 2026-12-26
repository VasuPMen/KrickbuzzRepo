/**
 * The judges' realtime test: N plain WebSocket clients on one link, every ball to every client
 * within a second, and a fifth of them dropping out and catching up.
 *
 *   npm run test:load -- --url https://your-app --clients 50 --seconds 40
 */
import { WebSocket } from 'ws';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const base = arg('url', 'http://localhost:4000').replace(/\/$/, '');
const count = Number(arg('clients', 50));
const seconds = Number(arg('seconds', 40));
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

// Compare server timestamps with the server's own clock, not this machine's.
async function clockOffset() {
  const samples = [];
  const health = await fetch(`${base}/api/health`).then((r) => r.json());
  if (health.status !== 'ok') throw new Error('server is not healthy');
  for (let i = 0; i < 5; i += 1) {
    const sent = Date.now();
    const res = await fetch(`${base}/api/health`);
    const received = Date.now();
    samples.push({ rtt: received - sent, offset: Date.parse(res.headers.get('date')) + 500 - (sent + received) / 2 });
  }
  const best = samples.sort((a, b) => a.rtt - b.rtt)[0];
  // The Date header has one-second resolution: only trust an offset bigger than that.
  return Math.abs(best.offset) > 1000 ? best.offset : 0;
}

let retries = 0;

class Client {
  constructor(id) {
    this.id = id;
    this.seqs = [];
    this.live = [];
    this.errors = [];
  }

  /** A dropped handshake is retried, as the app does. Only delivery is measured, not connecting. */
  async connect(since) {
    for (let attempt = 1; ; attempt += 1) {
      try {
        await this.open(since);
        return;
      } catch (err) {
        if (attempt === 4) throw err;
        retries += 1;
        await sleep(500 * attempt);
      }
    }
  }

  open(since) {
    this.ready = false;
    return new Promise((resolve, reject) => {
      const query = since === undefined ? '' : `&since=${since}`;
      const ws = new WebSocket(`${base.replace(/^http/, 'ws')}/ws?matchId=demo${query}`);
      this.ws = ws;
      ws.on('error', reject);
      ws.on('message', (raw) => {
        // This fan has left: whatever still arrives while the connection closes does not count.
        if (this.ws !== ws || ws.readyState !== WebSocket.OPEN) return;
        const at = Date.now();
        const msg = JSON.parse(raw);
        if (msg.type === 'ready') { this.ready = true; resolve(); }
        if (msg.type !== 'ball') return;
        const last = this.seqs.at(-1);
        if (last !== undefined && msg.seq !== last + 1) this.errors.push(`client ${this.id}: ${msg.seq} came after ${last}`);
        this.seqs.push(msg.seq);
        if (this.ready) this.live.push({ seq: msg.seq, at, ts: Date.parse(msg.ts) });
        else this.replayed = (this.replayed || 0) + 1;
      });
    });
  }
}

const offset = await clockOffset();
const clients = Array.from({ length: count }, (_, i) => new Client(i));
await Promise.all(clients.map((c) => c.connect()));
console.log(`${count} clients connected to ${base}; watching for ${seconds}s`);

const droppers = clients.slice(0, Math.max(1, Math.floor(count / 5)));
await sleep(seconds * 400);
droppers.forEach((c) => c.ws.close());
await sleep(Math.min(8000, seconds * 200));
await Promise.all(droppers.map((c) => c.connect(c.seqs.at(-1))));
await sleep(seconds * 400);
clients.forEach((c) => c.ws.close());

const byBall = new Map();
for (const c of clients) {
  for (const { seq, at, ts } of c.live) {
    if (!byBall.has(seq)) byBall.set(seq, { ts, arrivals: [] });
    byBall.get(seq).arrivals.push(at);
  }
}
const latencies = [...byBall.values()].flatMap(({ ts, arrivals }) => arrivals.map((at) => at + offset - ts)).sort((a, b) => a - b);
const spread = Math.max(...[...byBall.values()].map(({ arrivals }) => Math.max(...arrivals) - Math.min(...arrivals)));
const at = (q) => latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * q))];
const errors = clients.flatMap((c) => c.errors);
const steady = clients.filter((c) => !droppers.includes(c));
const [min, max] = [Math.max(...steady.map((c) => c.seqs[0])), Math.min(...steady.map((c) => c.seqs.at(-1)))];
const missing = clients.reduce((n, c) => {
  const have = new Set(c.seqs);
  let gone = 0;
  // Balls bowled before a slower fan had joined were never owed to them.
  for (let s = Math.max(min, c.seqs[0]); s <= Math.min(max, c.seqs.at(-1)); s += 1) if (!have.has(s)) gone += 1;
  return n + gone;
}, 0);
const replayed = droppers.map((c) => c.replayed || 0);

console.log(`balls seen:          ${byBall.size} (seq ${min} to ${max})`);
console.log(`deliveries:          ${latencies.length}`);
console.log(`latency from bowled: p50 ${at(0.5)} ms, p95 ${at(0.95)} ms, max ${latencies.at(-1)} ms`);
console.log(`first to last fan:   ${spread} ms at worst`);
console.log(`reconnects:          ${droppers.length} clients, ${Math.min(...replayed)} to ${Math.max(...replayed)} balls replayed each`);
console.log(`connection retries:  ${retries}`);
console.log(`missing balls:       ${missing}`);
console.log(`out of order:        ${errors.length}`);
errors.slice(0, 5).forEach((e) => console.log(`  ${e}`));

const slow = clients.filter((c) => c.live.some(({ at: t, ts }) => t + offset - ts > 1000)).length;
if (slow) console.log(`clients with a late ball: ${slow} of ${count}`);

const pass = byBall.size > 0 && !missing && !errors.length && latencies.at(-1) < 1000 && Math.min(...replayed) > 0;
console.log(pass ? 'PASS' : 'FAIL');
process.exit(pass ? 0 : 1);
