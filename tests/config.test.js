import test from 'node:test';
import assert from 'node:assert/strict';
import { ConfigError, loadConfig } from '../server/config.js';
import { baseEnv } from './helpers/env.js';

test('charge une configuration valide avec les valeurs par defaut', () => {
  const config = loadConfig(baseEnv());

  assert.equal(config.appName, 'Fast Chess');
  assert.equal(config.nodeEnv, 'test');
  assert.equal(config.port, 4100);
  assert.equal(config.host, '127.0.0.1');
  assert.equal(config.eloInitial, 1200);
  assert.equal(config.eloK, 32);
  assert.equal(config.rankedInitialMs, 600000);
  assert.equal(config.disconnectGraceMs, 30000);
  assert.equal(config.bots.workers, 2);
  assert.equal(config.bots.moveDelayMs, 450);
  assert.equal(config.bots.maxThinkMs, 900);
  assert.equal(config.puzzles.generationEnabled, false);
  assert.equal(config.puzzles.reservePerLevel, 1000);
  assert.equal(config.puzzles.generationIntervalMs, 45000);
  assert.equal(config.puzzles.generationBatchSize, 10);
  assert.equal(config.puzzles.generationAttempts, 400);
  assert.equal(config.puzzles.generationTimeoutMs, 8000);
  assert.equal(config.displayNameCooldownDays, 30);
  assert.equal(config.cookieSecure, false);
  assert.equal(config.trustProxy, false);
  assert.ok(Object.isFrozen(config));
});

test('refuse un secret manquant', () => {
  assert.throws(() => loadConfig(baseEnv({ JWT_SECRET: '' })), (error) => {
    assert.ok(error instanceof ConfigError);
    assert.match(error.message, /JWT_SECRET/);
    return true;
  });
});

test('refuse un secret trop court', () => {
  assert.throws(() => loadConfig(baseEnv({ JWT_SECRET: 'court' })), ConfigError);
});

test('refuse un port invalide', () => {
  assert.throws(() => loadConfig(baseEnv({ PORT: 'abc' })), ConfigError);
  assert.throws(() => loadConfig(baseEnv({ PORT: '70000' })), ConfigError);
});

test('active les options de production', () => {
  const config = loadConfig(baseEnv({ NODE_ENV: 'production' }));

  assert.equal(config.cookieSecure, true);
  assert.equal(config.trustProxy, 1);
  assert.equal(config.isProduction, true);
});

test('configure trust proxy par variable d environnement', () => {
  assert.equal(loadConfig(baseEnv({ TRUST_PROXY: 'false' })).trustProxy, false);
  assert.equal(loadConfig(baseEnv({ TRUST_PROXY: '0' })).trustProxy, false);
  assert.equal(loadConfig(baseEnv({ TRUST_PROXY: '2' })).trustProxy, 2);
  assert.equal(loadConfig(baseEnv({ TRUST_PROXY: 'true' })).trustProxy, 1);
  assert.throws(() => loadConfig(baseEnv({ TRUST_PROXY: 'proxy' })), ConfigError);
});

test('configure l import automatique du catalogue Lichess', () => {
  const testConfig = loadConfig(baseEnv());
  assert.equal(testConfig.puzzleCatalog.autoImport, false);
  assert.equal(testConfig.puzzleCatalog.perLevel, 1000);
  assert.equal(testConfig.puzzles.generationEnabled, false);

  const devConfig = loadConfig(
    baseEnv({
      NODE_ENV: 'development',
      LICHESS_AUTO_IMPORT: 'false',
      LICHESS_PUZZLE_PER_LEVEL: '250',
      LICHESS_PUZZLE_URL: 'https://example.test/puzzles.csv.zst'
    })
  );
  assert.equal(devConfig.puzzleCatalog.autoImport, false);
  assert.equal(devConfig.puzzleCatalog.perLevel, 250);
  assert.equal(devConfig.puzzleCatalog.url, 'https://example.test/puzzles.csv.zst');

  const enabled = loadConfig(baseEnv({ LICHESS_AUTO_IMPORT: 'true' }));
  assert.equal(enabled.puzzleCatalog.autoImport, true);
});

test('refuse une fourchette de matchmaking incoherente', () => {
  assert.throws(
    () => loadConfig(baseEnv({ QUEUE_BASE_RANGE: '500', QUEUE_MAX_RANGE: '100' })),
    ConfigError
  );
});

test('refuse un environnement inconnu', () => {
  assert.throws(() => loadConfig(baseEnv({ NODE_ENV: 'preview' })), ConfigError);
});

test('charge la configuration administrateur depuis le .env', () => {
  const config = loadConfig(
    baseEnv({
      ADMIN_HANDLE: '@RootAdmin',
      ADMIN_PASSWORD: 'motdepasse-admin',
      ADMIN_DISPLAY_NAME: 'Root Admin'
    })
  );

  assert.equal(config.admin.handle, 'rootadmin');
  assert.equal(config.admin.password, 'motdepasse-admin');
  assert.equal(config.admin.displayName, 'Root Admin');
});

test('refuse une configuration administrateur incomplete', () => {
  assert.throws(
    () => loadConfig(baseEnv({ ADMIN_HANDLE: 'root' })),
    ConfigError
  );
  assert.throws(
    () => loadConfig(baseEnv({ ADMIN_PASSWORD: 'motdepasse-admin' })),
    ConfigError
  );
  assert.throws(
    () =>
      loadConfig(
        baseEnv({
          ADMIN_HANDLE: 'x',
          ADMIN_PASSWORD: 'motdepasse-admin'
        })
      ),
    ConfigError
  );
});
