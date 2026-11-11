import test from 'node:test';
import assert from 'node:assert/strict';
import { io as createClient } from 'socket.io-client';
import { startTestServer } from './helpers/server.js';
import { createCookieJar, request } from './helpers/http.js';

async function setup(t) {
  const server = await startTestServer({
    DISCONNECT_GRACE_SECONDS: '1',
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

function connect(baseUrl, jar) {
  return new Promise((resolve, reject) => {
    const socket = createClient(baseUrl, {
      transports: ['websocket'],
      extraHeaders: { Cookie: jar.header() },
      reconnection: false,
      forceNew: true
    });

    const timer = setTimeout(() => {
      socket.close();
      reject(new Error('Delai de connexion socket depasse.'));
    }, 3000);

    socket.once('connect', () => {
      clearTimeout(timer);
      resolve(socket);
    });
    socket.once('connect_error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

function emitAck(socket, event, payload, timeout = 5000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Ack attendu: ${event}`)), timeout);
    socket.emit(event, payload, (response) => {
      clearTimeout(timer);
      resolve(response);
    });
  });
}

function waitForEvent(socket, event, predicate = () => true, timeout = 8000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`Evenement attendu: ${event}`));
    }, timeout);

    function handler(payload) {
      if (!predicate(payload)) return;
      clearTimeout(timer);
      socket.off(event, handler);
      resolve(payload);
    }

    socket.on(event, handler);
  });
}

async function waitFor(predicate, timeout = 5000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('Condition non atteinte.');
}

async function matchPlayers(socketA, socketB, mode) {
  const matchedA = waitForEvent(socketA, 'queue:matched');
  const matchedB = waitForEvent(socketB, 'queue:matched');
  const queueA = await emitAck(socketA, 'queue:join', { mode });
  const queueB = await emitAck(socketB, 'queue:join', { mode });
  assert.equal(queueA.ok, true);
  assert.equal(queueB.ok, true);
  return { matchA: await matchedA, matchB: await matchedB };
}

test('apparie deux joueurs, demarre la pendule et applique l ELO', async (t) => {
  const server = await setup(t);
  const alice = await register(server, 'Alice');
  const bob = await register(server, 'Bob');
  const socketA = await connect(server.baseUrl, alice.jar);
  const socketB = await connect(server.baseUrl, bob.jar);
  t.after(() => socketA.close());
  t.after(() => socketB.close());

  const { matchA, matchB } = await matchPlayers(socketA, socketB, 'ranked');
  assert.equal(matchA.gameId, matchB.gameId);
  assert.equal(matchA.mode, 'ranked');

  const session = server.gameService.sessions.get(matchA.gameId);
  assert.equal(session.playing, false);
  assert.equal(session.clocks.active, false);

  const joinedA = await emitAck(socketA, 'game:join', { gameId: matchA.gameId });
  assert.equal(joinedA.ok, true);
  assert.equal(session.playing, false);

  await emitAck(socketB, 'game:join', { gameId: matchB.gameId });
  await waitFor(() => session.playing === true);
  assert.equal(session.clocks.active, true);

  const blockedQueue = await emitAck(socketA, 'queue:join', { mode: 'ranked' });
  assert.equal(blockedQueue.ok, false);
  assert.equal(blockedQueue.code, 'conflict');

  const whiteUser = matchA.color === 'w' ? alice.user : bob.user;
  const blackUser = matchA.color === 'w' ? bob.user : alice.user;
  const blackSocket = matchA.color === 'w' ? socketB : socketA;

  const finished = await emitAck(blackSocket, 'game:resign', { gameId: matchA.gameId });
  assert.equal(finished.ok, true);
  assert.equal(finished.game.status, 'finished');
  assert.equal(finished.game.result, '1-0');
  assert.equal(finished.game.elo.applied, true);

  assert.equal(server.users.findById(whiteUser.id).elo, 1216);
  assert.equal(server.users.findById(blackUser.id).elo, 1184);

  const history = await request(
    server.baseUrl,
    '/api/me/games',
    { jar: matchA.color === 'w' ? alice.jar : bob.jar }
  );
  assert.equal(history.data.games[0].mode, 'ranked');
  assert.equal(history.data.games[0].outcome, 'win');
  assert.equal(history.data.games[0].eloDelta, 16);
});

test('termine la partie au temps ecoule', async (t) => {
  const server = await setup(t);
  const alice = await register(server, 'Alice');
  const bob = await register(server, 'Bob');
  const socketA = await connect(server.baseUrl, alice.jar);
  const socketB = await connect(server.baseUrl, bob.jar);
  t.after(() => socketA.close());
  t.after(() => socketB.close());

  const { matchA, matchB } = await matchPlayers(socketA, socketB, 'ranked');
  await emitAck(socketA, 'game:join', { gameId: matchA.gameId });
  await emitAck(socketB, 'game:join', { gameId: matchB.gameId });

  const session = server.gameService.sessions.get(matchA.gameId);
  await waitFor(() => session.playing === true);

  session.clocks.whiteMs = 5;
  session.clocks.turnStartedAt = performance.now() - 1000;
  session.clocks.turn = 'w';
  server.gameService.tickClocks();

  assert.equal(session.status, 'finished');
  assert.equal(session.result, '0-1');
  assert.equal(session.resultReason, 'timeout');
  assert.equal(session.eloApplied, true);

  const whiteUser = matchA.color === 'w' ? alice.user : bob.user;
  const blackUser = matchA.color === 'w' ? bob.user : alice.user;
  assert.equal(server.users.findById(whiteUser.id).elo, 1184);
  assert.equal(server.users.findById(blackUser.id).elo, 1216);
});

test('la file entrainement cree une partie sans ELO', async (t) => {
  const server = await setup(t);
  const alice = await register(server, 'Alice');
  const bob = await register(server, 'Bob');
  const socketA = await connect(server.baseUrl, alice.jar);
  const socketB = await connect(server.baseUrl, bob.jar);
  t.after(() => socketA.close());
  t.after(() => socketB.close());

  const { matchA, matchB } = await matchPlayers(socketA, socketB, 'training');
  const session = server.gameService.sessions.get(matchA.gameId);
  assert.equal(session.mode, 'training');
  assert.equal(session.clocks, null);

  await emitAck(socketA, 'game:join', { gameId: matchA.gameId });
  await emitAck(socketB, 'game:join', { gameId: matchB.gameId });
  await waitFor(() => session.playing === true);

  const blackSocket = matchA.color === 'w' ? socketB : socketA;
  const finished = await emitAck(blackSocket, 'game:resign', { gameId: matchA.gameId });
  assert.equal(finished.ok, true);
  assert.equal(finished.game.result, '1-0');
  assert.equal(finished.game.elo, null);

  assert.equal(server.users.findById(alice.user.id).elo, 1200);
  assert.equal(server.users.findById(bob.user.id).elo, 1200);
});

test('refuse la file a un invite et accepte une recherche apres la partie', async (t) => {
  const server = await setup(t);
  const alice = await register(server, 'Alice');
  const bob = await register(server, 'Bob');
  const socketA = await connect(server.baseUrl, alice.jar);
  const socketB = await connect(server.baseUrl, bob.jar);
  const guestJar = createCookieJar();
  await request(server.baseUrl, '/api/auth/guest', { method: 'POST', jar: guestJar });
  const guestSocket = await connect(server.baseUrl, guestJar);
  t.after(() => socketA.close());
  t.after(() => socketB.close());
  t.after(() => guestSocket.close());

  const guestQueue = await emitAck(guestSocket, 'queue:join', { mode: 'ranked' });
  assert.equal(guestQueue.ok, false);
  assert.equal(guestQueue.code, 'unauthorized');

  const { matchA, matchB } = await matchPlayers(socketA, socketB, 'ranked');
  await emitAck(socketA, 'game:join', { gameId: matchA.gameId });
  await emitAck(socketB, 'game:join', { gameId: matchB.gameId });

  const blackSocket = matchA.color === 'w' ? socketB : socketA;
  await emitAck(blackSocket, 'game:resign', { gameId: matchA.gameId });

  const rejoin = await emitAck(socketA, 'queue:join', { mode: 'training' });
  assert.equal(rejoin.ok, true);
  const leave = await emitAck(socketA, 'queue:leave', { mode: 'training' });
  assert.equal(leave.ok, true);
});

test('une deconnexion prolongee donne la victoire et applique l ELO', async (t) => {
  const server = await setup(t);
  const alice = await register(server, 'Alice');
  const bob = await register(server, 'Bob');
  const socketA = await connect(server.baseUrl, alice.jar);
  const socketB = await connect(server.baseUrl, bob.jar);
  t.after(() => socketA.close());

  const { matchA, matchB } = await matchPlayers(socketA, socketB, 'ranked');
  await emitAck(socketA, 'game:join', { gameId: matchA.gameId });
  await emitAck(socketB, 'game:join', { gameId: matchB.gameId });

  const session = server.gameService.sessions.get(matchA.gameId);
  await waitFor(() => session.playing === true);

const whiteSocket = matchA.color === 'w' ? socketA : socketB;
  const blackSocket = matchA.color === 'w' ? socketB : socketA;
  const finished = waitForEvent(
    whiteSocket,
    'game:state',
    (state) => state.status === 'finished',
    6000
  );
  blackSocket.close();
  const finishedState = await finished;

  assert.equal(session.status, 'finished');
  assert.equal(finishedState.result, '1-0');
  assert.equal(finishedState.resultReason, 'disconnect');
  assert.equal(server.users.findById(alice.user.id).elo, matchA.color === 'w' ? 1216 : 1184);
  assert.equal(server.users.findById(bob.user.id).elo, matchA.color === 'w' ? 1184 : 1216);
});

test('si les deux joueurs se deconnectent, aucun ELO n est applique', async (t) => {
  const server = await setup(t);
  const alice = await register(server, 'Alice');
  const bob = await register(server, 'Bob');
  const socketA = await connect(server.baseUrl, alice.jar);
  const socketB = await connect(server.baseUrl, bob.jar);

  const { matchA, matchB } = await matchPlayers(socketA, socketB, 'ranked');
  await emitAck(socketA, 'game:join', { gameId: matchA.gameId });
  await emitAck(socketB, 'game:join', { gameId: matchB.gameId });

  const session = server.gameService.sessions.get(matchA.gameId);
  await waitFor(() => session.playing === true);

  socketA.close();
  socketB.close();

  await waitFor(() => session.status === 'aborted', 5000);
  assert.equal(session.resultReason, 'both_disconnected');
  assert.equal(server.users.findById(alice.user.id).elo, 1200);
  assert.equal(server.users.findById(bob.user.id).elo, 1200);
});
