import test from 'node:test';
import assert from 'node:assert/strict';
import { io as createClient } from 'socket.io-client';
import { startTestServer } from './helpers/server.js';
import { createCookieJar, request } from './helpers/http.js';

async function setup(t) {
  const server = await startTestServer({
    BOT_WORKERS: '1',
    BOT_MOVE_DELAY_MS: '200',
    BOT_MAX_THINK_MS: '100'
  });
  t.after(() => server.close());
  return server;
}

async function register(server, username = 'Alice') {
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

async function createGame(server, jar, color = 'w') {
  const response = await request(server.baseUrl, '/api/games/bot', {
    method: 'POST',
    body: { botId: 'apprenti', color },
    jar
  });
  assert.equal(response.status, 201);
  return response.data.game;
}

function connect(baseUrl, jar) {
  return new Promise((resolve, reject) => {
    const socket = createClient(baseUrl, {
      transports: ['websocket'],
      extraHeaders: jar ? { Cookie: jar.header() } : {},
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
    const timer = setTimeout(() => reject(new Error(`Delai d ack depasse: ${event}`)), timeout);
    socket.emit(event, payload, (response) => {
      clearTimeout(timer);
      resolve(response);
    });
  });
}

function waitForState(socket, predicate = () => true, timeout = 5000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off('game:state', handler);
      reject(new Error('Etat de partie attendu non recu.'));
    }, timeout);

    function handler(state) {
      if (!predicate(state)) return;
      clearTimeout(timer);
      socket.off('game:state', handler);
      resolve(state);
    }

    socket.on('game:state', handler);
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

test('joint une partie, joue et recoit le coup du bot', async (t) => {
  const server = await setup(t);
  const { jar } = await register(server);
  const game = await createGame(server, jar);
  const socket = await connect(server.baseUrl, jar);
  t.after(() => socket.close());

  const joined = await emitAck(socket, 'game:join', { gameId: game.id });
  assert.equal(joined.ok, true);
  assert.equal(joined.viewer.color, 'w');
  assert.equal(joined.game.id, game.id);

  const botStatePromise = waitForState(socket, (state) => state.history.length >= 2);
  const moveResult = await emitAck(socket, 'game:move', {
    gameId: game.id,
    from: 'e2',
    to: 'e4'
  });
  assert.equal(moveResult.ok, true);
  assert.equal(moveResult.game.history.length, 1);

  const afterBot = await botStatePromise;
  assert.equal(afterBot.turn, 'w');
  assert.equal(afterBot.history.length, 2);
});

test('refuse un coup illegal et expose une erreur de partie', async (t) => {
  const server = await setup(t);
  const { jar } = await register(server);
  const game = await createGame(server, jar);
  const socket = await connect(server.baseUrl, jar);
  t.after(() => socket.close());

  await emitAck(socket, 'game:join', { gameId: game.id });
  const errorPromise = new Promise((resolve) => socket.once('game:error', resolve));

  const result = await emitAck(socket, 'game:move', {
    gameId: game.id,
    from: 'e2',
    to: 'e5'
  });

  assert.equal(result.ok, false);
  assert.equal(result.code, 'illegal_move');
  const error = await errorPromise;
  assert.equal(error.code, 'illegal_move');
  assert.match(error.message, /illégal/i);
});

test('abandonne une partie via le socket', async (t) => {
  const server = await setup(t);
  const { jar } = await register(server);
  const game = await createGame(server, jar);
  const socket = await connect(server.baseUrl, jar);
  t.after(() => socket.close());

  await emitAck(socket, 'game:join', { gameId: game.id });
  const result = await emitAck(socket, 'game:resign', { gameId: game.id });

  assert.equal(result.ok, true);
  assert.equal(result.game.status, 'finished');
  assert.equal(result.game.result, '0-1');
  assert.equal(result.game.resultReason, 'resignation');
});

test('refuse la jointure sans identite', async (t) => {
  const server = await setup(t);
  const { jar } = await register(server);
  const game = await createGame(server, jar);
  const socket = await connect(server.baseUrl, null);
  t.after(() => socket.close());

  const result = await emitAck(socket, 'game:join', { gameId: game.id });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'unauthorized');
});

test('met en pause a la deconnexion et reprend a la reconnexion', async (t) => {
  const server = await setup(t);
  const { jar } = await register(server);
  const game = await createGame(server, jar);

  const first = await connect(server.baseUrl, jar);
  await emitAck(first, 'game:join', { gameId: game.id });
  await emitAck(first, 'game:move', {
    gameId: game.id,
    from: 'e2',
    to: 'e4'
  });

  first.disconnect();
  await waitFor(() => server.gameService.sessions.get(game.id)?.status === 'paused');

  const second = await connect(server.baseUrl, jar);
  t.after(() => second.close());

  const botMove = waitForState(second, (state) => state.history.length >= 2);
  const joined = await emitAck(second, 'game:join', { gameId: game.id });

  assert.equal(joined.ok, true);
  assert.equal(joined.game.status, 'active');
  const state = await botMove;
  assert.equal(state.history.length, 2);
});