import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer } from './helpers/server.js';
import { createCookieJar, request } from './helpers/http.js';

async function setup(t) {
  const server = await startTestServer({
    BOT_WORKERS: '1',
    BOT_MOVE_DELAY_MS: '50',
    BOT_MAX_THINK_MS: '100'
  });
  t.after(() => server.close());
  return server;
}

async function register(server, username) {
  const jar = createCookieJar();
  const response = await request(server.baseUrl, '/api/auth/register', {
    method: 'POST',
    body: {
      displayName: username,
      handle: username.toLowerCase(),
      password: 'motdepasse123'
    },
    jar
  });
  assert.equal(response.status, 201);
  return { jar, user: response.data.user };
}

async function createGame(server, jar, botId = 'apprenti', color = 'w') {
  return request(server.baseUrl, '/api/games/bot', {
    method: 'POST',
    body: { botId, color },
    jar
  });
}

test('expose la liste des bots', async (t) => {
  const server = await setup(t);
  const response = await request(server.baseUrl, '/api/bots');
  assert.equal(response.status, 200);
  assert.equal(response.data.bots.length, 5);
  assert.ok(response.data.bots.every((bot) => bot.name && bot.description && bot.style));
});

test('cree une partie de bot, la relit et la reprend', async (t) => {
  const server = await setup(t);
  const { jar, user } = await register(server, 'Alice');

  const created = await createGame(server, jar);
  assert.equal(created.status, 201);
  assert.equal(created.data.game.mode, 'bot');
  assert.equal(created.data.game.status, 'active');
  assert.deepEqual(created.data.viewer, { color: 'w', isPlayer: true, canSpectate: false });
  assert.equal(created.data.url, `/game/${created.data.game.id}`);

  const gameId = created.data.game.id;
  const fetched = await request(server.baseUrl, `/api/games/${gameId}`, { jar });
  assert.equal(fetched.status, 200);
  assert.equal(fetched.data.game.players.b.name, 'Apprenti');
  assert.equal(fetched.data.viewer.color, 'w');

  server.gameService.pauseUserBotGames(user.id);

  const saved = await request(server.baseUrl, '/api/saved-games', { jar });
  assert.equal(saved.status, 200);
  assert.equal(saved.data.games.length, 1);
  assert.equal(saved.data.games[0].status, 'paused');

  const resumed = await request(server.baseUrl, `/api/games/${gameId}/resume`, {
    method: 'POST',
    jar
  });
  assert.equal(resumed.status, 200);
  assert.equal(resumed.data.game.status, 'active');
});

test('refuse les parties de bot sans compte ou pour un autre joueur', async (t) => {
  const server = await setup(t);
  const { jar, user } = await register(server, 'Alice');
  const other = await register(server, 'Bob');
  const created = await createGame(server, jar);
  const gameId = created.data.game.id;

  const anonymous = await request(server.baseUrl, `/api/games/${gameId}`);
  assert.equal(anonymous.status, 401);

  const forbidden = await request(server.baseUrl, `/api/games/${gameId}`, {
    jar: other.jar
  });
  assert.equal(forbidden.status, 403);

  const forbiddenResume = await request(server.baseUrl, `/api/games/${gameId}/resume`, {
    method: 'POST',
    jar: other.jar
  });
  assert.equal(forbiddenResume.status, 403);

  server.gameService.pauseUserBotGames(user.id);
  const foreignSaved = await request(server.baseUrl, `/api/saved-games/${gameId}`, {
    method: 'DELETE',
    jar: other.jar
  });
  assert.equal(foreignSaved.status, 403);
});

test('valide la creation de partie de bot', async (t) => {
  const server = await setup(t);
  const { jar } = await register(server, 'Alice');

  const missing = await request(server.baseUrl, '/api/games/bot', {
    method: 'POST',
    body: {},
    jar
  });
  assert.equal(missing.status, 400);

  const unknown = await request(server.baseUrl, '/api/games/bot', {
    method: 'POST',
    body: { botId: 'inconnu', color: 'w' },
    jar
  });
  assert.equal(unknown.status, 404);

  const color = await request(server.baseUrl, '/api/games/bot', {
    method: 'POST',
    body: { botId: 'apprenti', color: 'violet' },
    jar
  });
  assert.equal(color.status, 400);

  const anonymous = await request(server.baseUrl, '/api/games/bot', {
    method: 'POST',
    body: { botId: 'apprenti', color: 'w' }
  });
  assert.equal(anonymous.status, 401);
});

test('renomme et supprime une partie sauvegardee via l API', async (t) => {
  const server = await setup(t);
  const { jar, user } = await register(server, 'Alice');
  const created = await createGame(server, jar);
  const gameId = created.data.game.id;
  server.gameService.pauseUserBotGames(user.id);

  const renamed = await request(server.baseUrl, `/api/saved-games/${gameId}`, {
    method: 'PATCH',
    body: { title: 'Partie de test' },
    jar
  });
  assert.equal(renamed.status, 200);
  assert.equal(renamed.data.game.title, 'Partie de test');

  const titleTooLong = await request(server.baseUrl, `/api/saved-games/${gameId}`, {
    method: 'PATCH',
    body: { title: 'x'.repeat(61) },
    jar
  });
  assert.equal(titleTooLong.status, 400);

  const deleted = await request(server.baseUrl, `/api/saved-games/${gameId}`, {
    method: 'DELETE',
    jar
  });
  assert.equal(deleted.status, 204);

  const saved = await request(server.baseUrl, '/api/saved-games', { jar });
  assert.equal(saved.data.games.length, 0);
});

test('retourne l historique du joueur apres un abandon', async (t) => {
  const server = await setup(t);
  const { jar, user } = await register(server, 'Alice');
  const created = await createGame(server, jar, 'tempete', 'w');
  const gameId = created.data.game.id;

  server.gameService.resign({ gameId, identity: { userId: user.id } });

  const history = await request(server.baseUrl, '/api/me/games', { jar });
  assert.equal(history.status, 200);
  assert.equal(history.data.total, 1);
  assert.equal(history.data.games.length, 1);
  assert.equal(history.data.games[0].outcome, 'loss');
  assert.equal(history.data.games[0].opponent, 'Tempête');
  assert.equal(history.data.games[0].eloDelta, null);

  const saved = await request(server.baseUrl, '/api/saved-games', { jar });
  assert.equal(saved.data.games.length, 0);
});