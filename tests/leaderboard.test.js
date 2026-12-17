import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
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

function setElo(server, userId, elo) {
  server.db.prepare('UPDATE users SET elo = ? WHERE id = ?').run(elo, userId);
}

function insertGame(server, white, black, result, mode = 'ranked', endedAt = new Date().toISOString()) {
  const id = randomUUID();
  server.db
    .prepare(
      `INSERT INTO games (
         id, mode, status, white_user_id, black_user_id, white_name, black_name,
         turn, fen, pgn, moves_json, result, result_reason, elo_applied,
         elo_white_delta, elo_black_delta, created_at, updated_at, ended_at
       ) VALUES (
         @id, @mode, 'finished', @whiteId, @blackId, @whiteName, @blackName,
         'w', 'start', '', '[]', @result, 'test', @eloApplied,
         10, -10, @endedAt, @endedAt, @endedAt
       )`
    )
    .run({
      id,
      mode,
      whiteId: white.id,
      blackId: black.id,
      whiteName: white.displayName,
      blackName: black.displayName,
      result,
      eloApplied: mode === 'ranked' ? 1 : 0,
      endedAt
    });
  return id;
}

test('classe les joueurs par ELO et expose les statistiques', async (t) => {
  const server = await setup(t);
  const alice = await register(server, 'Alice');
  const bob = await register(server, 'Bob');
  const carol = await register(server, 'Carol');

  setElo(server, alice.user.id, 1500);
  setElo(server, bob.user.id, 1300);
  setElo(server, carol.user.id, 1800);

  insertGame(server, alice.user, bob.user, '1-0', 'ranked', '2026-11-10T10:00:00.000Z');
  insertGame(server, carol.user, alice.user, '1/2-1/2', 'ranked', '2026-11-10T11:00:00.000Z');
  insertGame(server, alice.user, bob.user, '1-0', 'custom', '2026-11-10T12:00:00.000Z');

  const publicList = await request(server.baseUrl, '/api/leaderboard');
  assert.equal(publicList.status, 200);
  assert.equal(publicList.data.total, 3);
  assert.equal(publicList.data.me, null);
  assert.deepEqual(
    publicList.data.players.map((player) => [player.rank, player.handle, player.elo]),
    [
      [1, 'carol', 1800],
      [2, 'alice', 1500],
      [3, 'bob', 1300]
    ]
  );

  const aliceRow = publicList.data.players.find((player) => player.handle === 'alice');
  assert.equal(aliceRow.wins, 1);
  assert.equal(aliceRow.draws, 1);
  assert.equal(aliceRow.losses, 0);
  assert.equal(aliceRow.games, 2);
  assert.equal(aliceRow.winRate, 50);

  const bobRow = publicList.data.players.find((player) => player.handle === 'bob');
  assert.equal(bobRow.wins, 0);
  assert.equal(bobRow.losses, 1);

  const carolRow = publicList.data.players.find((player) => player.handle === 'carol');
  assert.equal(carolRow.draws, 1);

  const withMe = await request(server.baseUrl, '/api/leaderboard', { jar: alice.jar });
  assert.equal(withMe.data.me.rank, 2);
  assert.equal(withMe.data.me.handle, 'alice');
  assert.equal(withMe.data.me.winRate, 50);

  const search = await request(server.baseUrl, '/api/leaderboard?q=ALI');
  assert.equal(search.status, 200);
  assert.equal(search.data.total, 1);
  assert.equal(search.data.players[0].handle, 'alice');
  assert.equal(search.data.query, 'ALI');

  const noMatch = await request(server.baseUrl, '/api/leaderboard?q=zzz');
  assert.equal(noMatch.data.players.length, 0);
  assert.equal(noMatch.data.total, 0);
});

test('expose le profil public et les dernieres parties classees', async (t) => {
  const server = await setup(t);
  const alice = await register(server, 'Alice');
  const bob = await register(server, 'Bob');
  const carol = await register(server, 'Carol');

  setElo(server, alice.user.id, 1500);
  setElo(server, bob.user.id, 1300);
  setElo(server, carol.user.id, 1800);

  insertGame(server, alice.user, bob.user, '1-0', 'ranked', '2026-11-10T10:00:00.000Z');
  insertGame(server, carol.user, alice.user, '1/2-1/2', 'ranked', '2026-11-10T11:00:00.000Z');

  const profile = await request(server.baseUrl, '/api/players/alice');
  assert.equal(profile.status, 200);
  assert.equal(profile.data.player.handle, 'alice');
  assert.equal(profile.data.player.rank, 2);
  assert.equal(profile.data.player.wins, 1);
  assert.equal(profile.data.player.draws, 1);
  assert.equal(profile.data.player.games, 2);

  assert.equal(profile.data.recentGames.length, 2);
  const [latest, previous] = profile.data.recentGames;
  assert.equal(latest.outcome, 'draw');
  assert.equal(latest.opponent.handle, 'carol');
  assert.equal(previous.outcome, 'win');
  assert.equal(previous.opponent.handle, 'bob');
  assert.equal(previous.eloDelta, 10);

  const missing = await request(server.baseUrl, '/api/players/inconnu');
  assert.equal(missing.status, 404);

  const page = await request(server.baseUrl, '/players/alice');
  assert.equal(page.status, 200);

  const leaderboardPage = await request(server.baseUrl, '/leaderboard');
  assert.equal(leaderboardPage.status, 200);
});

test('un joueur masque disparait du classement mondial mais garde son profil public', async (t) => {
  const server = await setup(t);
  const alice = await register(server, 'Alice');
  const bob = await register(server, 'Bob');
  const carol = await register(server, 'Carol');

  setElo(server, alice.user.id, 1500);
  setElo(server, bob.user.id, 1300);
  setElo(server, carol.user.id, 1800);

  const hidden = await request(server.baseUrl, '/api/account/leaderboard-visibility', {
    method: 'PATCH',
    jar: alice.jar,
    body: { hidden: true }
  });
  assert.equal(hidden.status, 200);
  assert.equal(hidden.data.user.leaderboardHidden, true);

  const publicList = await request(server.baseUrl, '/api/leaderboard');
  assert.equal(publicList.status, 200);
  assert.equal(publicList.data.total, 2);
  assert.deepEqual(
    publicList.data.players.map((player) => [player.rank, player.handle]),
    [
      [1, 'carol'],
      [2, 'bob']
    ]
  );

  const withMe = await request(server.baseUrl, '/api/leaderboard', { jar: alice.jar });
  assert.equal(withMe.data.me, null);

  const search = await request(server.baseUrl, '/api/leaderboard?q=ali');
  assert.equal(search.data.players.length, 0);

  const profile = await request(server.baseUrl, '/api/players/alice');
  assert.equal(profile.status, 200);
  assert.equal(profile.data.player.leaderboardHidden, true);
  assert.equal(profile.data.player.rank, null);
});

test('un profil masque conserve ses statistiques et la recherche expose le total', async (t) => {
  const server = await setup(t);
  const alice = await register(server, 'Alice');
  const bob = await register(server, 'Bob');
  const aline = await register(server, 'Aline');

  insertGame(server, alice.user, bob.user, '1-0');
  await request(server.baseUrl, '/api/account/leaderboard-visibility', {
    method: 'PATCH',
    jar: alice.jar,
    body: { hidden: true }
  });

  const profile = await request(server.baseUrl, '/api/players/alice');
  assert.equal(profile.status, 200);
  assert.equal(profile.data.player.rank, null);
  assert.equal(profile.data.player.wins, 1);
  assert.equal(profile.data.player.losses, 0);
  assert.equal(profile.data.player.games, 1);
  assert.equal(profile.data.recentGames.length, 1);

  const search = await request(server.baseUrl, '/api/leaderboard?q=ali');
  assert.equal(search.status, 200);
  assert.equal(search.data.players.length, 1);
  assert.equal(search.data.players[0].handle, aline.user.handle);
  assert.equal(search.data.total, 1);
});