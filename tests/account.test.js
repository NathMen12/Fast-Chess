import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer } from './helpers/server.js';
import { createCookieJar, request } from './helpers/http.js';
import { connectSocket, emitAck, waitForSocketEvent } from './helpers/socket.js';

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

test('change le mot de passe et invalide les autres sessions', async (t) => {
  const server = await setup(t);
  const jarA = createCookieJar();
  await register(server, jarA, 'Nath');

  const jarB = createCookieJar();
  const loginB = await request(server.baseUrl, '/api/auth/login', {
    method: 'POST',
    body: { handle: 'nath', password: 'motdepasse123' },
    jar: jarB
  });
  assert.equal(loginB.status, 200);

  const socketB = await connectSocket(server.baseUrl, jarB);
  t.after(() => socketB.close());

  const before = server.users.findByHandle('nath');
  assert.equal(before.sessionVersion, 0);

  const wrong = await request(server.baseUrl, '/api/account/password', {
    method: 'POST',
    body: { currentPassword: 'mauvais', newPassword: 'nouveaumotdepasse' },
    jar: jarA
  });
  assert.equal(wrong.status, 401);

  const same = await request(server.baseUrl, '/api/account/password', {
    method: 'POST',
    body: { currentPassword: 'motdepasse123', newPassword: 'motdepasse123' },
    jar: jarA
  });
  assert.equal(same.status, 400);
  assert.equal(same.data.code, 'same_password');

  const weak = await request(server.baseUrl, '/api/account/password', {
    method: 'POST',
    body: { currentPassword: 'motdepasse123', newPassword: 'court' },
    jar: jarA
  });
  assert.equal(weak.status, 400);
  assert.equal(weak.data.code, 'invalid_password');

  const changed = await request(server.baseUrl, '/api/account/password', {
    method: 'POST',
    body: { currentPassword: 'motdepasse123', newPassword: 'nouveaumotdepasse' },
    jar: jarA
  });
  assert.equal(changed.status, 200);
  assert.equal(changed.data.user.sessionVersion, 1);

  const sessionA = await request(server.baseUrl, '/api/auth/me', { jar: jarA });
  assert.equal(sessionA.status, 200);
  assert.equal(sessionA.data.user.handle, 'nath');

  const sessionB = await request(server.baseUrl, '/api/auth/me', { jar: jarB });
  assert.equal(sessionB.data.user, null);

  const expired = waitForSocketEvent(socketB, 'session:expired', () => true, 3000);
  socketB.emit('queue:join', { mode: 'training' }, () => {});
  await expired;

  const relog = await request(server.baseUrl, '/api/auth/login', {
    method: 'POST',
    body: { handle: 'nath', password: 'nouveaumotdepasse' }
  });
  assert.equal(relog.status, 200);

  const row = server.db
    .prepare('SELECT session_version FROM users WHERE username = ?')
    .get('nath');
  assert.equal(row.session_version, 1);
});