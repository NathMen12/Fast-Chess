import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer } from './helpers/server.js';
import { createCookieJar, request } from './helpers/http.js';
import {
  connectSocket,
  emitAck,
  waitForSocketEvent,
  waitFor
} from './helpers/socket.js';

async function setup(t) {
  const server = await startTestServer({ DISCONNECT_GRACE_SECONDS: '1' });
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

async function befriend(server, first, second) {
  const send = await request(server.baseUrl, '/api/friends/requests', {
    method: 'POST',
    body: { handle: second.user.handle },
    jar: first.jar
  });
  assert.equal(send.status, 201);
  const requests = await request(server.baseUrl, '/api/friends/requests', {
    jar: second.jar
  });
  const requestId = requests.data.incoming[0].id;
  const accept = await request(
    server.baseUrl,
    `/api/friends/requests/${requestId}/accept`,
    { method: 'POST', jar: second.jar }
  );
  assert.equal(accept.status, 200);
}

async function joinGame(socket, gameId) {
  const response = await emitAck(socket, 'game:join', { gameId });
  assert.equal(response.ok, true);
  return response;
}

test('invitation personnalisee acceptee, partie lancee et sans ELO', async (t) => {
  const server = await setup(t);
  const alice = await register(server, 'Alice');
  const bob = await register(server, 'Bob');
  const socketA = await connectSocket(server.baseUrl, alice.jar);
  const socketB = await connectSocket(server.baseUrl, bob.jar);
  t.after(() => socketA.close());
  t.after(() => socketB.close());

  await befriend(server, alice, bob);

  const received = waitForSocketEvent(socketB, 'invite:received');
  const created = await request(server.baseUrl, '/api/invites', {
    method: 'POST',
    body: { friendId: bob.user.id, mode: 'custom' },
    jar: alice.jar
  });
  assert.equal(created.status, 201);
  assert.ok(created.data.invite.id);
  assert.ok(created.data.roomCode);
  const invite = await received;
  assert.equal(invite.mode, 'custom');
  assert.equal(invite.from.displayName, 'Alice');

  const resolved = waitForSocketEvent(
    socketA,
    'invite:resolved',
    (payload) => payload.status === 'accepted'
  );
  const accepted = await request(
    server.baseUrl,
    `/api/invites/${invite.id}/accept`,
    { method: 'POST', jar: bob.jar }
  );
  assert.equal(accepted.status, 200);
  assert.equal(accepted.data.accepted, true);
  assert.equal(accepted.data.mode, 'custom');
  assert.ok(accepted.data.url.startsWith('/game/'));

  const resolvedPayload = await resolved;
  assert.equal(resolvedPayload.url, accepted.data.url);

  const gameId = accepted.data.url.split('/').pop();
  const session = server.gameService.sessions.get(gameId);
  assert.equal(session.mode, 'custom');
  assert.deepEqual(
    [session.players.w.name, session.players.b.name].sort(),
    ['Alice', 'Bob']
  );

  await joinGame(socketA, gameId);
  await joinGame(socketB, gameId);
  await waitFor(() => session.playing === true);

  const blackSocket = session.players.b.userId === alice.user.id ? socketA : socketB;
  const finished = await emitAck(blackSocket, 'game:resign', { gameId });
  assert.equal(finished.ok, true);
  assert.equal(finished.game.result, '1-0');
  assert.equal(finished.game.elo, null);
  assert.equal(server.users.findById(alice.user.id).elo, 1200);
  assert.equal(server.users.findById(bob.user.id).elo, 1200);
});

test('invitation entrainement acceptee cree une partie sans pendule', async (t) => {
  const server = await setup(t);
  const alice = await register(server, 'Alice');
  const bob = await register(server, 'Bob');
  const socketA = await connectSocket(server.baseUrl, alice.jar);
  const socketB = await connectSocket(server.baseUrl, bob.jar);
  t.after(() => socketA.close());
  t.after(() => socketB.close());

  await befriend(server, alice, bob);

  const received = waitForSocketEvent(socketB, 'invite:received');
  await request(server.baseUrl, '/api/invites', {
    method: 'POST',
    body: { friendId: bob.user.id, mode: 'training' },
    jar: alice.jar
  });
  const invite = await received;

  const resolved = waitForSocketEvent(
    socketA,
    'invite:resolved',
    (payload) => payload.status === 'accepted'
  );
  const accepted = await request(
    server.baseUrl,
    `/api/invites/${invite.id}/accept`,
    { method: 'POST', jar: bob.jar }
  );
  assert.equal(accepted.status, 200);
  assert.equal(accepted.data.mode, 'training');
  await resolved;

  const gameId = accepted.data.url.split('/').pop();
  const session = server.gameService.sessions.get(gameId);
  assert.equal(session.mode, 'training');
  assert.equal(session.clocks, null);

  await joinGame(socketA, gameId);
  await joinGame(socketB, gameId);
  await waitFor(() => session.playing === true);

  const activeInvite = await request(server.baseUrl, '/api/invites', {
    method: 'POST',
    body: { friendId: bob.user.id, mode: 'training' },
    jar: alice.jar
  });
  assert.equal(activeInvite.status, 409);
});

test('refuse les invitations hors ligne, non amis ou mal dirigees', async (t) => {
  const server = await setup(t);
  const alice = await register(server, 'Alice');
  const bob = await register(server, 'Bob');
  const carol = await register(server, 'Carol');
  const socketA = await connectSocket(server.baseUrl, alice.jar);
  let socketB = await connectSocket(server.baseUrl, bob.jar);
  const socketC = await connectSocket(server.baseUrl, carol.jar);
  t.after(() => socketA.close());
  t.after(() => socketB.close());
  t.after(() => socketC.close());

  await befriend(server, alice, bob);

  const nonFriend = await request(server.baseUrl, '/api/invites', {
    method: 'POST',
    body: { friendId: carol.user.id, mode: 'custom' },
    jar: alice.jar
  });
  assert.equal(nonFriend.status, 403);

  const received = waitForSocketEvent(socketB, 'invite:received');
  const created = await request(server.baseUrl, '/api/invites', {
    method: 'POST',
    body: { friendId: bob.user.id, mode: 'custom' },
    jar: alice.jar
  });
  const invite = await received;

  const wrongTarget = await request(
    server.baseUrl,
    `/api/invites/${invite.id}/accept`,
    { method: 'POST', jar: carol.jar }
  );
  assert.equal(wrongTarget.status, 403);

  const declared = await request(
    server.baseUrl,
    `/api/invites/${invite.id}/decline`,
    { method: 'POST', jar: bob.jar }
  );
  assert.equal(declared.status, 200);
  assert.equal(declared.data.accepted, false);

  const canceledRoom = await request(
    server.baseUrl,
    `/api/custom-games/${created.data.roomCode}`,
    { jar: alice.jar }
  );
  assert.equal(canceledRoom.status, 404);

  socketB.close();
  await waitFor(() => server.presence.isOnline(bob.user.id) === false);

  const offline = await request(server.baseUrl, '/api/invites', {
    method: 'POST',
    body: { friendId: bob.user.id, mode: 'training' },
    jar: alice.jar
  });
  assert.equal(offline.status, 409);

  const badMode = await request(server.baseUrl, '/api/invites', {
    method: 'POST',
    body: { friendId: bob.user.id, mode: 'ranked' },
    jar: alice.jar
  });
  assert.equal(badMode.status, 400);

  const anonymous = await request(server.baseUrl, '/api/invites', {
    method: 'POST',
    body: { friendId: bob.user.id, mode: 'training' }
  });
  assert.equal(anonymous.status, 401);
});