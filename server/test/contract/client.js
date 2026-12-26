import { WebSocket } from 'ws';

/** Minimal client for the public contract: plain HTTP and plain WebSocket. */
export function contractClient(base) {
  const call = async (method, path, { body, token } = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: await res.json().catch(() => null), headers: res.headers };
  };
  let n = 0;
  return {
    base,
    get: (path, token) => call('GET', path, { token }),
    post: (path, body, token) => call('POST', path, { body, token }),
    async fan(name = 'Test Fan') {
      n += 1;
      const email = `fan-${Date.now()}-${process.pid}-${n}@example.com`;
      const res = await call('POST', '/api/auth/signup', { body: { email, password: 'correct-horse', name } });
      return { ...res.body, email, status: res.status };
    },
    feed(query = 'matchId=demo') {
      const ws = new WebSocket(`${base.replace(/^http/, 'ws')}/ws?${query}`);
      const feed = { ws, messages: [], balls: [], closeCode: null };
      ws.on('message', (raw) => {
        const msg = JSON.parse(raw);
        feed.messages.push(msg);
        if (msg.type === 'ball') feed.balls.push(msg);
      });
      ws.on('close', (code) => { feed.closeCode = code; });
      ws.on('error', () => {});
      feed.close = () => ws.close();
      feed.until = (test) => until(() => test(feed));
      return feed;
    },
  };
}

export async function until(test, timeoutMs = 25_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await test();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`timed out waiting for: ${test}`);
    await new Promise((r) => { setTimeout(r, 15); });
  }
}
