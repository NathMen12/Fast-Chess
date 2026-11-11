import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../server/config.js';
import { openDatabase } from '../server/db/index.js';
import { createUsersRepository } from '../server/db/users.js';
import { createFriendsRepository } from '../server/db/friends.js';
import { baseEnv, silentLogger } from './helpers/env.js';

function setup() {
  const config = loadConfig(baseEnv({ DB_PATH: ':memory:' }));
  const db = openDatabase({ config, logger: silentLogger() });
  const users = createUsersRepository(db);
  const friends = createFriendsRepository(db);

  const alice = users.create({ handle: 'alice', displayName: 'Alice', passwordHash: 'hash', elo: 1200 });
  const bob = users.create({ handle: 'bob', displayName: 'Bob', passwordHash: 'hash', elo: 1200 });
  const carol = users.create({ handle: 'carol', displayName: 'Carol', passwordHash: 'hash', elo: 1200 });

  return { db, users, friends, alice, bob, carol };
}

test('gere une demande, acceptation et suppression d ami', () => {
  const { db, friends, alice, bob } = setup();
  try {
    assert.equal(friends.relationBetween(alice.id, bob.id), 'none');
    const request = friends.sendRequest(alice.id, bob.id);
    assert.equal(request.status, 'pending_out');
    assert.equal(friends.relationBetween(alice.id, bob.id), 'pending_out');
    assert.equal(friends.relationBetween(bob.id, alice.id), 'pending_in');

    assert.equal(friends.sendRequest(alice.id, bob.id).created, false);
    assert.equal(friends.incoming(bob.id).length, 1);
    assert.equal(friends.outgoing(alice.id).length, 1);

    const accepted = friends.accept(request.requestId, bob.id);
    assert.ok(accepted);
    assert.equal(friends.areFriends(alice.id, bob.id), true);
    assert.deepEqual(friends.friendIds(alice.id), [bob.id]);
    assert.equal(friends.list(alice.id)[0].displayName, 'Bob');
    assert.equal(friends.incoming(bob.id).length, 0);

    assert.equal(friends.removeFriend(alice.id, bob.id), true);
    assert.equal(friends.areFriends(alice.id, bob.id), false);
  } finally {
    db.close();
  }
});

test('accepte automatiquement une demande croisee', () => {
  const { db, friends, alice, bob } = setup();
  try {
    friends.sendRequest(alice.id, bob.id);
    const result = friends.sendRequest(bob.id, alice.id);

    assert.equal(result.status, 'accepted');
    assert.equal(friends.areFriends(alice.id, bob.id), true);
    assert.equal(friends.incoming(alice.id).length, 0);
    assert.equal(friends.incoming(bob.id).length, 0);
  } finally {
    db.close();
  }
});

test('refuse et supprime une demande', () => {
  const { db, friends, alice, bob, carol } = setup();
  try {
    const request = friends.sendRequest(alice.id, carol.id);
    const declined = friends.decline(request.requestId, carol.id);
    assert.ok(declined);
    assert.equal(friends.relationBetween(alice.id, carol.id), 'none');
    assert.equal(friends.decline(request.requestId, carol.id), null);
    assert.equal(friends.sendRequest(alice.id, carol.id).status, 'pending_out');
  } finally {
    db.close();
  }
});

test('protege les acceptations et refus par destinataire', () => {
  const { db, friends, alice, bob, carol } = setup();
  try {
    const request = friends.sendRequest(alice.id, bob.id);
    assert.equal(friends.accept(request.requestId, carol.id), null);
    assert.equal(friends.decline(request.requestId, carol.id), null);
    assert.equal(friends.accept(999999, bob.id), null);
  } finally {
    db.close();
  }
});

test('recherche les joueurs par prefixe sans inclure soi-meme', () => {
  const { db, users, alice, bob, carol } = setup();
  try {
    const results = users.search('a', { excludeId: alice.id, limit: 10 });
    assert.ok(results.some((user) => user.displayName === 'Bob') === false);
    const all = users.search('b', { excludeId: alice.id, limit: 10 });
    assert.deepEqual(all.map((user) => user.displayName), ['Bob']);
    assert.equal(all[0].passwordHash, undefined);

    const carolResults = users.search('car', { excludeId: alice.id, limit: 10 });
    assert.deepEqual(carolResults.map((user) => user.displayName), ['Carol']);
    assert.equal(users.search('z', { excludeId: alice.id }).length, 0);
  } finally {
    db.close();
  }
});
