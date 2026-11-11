import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../server/config.js';
import { Matchmaking } from '../server/game/matchmaking.js';
import { baseEnv, silentLogger } from './helpers/env.js';

function buildContext(t, overrides = {}) {
  const config = loadConfig(
    baseEnv({
      QUEUE_BASE_RANGE: '100',
      QUEUE_RANGE_STEP: '100',
      QUEUE_RANGE_INTERVAL_SECONDS: '1',
      QUEUE_MAX_RANGE: '600',
      ...overrides
    })
  );

  const users = new Map();
  const active = new Set();
  const created = [];
  const notifications = [];
  let counter = 0;

  const usersRepository = {
    findById(id) {
      return users.get(id) ?? null;
    }
  };

  const gameService = {
    hasActiveHumanGame(userId) {
      return active.has(userId);
    },
    createHumanGame({ mode, players }) {
      const id = `game${++counter}`;
      active.add(players[0].id);
      active.add(players[1].id);
      created.push({ id, mode, players });
      return {
        game: { id },
        colors: {
          [players[0].id]: 'w',
          [players[1].id]: 'b'
        }
      };
    }
  };

  const matchmaking = new Matchmaking({
    config,
    logger: silentLogger(),
    users: usersRepository,
    gameService,
    autoTick: false,
    notify(userId, event, payload) {
      notifications.push({ userId, event, payload });
    }
  });

  t.after(() => matchmaking.close());

  function addUser(id, username, elo) {
    const user = {
      id,
      handle: username.toLowerCase(),
      displayName: username,
      elo
    };
    users.set(id, user);
    return user;
  }

  return {
    config,
    matchmaking,
    users,
    active,
    created,
    notifications,
    addUser
  };
}

test('apparie deux joueurs de niveau proche', (t) => {
  const context = buildContext(t);
  const alice = context.addUser(1, 'Alice', 1200);
  const bob = context.addUser(2, 'Bob', 1230);

  context.matchmaking.join(alice, 'ranked', 's1', 1000);
  context.matchmaking.join(bob, 'ranked', 's2', 1000);
  context.matchmaking.tick(1000);

  assert.equal(context.created.length, 1);
  assert.equal(context.created[0].mode, 'ranked');
  const matches = context.notifications.filter((entry) => entry.event === 'queue:matched');
  assert.equal(matches.length, 2);
  assert.equal(matches[0].payload.url, '/game/game1');
  assert.equal(context.matchmaking.queues.ranked.size, 0);
});

test('elargit progressivement la tolerance ELO', (t) => {
  const context = buildContext(t);
  const alice = context.addUser(1, 'Alice', 1200);
  const bob = context.addUser(2, 'Bob', 1600);

  context.matchmaking.join(alice, 'ranked', 's1', 0);
  context.matchmaking.join(bob, 'ranked', 's2', 0);

  context.matchmaking.tick(0);
  assert.equal(context.created.length, 0);

  context.matchmaking.tick(3000);
  assert.equal(context.created.length, 1);
});

test('apparie la file entrainement sans contrainte ELO', (t) => {
  const context = buildContext(t);
  const alice = context.addUser(1, 'Alice', 800);
  const bob = context.addUser(2, 'Bob', 2100);

  context.matchmaking.join(alice, 'training', 's1', 0);
  context.matchmaking.join(bob, 'training', 's2', 0);
  context.matchmaking.tick(0);

  assert.equal(context.created.length, 1);
  assert.equal(context.created[0].mode, 'training');
});

test('ne duplique pas une entree et respecte l ordre d arrivee', (t) => {
  const context = buildContext(t);
  const alice = context.addUser(1, 'Alice', 1200);
  const bob = context.addUser(2, 'Bob', 1200);
  const carol = context.addUser(3, 'Carol', 1200);

  context.matchmaking.join(alice, 'ranked', 's1', 0);
  context.matchmaking.join(alice, 'ranked', 's1', 10);
  assert.equal(context.matchmaking.queues.ranked.size, 1);

  context.matchmaking.join(bob, 'ranked', 's2', 20);
  context.matchmaking.join(carol, 'ranked', 's3', 30);
  context.matchmaking.tick(30);

  assert.equal(context.created.length, 1);
  assert.deepEqual(
    context.created[0].players.map((player) => player.displayName),
    ['Alice', 'Bob']
  );
});

test('refuse la file si une partie humaine est deja active', (t) => {
  const context = buildContext(t);
  const alice = context.addUser(1, 'Alice', 1200);
  context.active.add(alice.id);

  assert.throws(() => context.matchmaking.join(alice, 'ranked', 's1', 0));
});

test('retire de la file a la deconnexion et a l annulation', (t) => {
  const context = buildContext(t);
  const alice = context.addUser(1, 'Alice', 1200);
  const bob = context.addUser(2, 'Bob', 1200);

  context.matchmaking.join(alice, 'ranked', 'socket-a', 0);
  context.matchmaking.join(bob, 'training', 'socket-b', 0);
  context.matchmaking.leaveSocket('socket-a');
  assert.equal(context.matchmaking.queues.ranked.size, 0);

  context.matchmaking.leave(bob.id, 'training');
  assert.equal(context.matchmaking.queues.training.size, 0);
});

test('annule les entrees devenues occupees par une autre partie', (t) => {
  const context = buildContext(t);
  const alice = context.addUser(1, 'Alice', 1200);
  context.matchmaking.join(alice, 'ranked', 's1', 0);
  context.active.add(alice.id);
  context.matchmaking.tick(0);

  assert.equal(context.matchmaking.queues.ranked.size, 0);
  assert.ok(
    context.notifications.some(
      (entry) => entry.userId === alice.id && entry.event === 'queue:error'
    )
  );
});