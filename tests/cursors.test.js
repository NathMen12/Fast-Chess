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

async function register(server, displayName) {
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

test('enregistre et expose les curseurs d’une partie de groupe', async (t) => {
  const server = await setup(t);
  const alice = await register(server, 'Alice');
  const bob = await register(server, 'Bob');
  const carol = await register(server, 'Carol');
  const dave = await register(server, 'Dave');

  const groupResponse = await request(server.baseUrl, '/api/groups', {
    method: 'POST',
    body: {
      name: 'Cursors',
      description: '',
      icon: 'knight',
      initialElo: 1400,
      kFactor: 24
    },
    jar: alice.jar
  });
  const group = groupResponse.data.group;

  await request(server.baseUrl, '/api/groups/join', {
    method: 'POST',
    body: { code: group.joinCode },
    jar: bob.jar
  });
  await request(server.baseUrl, '/api/groups/join', {
    method: 'POST',
    body: { code: group.joinCode },
    jar: carol.jar
  });

  const created = await request(server.baseUrl, `/api/groups/${group.id}/games`, {
    method: 'POST',
    body: { opponent: 'human', rated: true, timeControl: '10+0', color: 'w' },
    jar: alice.jar
  });
  const gameId = created.data.game.id;
  await request(
    server.baseUrl,
    `/api/groups/${group.id}/games/${gameId}/join`,
    { method: 'POST', jar: bob.jar }
  );

  server.gameService.recordCursor(gameId, 'w', 0.25, 0.75, true);
  server.gameService.recordCursor(gameId, 'b', 0.5, 0.5, true);
  server.gameService.flushCursors();

  const cursors = await request(server.baseUrl, `/api/games/${gameId}/cursors`, {
    jar: bob.jar
  });
  assert.equal(cursors.status, 200);
  assert.equal(cursors.data.cursors.length, 2);
  assert.deepEqual(
    cursors.data.cursors.map((cursor) => cursor.color).sort(),
    ['b', 'w']
  );

  const forbidden = await request(server.baseUrl, `/api/games/${gameId}/cursors`, {
    jar: dave.jar
  });
  assert.equal(forbidden.status, 403);
});