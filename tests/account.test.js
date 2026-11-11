import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer } from './helpers/server.js';
import { createCookieJar, request } from './helpers/http.js';

async function setup(t) {
  const server = await startTestServer();
  t.after(() => server.close());
  return server;
}

async function register(server, jar, displayName = 'Nath') {
  const response = await request(server.baseUrl, '/api/auth/register', {
    method: 'POST',
    body: {
      displayName,
      handle: displayName.toLowerCase(),
      password: 'motdepasse123'
    },
    jar
  });
  assert.equal(response.status, 201);
  return response.data.user;
}

test('modifie le nom affiche une fois puis impose un delai', async (t) => {
  const server = await setup(t);
  const jar = createCookieJar();
  await register(server, jar);

  const initial = await request(server.baseUrl, '/api/account', { jar });
  assert.equal(initial.status, 200);
  assert.equal(initial.data.user.displayName, 'Nath');
  assert.equal(initial.data.user.nextDisplayNameChangeAt, null);

  const changed = await request(server.baseUrl, '/api/account/display-name', {
    method: 'PATCH',
    body: { displayName: 'Nathalie' },
    jar
  });
  assert.equal(changed.status, 200);
  assert.equal(changed.data.user.displayName, 'Nathalie');
  assert.ok(changed.data.user.nextDisplayNameChangeAt);
  assert.ok(Date.parse(changed.data.user.nextDisplayNameChangeAt) > Date.now());

  const row = server.db
    .prepare('SELECT display_name, display_name_changed_at FROM users WHERE username = ?')
    .get('nath');
  assert.equal(row.display_name, 'Nathalie');
  assert.ok(row.display_name_changed_at);

  const me = await request(server.baseUrl, '/api/auth/me', { jar });
  assert.equal(me.data.user.displayName, 'Nathalie');
  assert.equal(me.data.user.nextDisplayNameChangeAt, changed.data.user.nextDisplayNameChangeAt);

  const blocked = await request(server.baseUrl, '/api/account/display-name', {
    method: 'PATCH',
    body: { displayName: 'Nathalie Deux' },
    jar
  });
  assert.equal(blocked.status, 409);
  assert.equal(blocked.data.code, 'display_name_cooldown');
  assert.equal(blocked.data.details.nextChangeAt, changed.data.user.nextDisplayNameChangeAt);

  const persisted = await request(server.baseUrl, '/api/account', { jar });
  assert.equal(persisted.data.user.displayName, 'Nathalie');
});

test('autorise un nouveau changement apres le delai', async (t) => {
  const server = await setup(t);
  const jar = createCookieJar();
  await register(server, jar);

  const changed = await request(server.baseUrl, '/api/account/display-name', {
    method: 'PATCH',
    body: { displayName: 'Nathalie' },
    jar
  });
  assert.equal(changed.status, 200);

  const past = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000).toISOString();
  server.db
    .prepare('UPDATE users SET display_name_changed_at = ? WHERE username = ?')
    .run(past, 'nath');

  const again = await request(server.baseUrl, '/api/account/display-name', {
    method: 'PATCH',
    body: { displayName: 'Nath Loin' },
    jar
  });
  assert.equal(again.status, 200);
  assert.equal(again.data.user.displayName, 'Nath Loin');
});

test('valide le nom affiche et protege la route', async (t) => {
  const server = await setup(t);
  const jar = createCookieJar();
  await register(server, jar);

  const invalid = await request(server.baseUrl, '/api/account/display-name', {
    method: 'PATCH',
    body: { displayName: '!' },
    jar
  });
  assert.equal(invalid.status, 400);
  assert.equal(invalid.data.code, 'invalid_display_name');

  const unauthorized = await request(server.baseUrl, '/api/account');
  assert.equal(unauthorized.status, 401);
});