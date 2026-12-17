import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer } from './helpers/server.js';
import { createCookieJar, request } from './helpers/http.js';
import { loadConfig } from '../server/config.js';
import { bootstrapAdminAccount } from '../server/admin/bootstrap.js';
import { baseEnv, silentLogger } from './helpers/env.js';

const PASSWORD = 'motdepasse-admin';

async function setup(t, overrides = {}) {
  const server = await startTestServer({
    ADMIN_HANDLE: 'root',
    ADMIN_PASSWORD: PASSWORD,
    ADMIN_DISPLAY_NAME: 'Root Admin',
    ...overrides
  });
  t.after(() => server.close());
  return server;
}

test('cree le compte administrateur au demarrage puis reste idempotent', async (t) => {
  const server = await setup(t);
  const root = server.users.findByHandle('root');

  assert.ok(root);
  assert.equal(root.isAdmin, true);
  assert.equal(root.status, 'active');
  assert.equal(root.displayName, 'Root Admin');
  assert.notEqual(root.passwordHash, PASSWORD);

  await server.services.bootstrapAdmin();
  assert.equal(
    server.db.prepare('SELECT COUNT(*) AS total FROM users').get().total,
    1
  );

  const jar = createCookieJar();
  const login = await request(server.baseUrl, '/api/auth/login', {
    method: 'POST',
    body: { handle: 'root', password: PASSWORD },
    jar
  });
  assert.equal(login.status, 200);
});

test('promeut un compte existant si le mot de passe .env correspond', async (t) => {
  const server = await startTestServer();
  t.after(() => server.close());

  const jar = createCookieJar();
  const registered = await request(server.baseUrl, '/api/auth/register', {
    method: 'POST',
    body: { displayName: 'Root Existing', handle: 'root', password: PASSWORD },
    jar
  });
  assert.equal(registered.status, 201);

  const config = loadConfig(
    baseEnv({
      ADMIN_HANDLE: 'root',
      ADMIN_PASSWORD: PASSWORD,
      ADMIN_DISPLAY_NAME: 'Root Admin'
    })
  );

  await bootstrapAdminAccount({
    config,
    users: server.users,
    logger: silentLogger()
  });

  const root = server.users.findByHandle('root');
  assert.equal(root.isAdmin, true);
  assert.equal(root.displayName, 'Root Existing');
});

test('ne promeut pas un handle existant avec un autre mot de passe', async (t) => {
  const server = await startTestServer();
  t.after(() => server.close());

  const jar = createCookieJar();
  await request(server.baseUrl, '/api/auth/register', {
    method: 'POST',
    body: { displayName: 'Intruder', handle: 'root', password: 'motdepasse-intrus' },
    jar
  });

  const config = loadConfig(
    baseEnv({
      ADMIN_HANDLE: 'root',
      ADMIN_PASSWORD: PASSWORD,
      ADMIN_DISPLAY_NAME: 'Root Admin'
    })
  );

  const result = await bootstrapAdminAccount({
    config,
    users: server.users,
    logger: silentLogger()
  });

  assert.equal(result.error, 'handle_taken');
  assert.equal(server.users.findByHandle('root').isAdmin, false);
});

test('reactiver un administrateur suspendu au redemarrage', async (t) => {
  const server = await setup(t);
  const root = server.users.findByHandle('root');
  server.users.setStatus(root.id, 'suspended', { reason: 'Test' });

  await server.services.bootstrapAdmin();

  const restored = server.users.findByHandle('root');
  assert.equal(restored.status, 'active');
  assert.equal(restored.isAdmin, true);
});