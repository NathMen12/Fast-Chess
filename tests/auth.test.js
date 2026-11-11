import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer } from './helpers/server.js';
import { createCookieJar, request } from './helpers/http.js';

async function setup(t) {
  const server = await startTestServer();
  t.after(() => server.close());
  return server;
}

async function register(
  server,
  jar,
  displayName = 'Alice',
  password = 'motdepasse123',
  handle = displayName.toLowerCase()
) {
  return request(server.baseUrl, '/api/auth/register', {
    method: 'POST',
    body: { displayName, handle, password },
    jar
  });
}

test('inscription, session et profil', async (t) => {
  const server = await setup(t);
  const jar = createCookieJar();

  const response = await register(server, jar);

  assert.equal(response.status, 201);
  assert.equal(response.data.user.displayName, 'Alice');
  assert.equal(response.data.user.handle, 'alice');
  assert.equal(response.data.user.elo, 1200);
  assert.equal(response.data.user.passwordHash, undefined);
  assert.ok(jar.get('fc_session'));

  const setCookie = response.headers.getSetCookie().join(';');
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /SameSite=Lax/i);
  assert.equal(response.headers.get('cache-control'), 'no-store');

  const row = server.db
    .prepare(
      'SELECT username, display_name, password_hash, elo FROM users WHERE username = ?'
    )
    .get('alice');
  assert.equal(row.display_name, 'Alice');
  assert.equal(row.elo, 1200);
  assert.notEqual(row.password_hash, 'motdepasse123');
  assert.match(row.password_hash, /^\$2[aby]\$/);

  const me = await request(server.baseUrl, '/api/auth/me', { jar });
  assert.equal(me.status, 200);
  assert.equal(me.data.user.displayName, 'Alice');
  assert.equal(me.data.user.handle, 'alice');
  assert.equal(me.data.user.displayNameChangedAt, null);
  assert.equal(me.data.guest, false);

  const profile = await request(server.baseUrl, '/profile', { jar });
  assert.equal(profile.status, 200);
  assert.match(profile.data, /Profil/);
});

test('derive l identifiant depuis le nom affiche', async (t) => {
  const server = await setup(t);
  const jar = createCookieJar();

  const response = await request(server.baseUrl, '/api/auth/register', {
    method: 'POST',
    body: { displayName: 'Nath', password: 'motdepasse123' },
    jar
  });

  assert.equal(response.status, 201);
  assert.equal(response.data.user.displayName, 'Nath');
  assert.equal(response.data.user.handle, 'nath');
});

test('le profil redirige les visiteurs non connectes', async (t) => {
  const server = await setup(t);

  const response = await request(server.baseUrl, '/profile');
  assert.equal(response.status, 302);
  assert.match(response.headers.get('location'), /^\/login\?next=%2Fprofile$/);
});

test('refuse un identifiant deja utilise sans tenir compte de la casse', async (t) => {
  const server = await setup(t);

  assert.equal((await register(server, createCookieJar(), 'Alice', 'motdepasse123', 'alice')).status, 201);

  const duplicate = await register(
    server,
    createCookieJar(),
    'Alicia',
    'motdepasse123',
    'ALICE'
  );
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.data.code, 'conflict');
});

test('connexion, mauvais mot de passe et deconnexion', async (t) => {
  const server = await setup(t);
  await register(server, createCookieJar(), 'Alice');

  const wrong = await request(server.baseUrl, '/api/auth/login', {
    method: 'POST',
    body: { handle: 'alice', password: 'mauvais-mot-de-passe' }
  });
  assert.equal(wrong.status, 401);
  assert.equal(wrong.data.code, 'unauthorized');

  const jar = createCookieJar();
  const login = await request(server.baseUrl, '/api/auth/login', {
    method: 'POST',
    body: { handle: '@ALICE', password: 'motdepasse123' },
    jar
  });
  assert.equal(login.status, 200);
  assert.equal(login.data.user.displayName, 'Alice');
  assert.equal(login.data.user.handle, 'alice');
  assert.ok(jar.get('fc_session'));

  const me = await request(server.baseUrl, '/api/auth/me', { jar });
  assert.equal(me.data.user.displayName, 'Alice');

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
    body: { handle: 'Personne', password: 'motdepasse123' }
  });

  assert.equal(response.status, 401);
  assert.equal(response.data.error, 'Identifiant ou mot de passe incorrect.');
});

test('valide les entrees d inscription', async (t) => {
  const server = await setup(t);
  const cases = [
    [{ displayName: 'A', handle: 'alice', password: 'motdepasse123' }, 'invalid_display_name'],
    [{ displayName: '!!', handle: 'alice', password: 'motdepasse123' }, 'invalid_display_name'],
    [{ displayName: 'Alice', handle: 'ab', password: 'motdepasse123' }, 'invalid_handle'],
    [{ displayName: 'Alice', handle: 'Alice!', password: 'motdepasse123' }, 'invalid_handle'],
    [{ displayName: 'Alice', handle: 'alice', password: 'court' }, 'invalid_password'],
    [{ displayName: 'Alice', handle: 'alice' }, 'invalid_password']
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
  assert.equal(after.data.user.displayName, 'Alice');
  assert.equal(after.data.guest, false);
});

test('expose le profil public sans donnees sensibles', async (t) => {
  const server = await setup(t);
  await register(server, createCookieJar(), 'Alice');

  const response = await request(server.baseUrl, '/api/users/alice');
  assert.equal(response.status, 200);
  assert.equal(response.data.user.displayName, 'Alice');
  assert.equal(response.data.user.handle, 'alice');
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