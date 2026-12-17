import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer } from './helpers/server.js';
import { createCookieJar, request } from './helpers/http.js';
import { connectSocket, waitForSocketEvent } from './helpers/socket.js';

const ADMIN_PASSWORD = 'motdepasse-admin';
const USER_PASSWORD = 'motdepasse123';

async function setup(t) {
  const server = await startTestServer({
    ADMIN_HANDLE: 'root',
    ADMIN_PASSWORD,
    ADMIN_DISPLAY_NAME: 'Root Admin',
    BCRYPT_ROUNDS: '4'
  });
  t.after(() => server.close());

  const jar = createCookieJar();
  const login = await request(server.baseUrl, '/api/auth/login', {
    method: 'POST',
    body: { handle: 'root', password: ADMIN_PASSWORD },
    jar
  });
  assert.equal(login.status, 200);
  return { server, adminJar: jar };
}

async function register(server, displayName, password = USER_PASSWORD) {
  const jar = createCookieJar();
  const response = await request(server.baseUrl, '/api/auth/register', {
    method: 'POST',
    body: {
      displayName,
      handle: displayName.toLowerCase(),
      password
    },
    jar
  });
  assert.equal(response.status, 201);
  return { jar, user: response.data.user };
}

async function login(server, handle, password) {
  const jar = createCookieJar();
  const response = await request(server.baseUrl, '/api/auth/login', {
    method: 'POST',
    body: { handle, password },
    jar
  });
  return { jar, response };
}

test('restreint le panneau et l’API aux administrateurs', async (t) => {
  const { server, adminJar } = await setup(t);
  const alice = await register(server, 'Alice');
  const userJar = alice.jar;

  const anonymous = await request(server.baseUrl, '/api/admin/overview');
  assert.equal(anonymous.status, 401);

  const forbidden = await request(server.baseUrl, '/api/admin/overview', { jar: userJar });
  assert.equal(forbidden.status, 403);

  const page = await request(server.baseUrl, '/admin', { jar: userJar });
  assert.equal(page.status, 302);
  assert.equal(page.headers.get('location'), '/');

  const allowed = await request(server.baseUrl, '/api/admin/overview', { jar: adminJar });
  assert.equal(allowed.status, 200);
  assert.equal(allowed.data.stats.users >= 2, true);
});

test('liste, filtre et expose des données publiques sans hash', async (t) => {
  const { server, adminJar } = await setup(t);
  await register(server, 'Alice');
  await register(server, 'Bob');
  await register(server, 'Carol');

  const list = await request(server.baseUrl, '/api/admin/users', { jar: adminJar });
  assert.equal(list.status, 200);
  assert.equal(list.data.total >= 4, true);
  assert.equal(list.data.users.some((user) => user.handle === 'root' && user.isAdmin), true);
  assert.equal('passwordHash' in list.data.users[0], false);
  assert.equal('password_hash' in list.data.users[0], false);

  const search = await request(server.baseUrl, '/api/admin/users?q=ali', { jar: adminJar });
  assert.equal(search.data.total, 1);
  assert.equal(search.data.users[0].handle, 'alice');

  const suspended = await request(server.baseUrl, '/api/admin/users?status=suspended', {
    jar: adminJar
  });
  assert.equal(suspended.data.total, 0);

  const admins = await request(server.baseUrl, '/api/admin/users?role=admin', {
    jar: adminJar
  });
  assert.equal(admins.data.users.every((user) => user.isAdmin), true);

  const detail = await request(server.baseUrl, `/api/admin/users/${list.data.users[0].id}`, {
    jar: adminJar
  });
  assert.equal(detail.status, 200);
  assert.equal(detail.data.user.handle, list.data.users[0].handle);
  assert.equal(detail.data.user.games >= 0, true);
});

test('supprime un utilisateur avec garde-fous et confirmation', async (t) => {
  const { server, adminJar } = await setup(t);
  const target = await register(server, 'Target');
  const targetLogin = await login(server, 'target', USER_PASSWORD);
  assert.equal(targetLogin.response.status, 200);

  const botGame = await request(server.baseUrl, '/api/games/bot', {
    method: 'POST',
    body: { botId: 'apprenti', color: 'w' },
    jar: target.jar
  });
  assert.equal(botGame.status, 201);
  const botGameId = botGame.data.game.id;

  const wrongPassword = await request(
    server.baseUrl,
    `/api/admin/users/${target.user.id}`,
    {
      method: 'DELETE',
      body: { password: 'mauvais', confirmation: 'SUPPRIMER' },
      jar: adminJar
    }
  );
  assert.equal(wrongPassword.status, 401);

  const wrongConfirmation = await request(
    server.baseUrl,
    `/api/admin/users/${target.user.id}`,
    {
      method: 'DELETE',
      body: { password: ADMIN_PASSWORD, confirmation: 'supprimer' },
      jar: adminJar
    }
  );
  assert.equal(wrongConfirmation.status, 400);

  const selfDelete = await request(
    server.baseUrl,
    `/api/admin/users/${server.users.findByHandle('root').id}`,
    {
      method: 'DELETE',
      body: { password: ADMIN_PASSWORD, confirmation: 'SUPPRIMER' },
      jar: adminJar
    }
  );
  assert.equal(selfDelete.status, 400);
  assert.equal(selfDelete.data.code, 'self_action');

  const deleted = await request(
    server.baseUrl,
    `/api/admin/users/${target.user.id}`,
    {
      method: 'DELETE',
      body: { password: ADMIN_PASSWORD, confirmation: 'SUPPRIMER' },
      jar: adminJar
    }
  );
  assert.equal(deleted.status, 204);
  assert.equal(server.users.findById(target.user.id), null);
  assert.equal(server.games.findById(botGameId), null);
  assert.equal(server.gameService.sessions.has(botGameId), false);

  const relog = await login(server, 'target', USER_PASSWORD);
  assert.equal(relog.response.status, 401);
});

test('reinitialise un mot de passe et invalide les sessions', async (t) => {
  const { server, adminJar } = await setup(t);
  const target = await register(server, 'Target');
  const targetLogin = await login(server, 'target', USER_PASSWORD);
  assert.equal(targetLogin.response.status, 200);

  const wrong = await request(
    server.baseUrl,
    `/api/admin/users/${target.user.id}/password`,
    {
      method: 'POST',
      body: { password: 'mauvais', newPassword: 'nouveaumotdepasse' },
      jar: adminJar
    }
  );
  assert.equal(wrong.status, 401);

  const changed = await request(
    server.baseUrl,
    `/api/admin/users/${target.user.id}/password`,
    {
      method: 'POST',
      body: { password: ADMIN_PASSWORD, newPassword: 'nouveaumotdepasse' },
      jar: adminJar
    }
  );
  assert.equal(changed.status, 200);

  const oldSession = await request(server.baseUrl, '/api/auth/me', {
    jar: targetLogin.jar
  });
  assert.equal(oldSession.data.user, null);

  const oldLogin = await login(server, 'target', USER_PASSWORD);
  assert.equal(oldLogin.response.status, 401);

  const newLogin = await login(server, 'target', 'nouveaumotdepasse');
  assert.equal(newLogin.response.status, 200);

  const selfReset = await request(
    server.baseUrl,
    `/api/admin/users/${server.users.findByHandle('root').id}/password`,
    {
      method: 'POST',
      body: { password: ADMIN_PASSWORD, newPassword: 'nouveaumotdepasse' },
      jar: adminJar
    }
  );
  assert.equal(selfReset.status, 400);
  assert.equal(selfReset.data.code, 'self_action');
});

test('suspend un compte, invalide ses sessions et le reactive', async (t) => {
  const { server, adminJar } = await setup(t);
  const target = await register(server, 'Target');
  const targetLogin = await login(server, 'target', USER_PASSWORD);
  assert.equal(targetLogin.response.status, 200);

  const botGame = await request(server.baseUrl, '/api/games/bot', {
    method: 'POST',
    body: { botId: 'apprenti', color: 'w' },
    jar: target.jar
  });
  const botGameId = botGame.data.game.id;

  const socket = await connectSocket(server.baseUrl, targetLogin.jar);
  t.after(() => socket.close());
  const suspendedEvent = waitForSocketEvent(socket, 'account:suspended', () => true, 3000);

  const suspended = await request(
    server.baseUrl,
    `/api/admin/users/${target.user.id}/status`,
    {
      method: 'PATCH',
      body: {
        password: ADMIN_PASSWORD,
        status: 'suspended',
        reason: 'Conduite en jeu'
      },
      jar: adminJar
    }
  );
  assert.equal(suspended.status, 200);
  assert.equal(suspended.data.user.status, 'suspended');
  assert.equal(suspended.data.user.suspendedReason, 'Conduite en jeu');

  await suspendedEvent;

  const me = await request(server.baseUrl, '/api/auth/me', { jar: targetLogin.jar });
  assert.equal(me.data.user, null);

  const relog = await login(server, 'target', USER_PASSWORD);
  assert.equal(relog.response.status, 403);
  assert.equal(relog.response.data.code, 'account_suspended');

  assert.equal(server.gameService.sessions.get(botGameId).status, 'paused');

  const reactivated = await request(
    server.baseUrl,
    `/api/admin/users/${target.user.id}/status`,
    {
      method: 'PATCH',
      body: { password: ADMIN_PASSWORD, status: 'active' },
      jar: adminJar
    }
  );
  assert.equal(reactivated.status, 200);
  assert.equal(reactivated.data.user.status, 'active');

  const loginAgain = await login(server, 'target', USER_PASSWORD);
  assert.equal(loginAgain.response.status, 200);
});

test('promeut et retrograde un administrateur', async (t) => {
  const { server, adminJar } = await setup(t);
  const user = await register(server, 'User');

  const promoted = await request(
    server.baseUrl,
    `/api/admin/users/${user.user.id}/admin`,
    {
      method: 'PATCH',
      body: { password: ADMIN_PASSWORD, isAdmin: true },
      jar: adminJar
    }
  );
  assert.equal(promoted.status, 200);
  assert.equal(promoted.data.user.isAdmin, true);

  const userLogin = await login(server, 'user', USER_PASSWORD);
  assert.equal(userLogin.response.status, 200);

  const userOverview = await request(server.baseUrl, '/api/admin/overview', {
    jar: userLogin.jar
  });
  assert.equal(userOverview.status, 200);

  const demoted = await request(
    server.baseUrl,
    `/api/admin/users/${user.user.id}/admin`,
    {
      method: 'PATCH',
      body: { password: ADMIN_PASSWORD, isAdmin: false },
      jar: adminJar
    }
  );
  assert.equal(demoted.status, 200);
  assert.equal(demoted.data.user.isAdmin, false);

  const userAfter = await request(server.baseUrl, '/api/admin/overview', {
    jar: userLogin.jar
  });
  assert.equal(userAfter.status, 403);

  const selfRole = await request(
    server.baseUrl,
    `/api/admin/users/${server.users.findByHandle('root').id}/admin`,
    {
      method: 'PATCH',
      body: { password: ADMIN_PASSWORD, isAdmin: false },
      jar: adminJar
    }
  );
  assert.equal(selfRole.status, 400);
  assert.equal(selfRole.data.code, 'self_action');
});