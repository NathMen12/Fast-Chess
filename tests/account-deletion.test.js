import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer } from './helpers/server.js';
import { createCookieJar, request } from './helpers/http.js';

const PASSWORD = 'motdepasse123';

async function setup(t) {
  const server = await startTestServer();
  t.after(() => server.close());
  return server;
}

async function registerUser(server, displayName) {
  const jar = createCookieJar();
  const response = await request(server.baseUrl, '/api/auth/register', {
    method: 'POST',
    body: {
      displayName,
      handle: displayName.toLowerCase(),
      password: PASSWORD
    },
    jar
  });
  assert.equal(response.status, 201);
  return { jar, user: response.data.user };
}

test('supprime le compte, efface les parties de bot et anonymise les autres', async (t) => {
  const server = await setup(t);
  const alice = await registerUser(server, 'Alice');
  const bob = await registerUser(server, 'Bob');

  const botGame = await request(server.baseUrl, '/api/games/bot', {
    method: 'POST',
    body: { botId: 'apprenti', color: 'w' },
    jar: alice.jar
  });
  assert.equal(botGame.status, 201);
  const botGameId = botGame.data.game.id;

  const room = await request(server.baseUrl, '/api/custom-games', {
    method: 'POST',
    body: { color: 'w', timeControl: '10+0' },
    jar: alice.jar
  });
  const joined = await request(
    server.baseUrl,
    `/api/custom-games/${room.data.room.code}/join`,
    { method: 'POST', jar: bob.jar }
  );
  assert.equal(joined.status, 201);
  const humanGameId = joined.data.game.id;

  await request(server.baseUrl, '/api/friends/requests', {
    method: 'POST',
    body: { handle: 'bob' },
    jar: alice.jar
  });

  const badConfirmation = await request(server.baseUrl, '/api/account', {
    method: 'DELETE',
    body: { password: PASSWORD, confirmation: 'supprimer' },
    jar: alice.jar
  });
  assert.equal(badConfirmation.status, 400);
  assert.equal(badConfirmation.data.code, 'invalid_confirmation');

  const badPassword = await request(server.baseUrl, '/api/account', {
    method: 'DELETE',
    body: { password: 'mauvais', confirmation: 'SUPPRIMER' },
    jar: alice.jar
  });
  assert.equal(badPassword.status, 401);

  const deleted = await request(server.baseUrl, '/api/account', {
    method: 'DELETE',
    body: { password: PASSWORD, confirmation: 'SUPPRIMER' },
    jar: alice.jar
  });
  assert.equal(deleted.status, 204);

  assert.equal(server.users.findById(alice.user.id), null);

  const login = await request(server.baseUrl, '/api/auth/login', {
    method: 'POST',
    body: { handle: 'alice', password: PASSWORD }
  });
  assert.equal(login.status, 401);

  assert.equal(server.games.findById(botGameId), null);

  const humanRow = server.games.findById(humanGameId);
  assert.ok(humanRow);
  assert.equal(humanRow.whiteUserId, null);
  assert.equal(humanRow.whiteName, 'Compte supprimé');
  assert.equal(humanRow.blackUserId, bob.user.id);
  assert.equal(humanRow.blackName, 'Bob');

  const remainingRequests = server.db
    .prepare(
      `SELECT COUNT(*) AS total FROM friend_requests
       WHERE from_user_id = ? OR to_user_id = ?`
    )
    .get(alice.user.id, alice.user.id);
  assert.equal(remainingRequests.total, 0);

  const bobHistory = await request(server.baseUrl, '/api/me/games', {
    jar: bob.jar
  });
  assert.equal(bobHistory.status, 200);
  const historyGame = bobHistory.data.games.find((game) => game.id === humanGameId);
  assert.ok(historyGame);
});

test('supprime une partie de bot en cours et la salle personnalisee', async (t) => {
  const server = await setup(t);
  const alice = await registerUser(server, 'Alice');

  const botGame = await request(server.baseUrl, '/api/games/bot', {
    method: 'POST',
    body: { botId: 'apprenti', color: 'w' },
    jar: alice.jar
  });
  const botGameId = botGame.data.game.id;

  const room = await request(server.baseUrl, '/api/custom-games', {
    method: 'POST',
    body: { color: 'w', timeControl: '10+0' },
    jar: alice.jar
  });
  const code = room.data.room.code;

  const deleted = await request(server.baseUrl, '/api/account', {
    method: 'DELETE',
    body: { password: PASSWORD, confirmation: 'SUPPRIMER' },
    jar: alice.jar
  });
  assert.equal(deleted.status, 204);

  assert.equal(server.gameService.sessions.has(botGameId), false);
  assert.equal(server.gameService.rooms.has(code), false);
  assert.equal(server.games.findById(botGameId), null);
});