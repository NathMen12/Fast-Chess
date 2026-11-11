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

test('refuse une fourchette de matchmaking incoherente', () => {
  assert.throws(
    () => loadConfig(baseEnv({ QUEUE_BASE_RANGE: '500', QUEUE_MAX_RANGE: '100' })),
    ConfigError
  );
});

test('refuse un environnement inconnu', () => {
  assert.throws(() => loadConfig(baseEnv({ NODE_ENV: 'preview' })), ConfigError);
});
