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

async function createGame(server, jarA, jarB) {
  const created = await request(server.baseUrl, '/api/custom-games', {
    method: 'POST',
    body: { color: 'w', timeControl: 'none' },
    jar: jarA
  });
  assert.equal(created.status, 201);

  const joined = await request(
    server.baseUrl,
    `/api/custom-games/${created.data.room.code}/join`,
    { method: 'POST', jar: jarB }
  );
  assert.equal(joined.status, 201);
  return joined.data.game;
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

function emitAck(socket, event, payload, timeout = 4000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Ack attendu: ${event}`)), timeout);
    socket.emit(event, payload, (response) => {
      clearTimeout(timer);
      resolve(response);
    });
  });
}

function waitForEvent(socket, event, predicate = () => true, timeout = 6000) {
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

async function waitFor(predicate, timeout = 4000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('Condition non atteinte.');
}

test('deux joueurs jouent sans recevoir le curseur adverse et refusent un mauvais tour', async (t) => {
  const server = await setup(t);
  const alice = await register(server, 'Alice');
  const bob = await register(server, 'Bob');
  const game = await createGame(server, alice.jar, bob.jar);

  const socketA = await connect(server.baseUrl, alice.jar);
  const socketB = await connect(server.baseUrl, bob.jar);
  t.after(() => socketA.close());
  t.after(() => socketB.close());

  const joinedA = await emitAck(socketA, 'game:join', { gameId: game.id });
  assert.equal(joinedA.ok, true);
  assert.equal(joinedA.viewer.color, 'w');

  const connectedState = waitForEvent(
    socketA,
    'game:state',
    (state) => state.players.b.connected === true
  );
  const joinedB = await emitAck(socketB, 'game:join', { gameId: game.id });
  assert.equal(joinedB.ok, true);
  assert.equal(joinedB.viewer.color, 'b');
  await connectedState;

  const stateAtB = waitForEvent(socketB, 'game:state', (state) => state.history.length === 1);
  const moveA = await emitAck(socketA, 'game:move', {
    gameId: game.id,
    from: 'e2',
    to: 'e4'
  });
  assert.equal(moveA.ok, true);
  assert.equal((await stateAtB).turn, 'b');

  const stateAtA = waitForEvent(socketA, 'game:state', (state) => state.history.length === 2);
  const moveB = await emitAck(socketB, 'game:move', {
    gameId: game.id,
    from: 'e7',
    to: 'e5'
  });
  assert.equal(moveB.ok, true);
  assert.equal((await stateAtA).turn, 'w');

  const notYourTurn = await emitAck(socketA, 'game:move', {
    gameId: game.id,
    from: 'e2',
    to: 'e4'
  });
  assert.equal(notYourTurn.ok, false);
  assert.equal(notYourTurn.code, 'illegal_move');

  let cursorReceived = false;
  socketB.on('game:cursor', () => {
    cursorReceived = true;
  });
  socketA.volatile.emit('game:cursor', {
    gameId: game.id,
    x: 0.25,
    y: 0.75,
    visible: true
  });
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(cursorReceived, false);

  assert.equal(server.users.findById(alice.user.id).elo, 1200);
  assert.equal(server.users.findById(bob.user.id).elo, 1200);
});

test('accorde un delai de reconnexion puis declare forfait', async (t) => {
  const server = await setup(t);
  const alice = await register(server, 'Alice');
  const bob = await register(server, 'Bob');
  const game = await createGame(server, alice.jar, bob.jar);

  const socketA = await connect(server.baseUrl, alice.jar);
  const socketB = await connect(server.baseUrl, bob.jar);
  t.after(() => socketA.close());

  await emitAck(socketA, 'game:join', { gameId: game.id });
  await emitAck(socketB, 'game:join', { gameId: game.id });

  const disconnected = waitForEvent(
    socketA,
    'game:state',
    (state) => state.players.b.connected === false
  );
  socketB.close();
  const stateAfterDisconnect = await disconnected;
  assert.ok(stateAfterDisconnect.players.b.reconnectDeadline > Date.now());

  const finished = await waitForEvent(
    socketA,
    'game:state',
    (state) => state.status === 'finished' && state.resultReason === 'disconnect'
  );
  assert.equal(finished.result, '1-0');
  assert.equal(finished.winner, 'w');
  assert.equal(server.users.findById(alice.user.id).elo, 1200);
});

test('une reconnexion dans le delai annule le forfait', async (t) => {
  const server = await setup(t);
  const alice = await register(server, 'Alice');
  const bob = await register(server, 'Bob');
  const game = await createGame(server, alice.jar, bob.jar);

  const socketA = await connect(server.baseUrl, alice.jar);
  let socketB = await connect(server.baseUrl, bob.jar);
  t.after(() => socketA.close());
  t.after(() => socketB.close());

  await emitAck(socketA, 'game:join', { gameId: game.id });
  await emitAck(socketB, 'game:join', { gameId: game.id });

  const disconnected = waitForEvent(
    socketA,
    'game:state',
    (state) => state.players.b.connected === false
  );
  socketB.close();
  await disconnected;

  socketB = await connect(server.baseUrl, bob.jar);
  const reconnected = waitForEvent(
    socketA,
    'game:state',
    (state) => state.players.b.connected === true
  );
  const joined = await emitAck(socketB, 'game:join', { gameId: game.id });
  assert.equal(joined.ok, true);
  await reconnected;

  await new Promise((resolve) => setTimeout(resolve, 1200));
  assert.equal(server.gameService.sessions.get(game.id).status, 'active');
  assert.equal(server.users.findById(alice.user.id).elo, 1200);
});

test('refuse un curseur provenant d un non joueur', async (t) => {
  const server = await setup(t);
  const alice = await register(server, 'Alice');
  const bob = await register(server, 'Bob');
  const outsider = await register(server, 'Eve');
  const game = await createGame(server, alice.jar, bob.jar);

  const socketA = await connect(server.baseUrl, alice.jar);
  const socketB = await connect(server.baseUrl, bob.jar);
  const socketE = await connect(server.baseUrl, outsider.jar);
  t.after(() => socketA.close());
  t.after(() => socketB.close());
  t.after(() => socketE.close());

  await emitAck(socketA, 'game:join', { gameId: game.id });
  await emitAck(socketB, 'game:join', { gameId: game.id });

  let received = false;
  socketB.on('game:cursor', () => {
    received = true;
  });

  socketE.volatile.emit('game:cursor', {
    gameId: game.id,
    x: 0.5,
    y: 0.5,
    visible: true
  });

  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(received, false);
});

test('un spectateur de groupe recoit les curseurs des deux joueurs', async (t) => {
  const server = await setup(t);
  const alice = await register(server, 'Alice');
  const bob = await register(server, 'Bob');
  const carol = await register(server, 'Carol');

  const createdGroup = await request(server.baseUrl, '/api/groups', {
    method: 'POST',
    jar: alice.jar,
    body: {
      name: 'Spectateurs',
      description: '',
      icon: 'knight',
      initialElo: 1400,
      kFactor: 24
    }
  });
  assert.equal(createdGroup.status, 201);
  const group = createdGroup.data.group;

  await request(server.baseUrl, '/api/groups/join', {
    method: 'POST',
    jar: bob.jar,
    body: { code: group.joinCode }
  });
  await request(server.baseUrl, '/api/groups/join', {
    method: 'POST',
    jar: carol.jar,
    body: { code: group.joinCode }
  });

  const created = await request(server.baseUrl, `/api/groups/${group.id}/games`, {
    method: 'POST',
    jar: alice.jar,
    body: { opponent: 'human', rated: true, timeControl: '10+0', color: 'w' }
  });
  assert.equal(created.status, 201);
  const gameId = created.data.game.id;

  await request(server.baseUrl, `/api/groups/${group.id}/games/${gameId}/join`, {
    method: 'POST',
    jar: bob.jar
  });

  const socketA = await connect(server.baseUrl, alice.jar);
  const socketB = await connect(server.baseUrl, bob.jar);
  const socketC = await connect(server.baseUrl, carol.jar);
  t.after(() => socketA.close());
  t.after(() => socketB.close());
  t.after(() => socketC.close());

  const joinedA = await emitAck(socketA, 'game:join', { gameId });
  const joinedB = await emitAck(socketB, 'game:join', { gameId });
  const joinedC = await emitAck(socketC, 'game:join', { gameId });
  assert.equal(joinedA.viewer.color, 'w');
  assert.equal(joinedB.viewer.color, 'b');
  assert.equal(joinedC.viewer.canSpectate, true);

  const cursorAtSpectator = waitForEvent(socketC, 'game:cursor', (payload) => payload.visible === true);
  socketA.volatile.emit('game:cursor', {
    gameId,
    x: 0.25,
    y: 0.75,
    visible: true
  });
  const cursor = await cursorAtSpectator;
  assert.equal(cursor.color, 'w');
  assert.equal(cursor.x, 0.25);
  assert.equal(cursor.y, 0.75);
});