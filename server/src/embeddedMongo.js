import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const dataDir = fileURLToPath(new URL('../.data/', import.meta.url));
const VERSION = process.env.EMBEDDED_MONGO_VERSION || '7.0.24';

/**
 * A real mongod for machines without MongoDB installed (local dev and tests only).
 * The binary is fetched once from mongodb.org and cached in server/.data.
 */
export async function startEmbeddedMongo({ persist = false, port } = {}) {
  const { MongoMemoryServer } = await import('mongodb-memory-server-core');
  const instance = { dbName: 'krikbuzz', ...(port ? { port } : {}) };
  if (persist) {
    instance.dbPath = path.join(dataDir, 'mongo');
    instance.storageEngine = 'wiredTiger';
    await mkdir(instance.dbPath, { recursive: true });
  }
  const server = await MongoMemoryServer.create({
    instance,
    binary: { version: VERSION, downloadDir: path.join(dataDir, 'mongod') },
  });
  return {
    uri: server.getUri('krikbuzz'),
    stop: () => server.stop({ doCleanup: !persist }),
  };
}
