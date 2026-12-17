import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import Database from 'better-sqlite3';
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

test('applique les migrations et reste idempotent', () => {
  const file = temporaryDatabasePath();
  const config = loadConfig(baseEnv({ DB_PATH: file }));

  try {
    const first = openDatabase({ config, logger: silentLogger() });
    assert.equal(first.pragma('user_version', { simple: true }), 11);
    assert.ok(
      first.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'games'").get()
    );
assert.ok(
      first
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'friend_requests'")
        .get()
    );
    const userColumns = first
      .prepare('PRAGMA table_info(users)')
      .all()
      .map((column) => column.name);
    assert.ok(userColumns.includes('is_admin'));
    assert.ok(userColumns.includes('status'));
    assert.ok(userColumns.includes('suspended_at'));
    assert.ok(userColumns.includes('suspended_reason'));
    assert.ok(userColumns.includes('leaderboard_hidden'));
    assert.ok(
      first
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'game_cursors'")
        .get()
    );

    const users = createUsersRepository(first);
    const created = users.create({
      handle: 'alice',
      displayName: 'Alice',
      passwordHash: 'hash',
      elo: 1200
    });
    assert.equal(created.handle, 'alice');
    assert.equal(created.displayName, 'Alice');
    first.close();

    const second = openDatabase({ config, logger: silentLogger() });
    assert.equal(second.pragma('user_version', { simple: true }), 11);
    assert.equal(second.prepare('SELECT COUNT(*) AS total FROM users').get().total, 1);
    second.close();

    const reopened = openDatabase({ config, logger: silentLogger() });
    const repository = createUsersRepository(reopened);
    assert.equal(repository.findByHandle('alice').elo, 1200);
    assert.throws(() =>
      repository.create({
        handle: 'alice',
        displayName: 'Alicia',
        passwordHash: 'autre',
        elo: 1200
      })
    );
    reopened.close();
  } finally {
    cleanup(file);
  }
});

test('migre un compte existant vers handle minuscule et nom affiche', () => {
  const file = temporaryDatabasePath();
  const config = loadConfig(baseEnv({ DB_PATH: file }));

  try {
    const legacy = new Database(file);
    legacy.exec(
      fs.readFileSync(
        path.join(process.cwd(), 'server', 'db', 'migrations', '001_users.sql'),
        'utf8'
      )
    );
    legacy
      .prepare(
        `INSERT INTO users (username, password_hash, elo, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run('LegacyName', 'hash', 1200, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
    legacy.pragma('user_version = 1');
    legacy.close();

    const migrated = openDatabase({ config, logger: silentLogger() });
    assert.equal(migrated.pragma('user_version', { simple: true }), 11);

    const row = migrated
      .prepare('SELECT username, display_name, session_version FROM users WHERE id = 1')
      .get();
    assert.equal(row.username, 'legacyname');
    assert.equal(row.display_name, 'LegacyName');
    assert.equal(row.session_version, 0);

    const users = createUsersRepository(migrated);
    const user = users.findByHandle('legacyname');
    assert.equal(user.displayName, 'LegacyName');
    assert.equal(user.sessionVersion, 0);
    migrated.close();
  } finally {
    cleanup(file);
  }
});

test('le depot utilisateurs ne divulgue pas le mot de passe par defaut', () => {
  const config = loadConfig(baseEnv({ DB_PATH: ':memory:' }));
  const db = openDatabase({ config, logger: silentLogger() });
  const users = createUsersRepository(db);

  try {
    const user = users.create({
      handle: 'bob',
      displayName: 'Bob',
      passwordHash: 'secret-hash',
      elo: 1200
    });
    const publicUser = users.toPublic(user);
    assert.equal(publicUser.handle, 'bob');
    assert.equal(publicUser.displayName, 'Bob');
    assert.equal(publicUser.passwordHash, undefined);
    assert.equal(publicUser.createdAt, user.createdAt);
  } finally {
    db.close();
  }
});
