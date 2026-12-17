import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer } from './helpers/server.js';
import { createCookieJar, request } from './helpers/http.js';

const CODE_PATTERN = /^[A-HJ-NP-Z2-9]{6}$/;

async function setup(t, overrides = {}) {
  const server = await startTestServer({
    BOT_WORKERS: '1',
    BOT_MOVE_DELAY_MS: '50',
    BOT_MAX_THINK_MS: '100',
    DISCONNECT_GRACE_SECONDS: '1',
    ...overrides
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

async function createRoom(server, jar, body = {}) {
  return request(server.baseUrl, '/api/custom-games', {
    method: 'POST',
    body: { color: 'w', timeControl: '10+0', ...body },
    jar
  });
}

test('cree une salle invitee, la modifie et la rejoint', async (t) => {
  const server = await setup(t);
  const creatorJar = createCookieJar();
  const created = await createRoom(server, creatorJar);
  assert.equal(created.status, 201);
  assert.match(created.data.room.code, CODE_PATTERN);
  assert.equal(created.data.room.creator.isGuest, true);
  assert.equal(created.data.room.viewer.isCreator, true);
  assert.equal(created.data.room.canJoin, false);
  assert.equal(created.data.room.settings.effectiveColor, 'w');
  assert.ok(creatorJar.get('fc_guest'));

  const code = created.data.room.code;
  const fetched = await request(server.baseUrl, `/api/custom-games/${code.toLowerCase()}`, {
    jar: creatorJar
  });
  assert.equal(fetched.status, 200);
  assert.equal(fetched.data.room.code, code);

  const changed = await request(server.baseUrl, `/api/custom-games/${code}`, {
    method: 'PATCH',
    body: { color: 'b', timeControl: '5+0' },
    jar: creatorJar
  });
  assert.equal(changed.status, 200);
  assert.equal(changed.data.room.settings.colorPreference, 'b');
  assert.equal(changed.data.room.settings.timeControl.id, '5+0');

  const joinerJar = createCookieJar();
  const joined = await request(server.baseUrl, `/api/custom-games/${code}/join`, {
    method: 'POST',
    jar: joinerJar
  });
  assert.equal(joined.status, 201);
  assert.equal(joined.data.game.mode, 'custom');
  assert.equal(joined.data.game.status, 'active');
  assert.equal(joined.data.game.players.w.name, 'Anonymous Player');
  assert.equal(joined.data.game.players.b.name, 'Anonymous Player');
  assert.deepEqual(joined.data.viewer, { color: 'w', isPlayer: true, canSpectate: false });
  assert.equal(joined.data.url, `/game/${joined.data.game.id}`);

  const creatorRoom = await request(server.baseUrl, `/api/custom-games/${code}`, {
    jar: creatorJar
  });
  assert.equal(creatorRoom.data.room.status, 'active');
  assert.equal(creatorRoom.data.room.viewer.isPlayer, true);
  assert.equal(creatorRoom.data.room.viewer.color, 'b');
  assert.equal(creatorRoom.data.room.gameId, joined.data.game.id);
  assert.equal(creatorRoom.data.room.players.w.name, 'Anonymous Player');

  const thirdJar = createCookieJar();
  const thirdRoom = await request(server.baseUrl, `/api/custom-games/${code}`, {
    jar: thirdJar
  });
  assert.equal(thirdRoom.data.room.viewer.isPlayer, false);
  assert.equal(thirdRoom.data.room.canJoin, false);

  const ownJoin = await request(server.baseUrl, `/api/custom-games/${code}/join`, {
    method: 'POST',
    jar: creatorJar
  });
  assert.equal(ownJoin.status, 409);

  const thirdJoin = await request(server.baseUrl, `/api/custom-games/${code}/join`, {
    method: 'POST',
    jar: thirdJar
  });
  assert.equal(thirdJoin.status, 409);

  const creatorGame = await request(server.baseUrl, `/api/games/${joined.data.game.id}`, {
    jar: creatorJar
  });
  assert.equal(creatorGame.status, 200);
  assert.deepEqual(creatorGame.data.viewer, { color: 'b', isPlayer: true, canSpectate: false });

  const thirdGame = await request(server.baseUrl, `/api/games/${joined.data.game.id}`, {
    jar: thirdJar
  });
  assert.equal(thirdGame.status, 403);
});

test('verrouille les reglages apres le demarrage', async (t) => {
  const server = await setup(t);
  const creatorJar = createCookieJar();
  const created = await createRoom(server, creatorJar);
  const code = created.data.room.code;

  const otherJar = createCookieJar();
  await request(server.baseUrl, `/api/custom-games/${code}`, {
    method: 'PATCH',
    body: { color: 'b' },
    jar: otherJar
  }).then((response) => assert.equal(response.status, 403));

  await request(server.baseUrl, `/api/custom-games/${code}/join`, {
    method: 'POST',
    jar: otherJar
  });

  const locked = await request(server.baseUrl, `/api/custom-games/${code}`, {
    method: 'PATCH',
    body: { color: 'b' },
    jar: creatorJar
  });
  assert.equal(locked.status, 409);
});

test('charge une partie de bot sauvegardee avec la bonne couleur', async (t) => {
  const server = await setup(t);
  const userA = await register(server, 'Alice');
  const userB = await register(server, 'Bob');

  const botGameResponse = await request(server.baseUrl, '/api/games/bot', {
    method: 'POST',
    body: { botId: 'apprenti', color: 'w' },
    jar: userA.jar
  });
  const botGameId = botGameResponse.data.game.id;
  server.gameService.applyMove({
    gameId: botGameId,
    identity: { userId: userA.user.id },
    from: 'e2',
    to: 'e4'
  });
  server.gameService.pauseUserBotGames(userA.user.id);

  const savedRow = server.gameService.games.findById(botGameId);
  const created = await createRoom(server, userA.jar, {
    color: 'b',
    seedGameId: botGameId
  });
  assert.equal(created.status, 201);
  assert.equal(created.data.room.settings.seed.playerColor, 'w');
  assert.equal(created.data.room.settings.effectiveColor, 'w');

  const joined = await request(
    server.baseUrl,
    `/api/custom-games/${created.data.room.code}/join`,
    { method: 'POST', jar: userB.jar }
  );
  assert.equal(joined.status, 201);
  assert.equal(joined.data.viewer.color, 'b');
  assert.equal(joined.data.game.history.length, 1);
  assert.equal(joined.data.game.history[0].san, 'e4');
  assert.equal(joined.data.game.turn, 'b');
  assert.equal(joined.data.game.fen, savedRow.fen);

  const creatorGame = await request(server.baseUrl, `/api/games/${joined.data.game.id}`, {
    jar: userA.jar
  });
  assert.equal(creatorGame.data.viewer.color, 'w');

  assert.equal(server.users.findById(userA.user.id).elo, 1200);
  assert.equal(server.users.findById(userB.user.id).elo, 1200);
});

test('refuse les reglages et codes invalides', async (t) => {
  const server = await setup(t);
  const jar = createCookieJar();

  const badColor = await createRoom(server, jar, { color: 'violet' });
  assert.equal(badColor.status, 400);

  const badTime = await createRoom(server, jar, { timeControl: '99+99' });
  assert.equal(badTime.status, 400);

  const missingRoom = await request(server.baseUrl, '/api/custom-games/ZZZZZZ', { jar });
  assert.equal(missingRoom.status, 404);

  const invalidCode = await request(server.baseUrl, '/api/custom-games/ABC', { jar });
  assert.equal(invalidCode.status, 404);

  const guestSeed = await createRoom(server, createCookieJar(), {
    seedGameId: '00000000-0000-0000-0000-000000000000'
  });
  assert.equal(guestSeed.status, 403);
});

test('enregistre l historique de la partie personnalisee sans ELO', async (t) => {
  const server = await setup(t);
  const userA = await register(server, 'Alice');
  const userB = await register(server, 'Bob');

  const created = await createRoom(server, userA.jar, { color: 'w' });
  const joined = await request(
    server.baseUrl,
    `/api/custom-games/${created.data.room.code}/join`,
    { method: 'POST', jar: userB.jar }
  );

  server.gameService.resign({
    gameId: joined.data.game.id,
    identity: { userId: userB.user.id }
  });

  const history = await request(server.baseUrl, '/api/me/games', { jar: userA.jar });
  assert.equal(history.data.total, 1);
  assert.equal(history.data.games[0].mode, 'custom');
  assert.equal(history.data.games[0].outcome, 'win');
  assert.equal(history.data.games[0].opponent, 'Bob');
  assert.equal(history.data.games[0].eloDelta, null);

  assert.equal(server.users.findById(userA.user.id).elo, 1200);
  assert.equal(server.users.findById(userB.user.id).elo, 1200);
});