import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';

test('better-sqlite3 fonctionne sur cette version de Node', () => {
  const db = new Database(':memory:');
  db.pragma('journal_mode = MEMORY');
  db.pragma('foreign_keys = ON');

  db.exec('CREATE TABLE parties (id INTEGER PRIMARY KEY, mode TEXT NOT NULL)');
  const insert = db.prepare('INSERT INTO parties (mode) VALUES (?)');
  insert.run('classe');

  const row = db.prepare('SELECT mode FROM parties WHERE id = ?').get(1);
  assert.equal(row.mode, 'classe');

  db.close();
});
