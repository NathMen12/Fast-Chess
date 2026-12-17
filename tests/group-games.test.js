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

async function createGroup(server, owner, name = 'Group') {
  const response = await request(server.baseUrl, '/api/groups', {
    method: 'POST',
    body: {
      name,
      description: '',
      icon: 'knight',
      initialElo: 1400,
      kFactor: 24
    },
    jar: owner.jar
  });
  assert.equal(response.status, 201);
  return response.data.group;
}

test('cree, rejoint, termine et ELO de groupe', async (t) => {
  const server = await setup(t);
  const alice = await register(server, 'Alice');
  const bob = await register(server, 'Bob');
  const carol = await register(server, 'Carol');
  const group = await createGroup(server, alice);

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

  const waiting = await request(server.baseUrl, '/api/groups', {
    jar: alice.jar
  });
  assert.equal(waiting.status, 200);

  const created = await request(
    server.baseUrl,
    `/api/groups/${group.id}/games`,
    {
      method: 'POST',
      body: {
        opponent: 'human',
        rated: true,
        timeControl: '5+0',
        color: 'w'
      },
      jar: alice.jar
    }
  );
  assert.equal(created.status, 201);
  assert.equal(created.data.game.status, 'waiting');
  assert.equal(created.data.game.groupRated, true);
  const gameId = created.data.game.id;

  const games = await request(server.baseUrl, `/api/groups/${group.id}/games`, {
    jar: bob.jar
  });
  assert.equal(games.data.waiting.length, 1);
  assert.equal(games.data.waiting[0].canJoin, true);

  const joined = await request(
    server.baseUrl,
    `/api/groups/${group.id}/games/${gameId}/join`,
    { method: 'POST', jar: bob.jar }
  );
  assert.equal(joined.status, 201);
  assert.equal(joined.data.game.status, 'active');
  assert.equal(joined.data.viewer.isPlayer, true);

  const session = server.gameService.sessions.get(gameId);
  assert.equal(session.playing, false);
  assert.equal(session.clocks.active, false);

  server.gameService.playerJoinedSeat(gameId, { userId: alice.user.id }, 'socket-a');
  assert.equal(session.playing, false);
  server.gameService.playerJoinedSeat(gameId, { userId: bob.user.id }, 'socket-b');
  assert.equal(session.playing, true);
  assert.equal(session.clocks.active, true);

  const spectated = server.gameService.getGameForIdentity(gameId, {
    userId: carol.user.id
  });
  assert.equal(spectated.viewer.isPlayer, false);
  assert.equal(spectated.viewer.canSpectate, true);
  assert.throws(
    () =>
      server.gameService.applyMove({
        gameId,
        identity: { userId: carol.user.id },
        from: 'e2',
        to: 'e4'
      }),
    /participez/
  );

  server.gameService.finishSession(session, {
    result: '1-0',
    reason: 'resignation',
    winner: 'w'
  });

  const aliceRow = server.groups.findMember(group.id, alice.user.id);
  const bobRow = server.groups.findMember(group.id, bob.user.id);
  assert.ok(aliceRow.groupElo > 1400);
  assert.ok(bobRow.groupElo < 1400);
  assert.equal(aliceRow.wins, 1);
  assert.equal(bobRow.losses, 1);
  assert.equal(server.users.findById(alice.user.id).elo, 1200);
  assert.equal(server.users.findById(bob.user.id).elo, 1200);

  const row = server.games.findById(gameId);
  assert.equal(row.groupRated, true);
  assert.equal(row.eloApplied, true);
  assert.equal(row.eloWhiteDelta, 12);

  const history = await request(
    server.baseUrl,
    `/api/groups/${group.id}/history`,
    { jar: bob.jar }
  );
  assert.equal(history.status, 200);
  assert.equal(history.data.total, 1);
  assert.equal(history.data.games[0].id, gameId);
  assert.equal(history.data.games[0].groupRated, true);
});

test('bot de groupe non classe et expiration des attentes', async (t) => {
  const server = await setup(t);
  const alice = await register(server, 'Alice');
  const group = await createGroup(server, alice);

  const bot = await request(server.baseUrl, `/api/groups/${group.id}/games`, {
    method: 'POST',
    body: {
      opponent: 'bot',
      botId: 'apprenti',
      color: 'w',
      rated: true,
      timeControl: '5+0'
    },
    jar: alice.jar
  });
  assert.equal(bot.status, 201);
  assert.equal(bot.data.game.groupRated, false);
  assert.equal(bot.data.game.clocks, null);

  const botSession = server.gameService.sessions.get(bot.data.game.id);
  server.gameService.finishSession(botSession, {
    result: '1-0',
    reason: 'test',
    winner: 'w'
  });
  const memberAfterBot = server.groups.findMember(group.id, alice.user.id);
  assert.equal(memberAfterBot.wins, 0);
  assert.equal(memberAfterBot.losses, 0);

  const waiting = await request(
    server.baseUrl,
    `/api/groups/${group.id}/games`,
    {
      method: 'POST',
      body: { opponent: 'human', rated: false, timeControl: '10+0' },
      jar: alice.jar
    }
    );
  assert.equal(waiting.status, 201);

  const past = new Date(Date.now() - 60 * 1000).toISOString();
  server.db
    .prepare('UPDATE games SET waiting_expires_at = ? WHERE id = ?')
    .run(past, waiting.data.game.id);

  const bob = await register(server, 'Bob');
  await request(server.baseUrl, '/api/groups/join', {
    method: 'POST',
    body: { code: group.joinCode },
    jar: bob.jar
  });
  const lateJoin = await request(
    server.baseUrl,
    `/api/groups/${group.id}/games/${waiting.data.game.id}/join`,
    { method: 'POST', jar: bob.jar }
  );
  assert.equal(lateJoin.status, 409);
  assert.equal(server.games.findById(waiting.data.game.id).status, 'aborted');

  const games = await request(server.baseUrl, `/api/groups/${group.id}/games`, {
    jar: alice.jar
  });
  assert.equal(games.data.waiting.length, 0);
  assert.equal(server.games.findById(waiting.data.game.id).status, 'aborted');
});