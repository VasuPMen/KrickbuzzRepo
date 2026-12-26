import { startServer } from './server.js';

const server = await startServer();

let closing = false;
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, async () => {
    if (closing) return;
    closing = true;
    console.log(`[server] ${signal}: handing over`);
    setTimeout(() => process.exit(1), 8000).unref();
    await server.close();
    process.exit(0);
  });
}
process.on('unhandledRejection', (err) => console.error('[server] unhandled', err));
