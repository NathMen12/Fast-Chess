import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer } from './helpers/server.js';
import { createCookieJar, request } from './helpers/http.js';
import { connectSocket, waitForSocketEvent } from './helpers/socket.js';

async function setup(t) {
  const server = await startTestServer();
  t.after(() => server.close());
  return server;
}

async function register(server, username) {
  const jar = createCookieJar();
  const response = await request(server.baseUrl, '/api/auth/register', {
    method: 'POST',
    body: { displayName: username, handle: username.toLowerCase(), password: 'motdepasse123' },
    jar
  });
  assert.equal(response.status, 201);
  return { jar, user: response.data.user };
}

test('gere le cycle complet des amis et la presence temps reel', async (t) => {
  const server = await setup(t);
  const alice = await register(server, 'Alice');
  const bob = await register(server, 'Bob');
  const carol = await register(server, 'Carol');

  let socketA = await connectSocket(server.baseUrl, alice.jar);
  const socketB = await connectSocket(server.baseUrl, bob.jar);
  const socketC = await connectSocket(server.baseUrl, carol.jar);
  t.after(() => socketA.close());
  t.after(() => socketB.close());
  t.after(() => socketC.close());

  const initial = await request(server.baseUrl, '/api/friends', { jar: alice.jar });
  assert.equal(initial.status, 200);
  assert.equal(initial.data.friends.length, 0);

  const search = await request(server.baseUrl, '/api/friends/search?q=Bo', { jar: alice.jar });
  assert.equal(search.status, 200);
  assert.equal(search.data.results.length, 1);
  assert.equal(search.data.results[0].displayName, 'Bob');
  assert.equal(search.data.results[0].handle, 'bob');
  assert.equal(search.data.results[0].online, true);
  assert.equal(search.data.results[0].relation, 'none');

  const requestEvent = waitForSocketEvent(socketB, 'friend:request');
  const send = await request(server.baseUrl, '/api/friends/requests', {
    method: 'POST',
    body: { handle: 'bob' },
    jar: alice.jar
  });
  assert.equal(send.status, 201);
  assert.equal(send.data.status, 'pending');

  const incomingEvent = await requestEvent;
  assert.equal(incomingEvent.from.displayName, 'Alice');

  const requests = await request(server.baseUrl, '/api/friends/requests', { jar: bob.jar });
  assert.equal(requests.data.incoming.length, 1);
  const requestId = requests.data.incoming[0].id;

  const acceptedEvent = waitForSocketEvent(socketA, 'friend:accepted');
  const accept = await request(
    server.baseUrl,
    `/api/friends/requests/${requestId}/accept`,
    { method: 'POST', jar: bob.jar }
  );
  assert.equal(accept.status, 200);
  assert.equal(accept.data.friend.displayName, 'Alice');
  const acceptedPayload = await acceptedEvent;
  assert.equal(acceptedPayload.friend.displayName, 'Bob');

  const bobFriends = await request(server.baseUrl, '/api/friends', { jar: bob.jar });
  assert.equal(bobFriends.data.friends[0].displayName, 'Alice');
  assert.equal(bobFriends.data.friends[0].online, true);

  const relation = await request(server.baseUrl, '/api/friends/search?q=Ali', { jar: bob.jar });
  assert.equal(relation.data.results[0].relation, 'friends');

  const duplicate = await request(server.baseUrl, '/api/friends/requests', {
    method: 'POST',
    body: { handle: 'bob' },
    jar: alice.jar
  });
  assert.equal(duplicate.status, 409);

  const offlineEvent = waitForSocketEvent(
    socketB,
    'friend:presence',
    (payload) => payload.userId === alice.user.id && payload.online === false
  );
  socketA.close();
  await offlineEvent;

  let retry = null;
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const response = await request(server.baseUrl, '/api/friends', { jar: bob.jar });
    const friend = response.data.friends.find((entry) => entry.id === alice.user.id);
    if (friend && friend.online === false) {
      retry = response;
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  assert.ok(retry);

  const onlineEvent = waitForSocketEvent(
    socketB,
    'friend:presence',
    (payload) => payload.userId === alice.user.id && payload.online === true
  );
  socketA = await connectSocket(server.baseUrl, alice.jar);
  t.after(() => socketA.close());
  await onlineEvent;

  const removedEvent = waitForSocketEvent(
    socketA,
    'friend:removed',
    (payload) => payload.user.id === bob.user.id
  );
  const remove = await request(server.baseUrl, `/api/friends/${alice.user.id}`, {
    method: 'DELETE',
    jar: bob.jar
  });
  assert.equal(remove.status, 204);
  await removedEvent;

  const refusedEvent = waitForSocketEvent(
    socketC,
    'friend:refused',
    (payload) => payload.user.id === bob.user.id
  );
  const carolRequest = await request(server.baseUrl, '/api/friends/requests', {
    method: 'POST',
    body: { handle: 'bob' },
    jar: carol.jar
  });
  assert.equal(carolRequest.status, 201);
  const bobRequests = await request(server.baseUrl, '/api/friends/requests', { jar: bob.jar });
  const carolRequestId = bobRequests.data.incoming[0].id;
  const decline = await request(
    server.baseUrl,
    `/api/friends/requests/${carolRequestId}/decline`,
    { method: 'POST', jar: bob.jar }
  );
  assert.equal(decline.status, 204);
  await refusedEvent;

  const selfRequest = await request(server.baseUrl, '/api/friends/requests', {
    method: 'POST',
    body: { handle: 'alice' },
    jar: alice.jar
  });
  assert.equal(selfRequest.status, 409);

  const badSearch = await request(server.baseUrl, '/api/friends/search?q=x', {
    jar: alice.jar
  });
  assert.equal(badSearch.status, 400);

  const anonymous = await request(server.baseUrl, '/api/friends');
  assert.equal(anonymous.status, 401);
});