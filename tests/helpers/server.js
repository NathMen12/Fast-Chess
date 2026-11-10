import { once } from 'node:events';
import { createApp } from '../../server/app.js';
import { loadConfig } from '../../server/config.js';
import { openDatabase } from '../../server/db/index.js';
import { baseEnv, silentLogger } from './env.js';

export async function startTestServer(overrides = {}) {
  const config = loadConfig(
    baseEnv({
      DB_PATH: ':memory:',
      BCRYPT_ROUNDS: '4',
      ...overrides
    })
  );
  const logger = silentLogger();
  const db = openDatabase({ config, logger });
  const app = createApp({ config, logger, db });

  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();

  return {
    baseUrl: `http://127.0.0.1:${port}`,
    config,
    db,
    logger,
    server,
    async close() {
      await new Promise((resolve) => server.close(resolve));
      db.close();
    }
  };
}