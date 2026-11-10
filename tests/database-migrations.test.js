import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { loadConfig } from '../server/config.js';
import { openDatabase } from '../server/db/index.js';
import { createUsersRepository } from '../server/db/users.js';
import { baseEnv, silentLogger } from './helpers/env.js';

function temporaryDatabasePath() {
  return path.join(os.tmpdir(), `fast-chess-${randomUUID()}.db`);
}

function cleanup(file) {
  for (const suffix of ['', '-wal', '-shm']) {
    try {
      fs.rmSync(`${file}${suffix}`, { force: true });
    } catch {
      // Nettoyage best effort.
    }
  }
}

test('applique la migration utilisateurs et reste idempotent', () => {
  const file = temporaryDatabasePath();
  const config = loadConfig(baseEnv({ DB_PATH: file }));

  try {
    const first = openDatabase({ config, logger: silentLogger() });
    assert.equal(first.pragma('user_version', { simple: true }), 3);
    assert.ok(
      first.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'games'").get()
    );
    assert.ok(
      first
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'friend_requests'")
        .get()
    );

    const users = createUsersRepository(first);
    const created = users.create({
      username: 'Alice',
      passwordHash: 'hash',
      elo: 1200
    });
    assert.equal(created.username, 'Alice');
    first.close();

    const second = openDatabase({ config, logger: silentLogger() });
    assert.equal(second.pragma('user_version', { simple: true }), 3);
    assert.equal(second.prepare('SELECT COUNT(*) AS total FROM users').get().total, 1);
    second.close();

    const reopened = openDatabase({ config, logger: silentLogger() });
    const repository = createUsersRepository(reopened);
    assert.equal(repository.findByUsername('alice').elo, 1200);
    assert.throws(() =>
      repository.create({ username: 'ALICE', passwordHash: 'autre', elo: 1200 })
    );
    reopened.close();
  } finally {
    cleanup(file);
  }
});

test('le depot utilisateurs ne divulgue pas le mot de passe par defaut', () => {
  const config = loadConfig(baseEnv({ DB_PATH: ':memory:' }));
  const db = openDatabase({ config, logger: silentLogger() });
  const users = createUsersRepository(db);

  try {
    const user = users.create({ username: 'Bob', passwordHash: 'secret-hash', elo: 1200 });
    const publicUser = users.toPublic(user);
    assert.equal(publicUser.username, 'Bob');
    assert.equal(publicUser.passwordHash, undefined);
    assert.equal(publicUser.createdAt, user.createdAt);
  } finally {
    db.close();
  }
});