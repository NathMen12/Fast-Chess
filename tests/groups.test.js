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

function groupBody(overrides = {}) {
  return {
    name: 'Test Group',
    description: 'Description',
    icon: 'knight',
    initialElo: 1400,
    kFactor: 24,
    ...overrides
  };
}

async function createGroup(server, owner, name = 'Test Group') {
  const response = await request(server.baseUrl, '/api/groups', {
    method: 'POST',
    body: groupBody({ name }),
    jar: owner.jar
  });
  assert.equal(response.status, 201);
  return response.data.group;
}

test('cree un groupe, rejoint par code et applique les permissions', async (t) => {
  const server = await setup(t);
  const alice = await register(server, 'Alice');
  const bob = await register(server, 'Bob');

  const created = await request(server.baseUrl, '/api/groups', {
    method: 'POST',
    body: groupBody(),
    jar: alice.jar
  });
  assert.equal(created.status, 201);
  assert.equal(created.data.group.myRole, 'owner');
  assert.match(created.data.group.joinCode, /^[A-Z0-9]{8}$/);
  const groupId = created.data.group.id;

  const forbidden = await request(server.baseUrl, `/api/groups/${groupId}`, {
    jar: bob.jar
  });
  assert.equal(forbidden.status, 403);

  const joined = await request(server.baseUrl, '/api/groups/join', {
    method: 'POST',
    body: { code: created.data.group.joinCode },
    jar: bob.jar
  });
  assert.equal(joined.status, 200);
  assert.equal(joined.data.group.myRole, 'member');

  const list = await request(server.baseUrl, '/api/groups', { jar: bob.jar });
  assert.equal(list.data.groups.length, 1);
  assert.equal(list.data.groups[0].id, groupId);

  const members = await request(server.baseUrl, `/api/groups/${groupId}/members`, {
    jar: alice.jar
  });
  assert.equal(members.status, 200);
  assert.equal(members.data.members.length, 2);
  assert.ok(members.data.members.every((member) => member.online === false));

  const forbiddenUpdate = await request(server.baseUrl, `/api/groups/${groupId}`, {
    method: 'PATCH',
    body: groupBody({ name: 'Nope' }),
    jar: bob.jar
  });
  assert.equal(forbiddenUpdate.status, 403);

  const updated = await request(server.baseUrl, `/api/groups/${groupId}`, {
    method: 'PATCH',
    body: groupBody({ name: 'Groupe Modifie', kFactor: 32 }),
    jar: alice.jar
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.data.group.name, 'Groupe Modifie');
  assert.equal(updated.data.group.kFactor, 32);
  assert.equal(updated.data.group.initialElo, 1400);

  const leaderboard = await request(
    server.baseUrl,
    `/api/groups/${groupId}/leaderboard`,
    { jar: bob.jar }
  );
  assert.equal(leaderboard.data.members[0].role, 'owner');
  assert.equal(leaderboard.data.members[1].groupElo, 1400);
});

test('refuse les icones de groupe retirees', async (t) => {
  const server = await setup(t);
  const alice = await register(server, 'Alice');

  for (const icon of ['crown', 'shield', 'star', 'flame', 'trophy', 'team']) {
    const response = await request(server.baseUrl, '/api/groups', {
      method: 'POST',
      body: groupBody({ name: `Groupe ${icon}`, icon }),
      jar: alice.jar
    });
    assert.equal(response.status, 400);
  }
});

test('protege le code, la connexion par code et les comptes de groupe', async (t) => {
  const server = await setup(t);
  const alice = await register(server, 'Alice');
  const bob = await register(server, 'Bob');

  const created = await request(server.baseUrl, '/api/groups', {
    method: 'POST',
    body: groupBody(),
    jar: alice.jar
  });
  const groupId = created.data.group.id;

  const access = await request(server.baseUrl, `/api/groups/${groupId}/access`, {
    method: 'POST',
    body: { displayName: 'Group Guest' },
    jar: alice.jar
  });
  assert.equal(access.status, 201);
  assert.match(access.data.code, /^[A-Z0-9]{8}$/);
  assert.equal(access.data.member.isGroupOnly, true);

  const groupJar = createCookieJar();
  const login = await request(server.baseUrl, '/api/groups/access/login', {
    method: 'POST',
    body: { code: access.data.code },
    jar: groupJar
  });
  assert.equal(login.status, 200);
  assert.equal(login.data.user.isGroupOnly, true);

  const me = await request(server.baseUrl, '/api/auth/me', { jar: groupJar });
  assert.equal(me.data.user.handle, login.data.user.handle);

  const forbiddenAccount = await request(server.baseUrl, '/api/account', {
    jar: groupJar
  });
  assert.equal(forbiddenAccount.status, 403);

  const forbiddenFriends = await request(server.baseUrl, '/api/friends', {
    jar: groupJar
  });
  assert.equal(forbiddenFriends.status, 403);

  const forbiddenCreate = await request(server.baseUrl, '/api/groups', {
    method: 'POST',
    body: groupBody({ name: 'Second Group' }),
    jar: groupJar
  });
  assert.equal(forbiddenCreate.status, 403);

  const groups = await request(server.baseUrl, '/api/groups', { jar: groupJar });
  assert.equal(groups.data.groups.length, 1);
  assert.equal(groups.data.groups[0].id, groupId);

  const regenerated = await request(
    server.baseUrl,
    `/api/groups/${groupId}/regenerate-code`,
    { method: 'POST', jar: alice.jar }
  );
  assert.equal(regenerated.status, 200);
  assert.notEqual(regenerated.data.group.joinCode, created.data.group.joinCode);

  const oldCode = await request(server.baseUrl, '/api/groups/join', {
    method: 'POST',
    body: { code: created.data.group.joinCode },
    jar: bob.jar
  });
  assert.equal(oldCode.status, 404);

  const newCode = await request(server.baseUrl, '/api/groups/join', {
    method: 'POST',
    body: { code: regenerated.data.group.joinCode },
    jar: bob.jar
  });
  assert.equal(newCode.status, 200);
});

test('met a jour ELO, role et supprime le groupe', async (t) => {
  const server = await setup(t);
  const alice = await register(server, 'Alice');
  const bob = await register(server, 'Bob');

  const created = await request(server.baseUrl, '/api/groups', {
    method: 'POST',
    body: groupBody(),
    jar: alice.jar
  });
  const groupId = created.data.group.id;
  await request(server.baseUrl, '/api/groups/join', {
    method: 'POST',
    body: { code: created.data.group.joinCode },
    jar: bob.jar
  });

  const members = await request(server.baseUrl, `/api/groups/${groupId}/members`, {
    jar: alice.jar
  });
  const bobMember = members.data.members.find((member) => member.handle === 'bob');

  const elo = await request(
    server.baseUrl,
    `/api/groups/${groupId}/members/${bobMember.memberId}/elo`,
    {
      method: 'PATCH',
      body: { elo: 1600 },
      jar: alice.jar
    }
  );
  assert.equal(elo.status, 200);
  assert.equal(elo.data.member.groupElo, 1600);

  const forbiddenElo = await request(
    server.baseUrl,
    `/api/groups/${groupId}/members/${bobMember.memberId}/elo`,
    {
      method: 'PATCH',
      body: { elo: 1800 },
      jar: bob.jar
    }
  );
  assert.equal(forbiddenElo.status, 403);

  const promoted = await request(
    server.baseUrl,
    `/api/groups/${groupId}/members/${bobMember.memberId}/role`,
    {
      method: 'PATCH',
      body: { role: 'admin' },
      jar: alice.jar
    }
  );
  assert.equal(promoted.status, 200);
  assert.equal(promoted.data.member.role, 'admin');

  const adminForbiddenDelete = await request(server.baseUrl, `/api/groups/${groupId}`, {
    method: 'DELETE',
    jar: bob.jar
  });
  assert.equal(adminForbiddenDelete.status, 403);

  const deleted = await request(server.baseUrl, `/api/groups/${groupId}`, {
    method: 'DELETE',
    jar: alice.jar
  });
  assert.equal(deleted.status, 204);
  assert.equal(server.groups.findById(groupId), null);
});

test('upload une icône personnalisée et refuse les formats non autorisés', async (t) => {
  const server = await setup(t);
  const alice = await register(server, 'Alice');
  const bob = await register(server, 'Bob');
  const group = await createGroup(server, alice);
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  const upload = await fetch(
    `${server.baseUrl}/api/groups/${group.id}/icon`,
    {
      method: 'POST',
      headers: {
        'content-type': 'image/png',
        cookie: alice.jar.header()
      },
      body: png
    }
  );
  assert.equal(upload.status, 200);
  const uploadData = await upload.json();
  assert.equal(uploadData.group.iconUrl?.includes('/icon'), true);

  const icon = await fetch(
    `${server.baseUrl}/api/groups/${group.id}/icon`,
    { headers: { cookie: alice.jar.header() } }
  );
  assert.equal(icon.status, 200);
  assert.match(icon.headers.get('content-type'), /image\/png/);

  const invalid = await fetch(
    `${server.baseUrl}/api/groups/${group.id}/icon`,
    {
      method: 'POST',
      headers: {
        'content-type': 'image/svg+xml',
        cookie: alice.jar.header()
      },
      body: '<svg></svg>'
    }
  );
  assert.equal(invalid.status, 400);

  const forbidden = await fetch(
    `${server.baseUrl}/api/groups/${group.id}/icon`,
    {
      method: 'POST',
      headers: {
        'content-type': 'image/png',
        cookie: bob.jar.header()
      },
      body: png
    }
  );
  assert.equal(forbidden.status, 403);
});

test('exclut les comptes de groupe du classement et des profils publics', async (t) => {
  const server = await setup(t);
  const alice = await register(server, 'Alice');
  const bob = await register(server, 'Bob');
  const group = await createGroup(server, alice);

  const access = await request(server.baseUrl, `/api/groups/${group.id}/access`, {
    method: 'POST',
    body: { displayName: 'Group Guest' },
    jar: alice.jar
  });
  assert.equal(access.status, 201);
  const guestHandle = access.data.member.handle;

  const leaderboard = await request(server.baseUrl, '/api/leaderboard', {
    jar: bob.jar
  });
  assert.equal(leaderboard.status, 200);
  assert.equal(
    leaderboard.data.players.some((player) => player.handle === guestHandle),
    false
  );

  const userPage = await request(server.baseUrl, `/api/users/${guestHandle}`);
  assert.equal(userPage.status, 404);

  const playerPage = await request(server.baseUrl, `/api/players/${guestHandle}`);
  assert.equal(playerPage.status, 404);

  const guestJar = createCookieJar();
  const guestLogin = await request(server.baseUrl, '/api/groups/access/login', {
    method: 'POST',
    body: { code: access.data.code },
    jar: guestJar
  });
  assert.equal(guestLogin.status, 200);

  const guestLeaderboard = await request(server.baseUrl, '/api/leaderboard', {
    jar: guestJar
  });
  assert.equal(guestLeaderboard.status, 403);
});