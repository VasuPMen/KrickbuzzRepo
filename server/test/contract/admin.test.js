import { expect, it } from 'vitest';

it('takes a changed ADMIN_PASSWORD at the next start, and ends the old sessions', async () => {
  const { startEmbeddedMongo } = await import('../../src/embeddedMongo.js');
  const mongo = await startEmbeddedMongo();
  // As on the live site, where the cookie must also be Secure.
  Object.assign(process.env, { NODE_ENV: 'production', MONGODB_URI: mongo.uri, MONGODB_DB: '', REDIS_URL: '', JWT_SECRET: 'admin-tests', ADMIN_EMAIL: 'boss@example.com', ADMIN_PASSWORD: 'first-password' });
  const { config } = await import('../../src/config.js');
  const { startServer } = await import('../../src/server.js');
  const { Llm } = await import('../../src/ai/llm.js');
  const start = async () => {
    const server = await startServer({ port: 0, llm: new Llm({ providers: [] }) });
    const call = (path, { body, ...headers } = {}) => fetch(`http://localhost:${server.port}/api/auth/${path}`, {
      method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...headers }, body: body && JSON.stringify(body),
    });
    return { server, call, login: (password, headers) => call('login', { body: { email: 'boss@example.com', password }, ...headers }) };
  };

  let { server, call, login } = await start();
  const { token } = await (await login('first-password')).json();
  const cookie = (await login('first-password', { 'x-requested-with': 'krikbuzz' })).headers.get('set-cookie');
  expect(cookie).toMatch(/^__Host-kb-session=.+Max-Age=86400;.*Path=\/;.*HttpOnly; Secure; SameSite=Strict$/);
  await server.close();

  ({ server, call, login } = await start()); // nothing changed: still logged in
  expect((await call('me', { authorization: `Bearer ${token}` })).status).toBe(200);
  await server.close();

  await new Promise((r) => { setTimeout(r, 1100); }); // tokens are dated to the second
  config.admin.password = 'second-password';
  ({ server, call, login } = await start());
  expect((await call('me', { authorization: `Bearer ${token}` })).status).toBe(401);
  expect((await login('first-password')).status).toBe(401);
  const fresh = await login('second-password');
  expect(fresh.status).toBe(200);
  expect((await call('me', { authorization: `Bearer ${(await fresh.json()).token}` })).status).toBe(200);
  await server.close();
  await mongo.stop();
}, 40_000);
