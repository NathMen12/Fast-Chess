import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer } from './helpers/server.js';
import { createCookieJar, request } from './helpers/http.js';

async function setup(t) {
  const server = await startTestServer();
  t.after(() => server.close());
  return server;
}

async function register(server, jar, username = 'Alice', password = 'motdepasse123') {
  return request(server.baseUrl, '/api/auth/register', {
    method: 'POST',
    body: { username, password },
    jar
  });
}

test('inscription, session et profil', async (t) => {
  const server = await setup(t);
  const jar = createCookieJar();

  const response = await register(server, jar);

  assert.equal(response.status, 201);
  assert.equal(response.data.user.username, 'Alice');
  assert.equal(response.data.user.elo, 1200);
  assert.equal(response.data.user.passwordHash, undefined);
  assert.ok(jar.get('fc_session'));

  const setCookie = response.headers.getSetCookie().join(';');
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /SameSite=Lax/i);
  assert.equal(response.headers.get('cache-control'), 'no-store');

  const row = server.db
    .prepare('SELECT username, password_hash, elo FROM users WHERE username = ?')
    .get('Alice');
  assert.equal(row.elo, 1200);
  assert.notEqual(row.password_hash, 'motdepasse123');
  assert.match(row.password_hash, /^\$2[aby]\$/);

  const me = await request(server.baseUrl, '/api/auth/me', { jar });
  assert.equal(me.status, 200);
  assert.equal(me.data.user.username, 'Alice');
  assert.equal(me.data.guest, false);

  const profile = await request(server.baseUrl, '/profile', { jar });
  assert.equal(profile.status, 200);
  assert.match(profile.data, /Profil/);
});

test('le profil redirige les visiteurs non connectes', async (t) => {
  const server = await setup(t);

  const response = await request(server.baseUrl, '/profile');
  assert.equal(response.status, 302);
  assert.match(response.headers.get('location'), /^\/login\?next=%2Fprofile$/);
});

test('refuse un pseudo deja utilise sans tenir compte de la casse', async (t) => {
  const server = await setup(t);
  const jar = createCookieJar();

  assert.equal((await register(server, jar, 'Alice')).status, 201);

  const duplicate = await register(server, createCookieJar(), 'alice');
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.data.code, 'conflict');
});

test('connexion, mauvais mot de passe et deconnexion', async (t) => {
  const server = await setup(t);
  await register(server, createCookieJar(), 'Alice');

  const wrong = await request(server.baseUrl, '/api/auth/login', {
    method: 'POST',
    body: { username: 'Alice', password: 'mauvais-mot-de-passe' }
  });
  assert.equal(wrong.status, 401);
  assert.equal(wrong.data.code, 'unauthorized');

  const jar = createCookieJar();
  const login = await request(server.baseUrl, '/api/auth/login', {
    method: 'POST',
    body: { username: 'alice', password: 'motdepasse123' },
    jar
  });
  assert.equal(login.status, 200);
  assert.equal(login.data.user.username, 'Alice');
  assert.ok(jar.get('fc_session'));

  const me = await request(server.baseUrl, '/api/auth/me', { jar });
  assert.equal(me.data.user.username, 'Alice');

  const logout = await request(server.baseUrl, '/api/auth/logout', {
    method: 'POST',
    jar
  });
  assert.equal(logout.status, 204);
  assert.equal(jar.get('fc_session'), null);

  const after = await request(server.baseUrl, '/api/auth/me', { jar });
  assert.equal(after.data.user, null);
});

test('refuse un compte inconnu de maniere generique', async (t) => {
  const server = await setup(t);

  const response = await request(server.baseUrl, '/api/auth/login', {
    method: 'POST',
    body: { username: 'Personne', password: 'motdepasse123' }
  });

  assert.equal(response.status, 401);
  assert.equal(response.data.error, 'Pseudo ou mot de passe incorrect.');
});

test('valide les entrees d inscription', async (t) => {
  const server = await setup(t);
  const cases = [
    [{ username: 'ab', password: 'motdepasse123' }, 'invalid_username'],
    [{ username: 'pseudo avec espace', password: 'motdepasse123' }, 'invalid_username'],
    [{ username: 'Alice!', password: 'motdepasse123' }, 'invalid_username'],
    [{ username: 'Alice', password: 'court' }, 'invalid_password'],
    [{ username: 'Alice' }, 'invalid_password']
  ];

  for (const [body, code] of cases) {
    const response = await request(server.baseUrl, '/api/auth/register', {
      method: 'POST',
      body
    });
    assert.equal(response.status, 400, JSON.stringify(body));
    assert.equal(response.data.code, code, JSON.stringify(body));
  }
});

test('protege contre les corps de requete invalides', async (t) => {
  const server = await setup(t);

  const response = await request(server.baseUrl, '/api/auth/register', {
    method: 'POST',
    body: []
  });

  assert.equal(response.status, 400);
  assert.equal(response.data.code, 'invalid_body');
});

test('cree et conserve une identite invite', async (t) => {
  const server = await setup(t);
  const jar = createCookieJar();

  const guest = await request(server.baseUrl, '/api/auth/guest', {
    method: 'POST',
    jar
  });
  assert.equal(guest.status, 200);
  assert.equal(guest.data.guest, true);
  assert.ok(jar.get('fc_guest'));

  const me = await request(server.baseUrl, '/api/auth/me', { jar });
  assert.equal(me.data.user, null);
  assert.equal(me.data.guest, true);

  await register(server, jar, 'Alice');
  const after = await request(server.baseUrl, '/api/auth/me', { jar });
  assert.equal(after.data.user.username, 'Alice');
  assert.equal(after.data.guest, false);
});

test('expose le profil public sans donnees sensibles', async (t) => {
  const server = await setup(t);
  await register(server, createCookieJar(), 'Alice');

  const response = await request(server.baseUrl, '/api/users/alice');
  assert.equal(response.status, 200);
  assert.equal(response.data.user.username, 'Alice');
  assert.equal(response.data.user.elo, 1200);
  assert.equal(response.data.user.passwordHash, undefined);

  const missing = await request(server.baseUrl, '/api/users/personne');
  assert.equal(missing.status, 404);
});

test('redirige un utilisateur connecte hors des pages de connexion', async (t) => {
  const server = await setup(t);
  const jar = createCookieJar();
  await register(server, jar);

  const login = await request(server.baseUrl, '/login', { jar });
  assert.equal(login.status, 302);
  assert.equal(login.headers.get('location'), '/');

  const registerPage = await request(server.baseUrl, '/register', { jar });
  assert.equal(registerPage.status, 302);
});