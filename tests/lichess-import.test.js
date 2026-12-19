import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  findZstdFrameOffset,
  hasZstdFrame,
  revalidateImportedPuzzles,
  validateImportedMatPuzzle,
  validateMatLine
} from '../server/lichess-import.js';

test('accepte un en-tete Zstd precede d une frame skippable Lichess', () => {
  const lichessHeader = Buffer.from('502a4d1804000000e9aa860028b52ffd', 'hex');
  assert.equal(hasZstdFrame(lichessHeader), true);
  assert.equal(findZstdFrameOffset(lichessHeader), 12);
  assert.equal(hasZstdFrame(Buffer.from('28b52ffd', 'hex')), true);
  assert.equal(findZstdFrameOffset(Buffer.from('28b52ffd', 'hex')), 0);
  assert.equal(hasZstdFrame(Buffer.from('not a zstd file')), false);
  assert.equal(findZstdFrameOffset(Buffer.from('not a zstd file')), -1);
  assert.equal(hasZstdFrame(Buffer.alloc(0)), false);

  const truncatedSkippable = Buffer.from('502a4d1804000000', 'hex');
  assert.equal(hasZstdFrame(truncatedSkippable), false);
  assert.equal(findZstdFrameOffset(truncatedSkippable), -1);
});

test('valide uniquement les lignes qui mettent le roi adverse en mat', () => {
  assert.equal(
    validateMatLine('2r2rk1/6pp/3Q1q2/8/3N1B2/6P1/PP1K3P/5R2 b - - 0 24', ['f6d6', 'f4d6', 'f8f1']),
    null
  );

  const mateIn1 = validateMatLine(
    'r4rk1/pp3ppp/8/2bqp2Q/3N4/P2Bn2P/1PPN1P2/R1B2RK1 b - - 0 15',
    ['d5g2']
  );
  assert.deepEqual(mateIn1, { moves: 1, kind: 'mate_in_1', mateIn: 1 });

  const mateIn2 = validateMatLine(
    '6k1/5ppp/r1p5/p1n1rP2/8/2P2N1P/2P3P1/3R2K1 w - - 0 22',
    ['d1d8', 'e5e8', 'd8e8']
  );
  assert.deepEqual(mateIn2, { moves: 2, kind: 'mate_in_2', mateIn: 2 });
});

test('rejette un probleme importe dont le theme de mat ne correspond pas a la ligne', () => {
  const validated = validateImportedMatPuzzle({
    fen: '6k1/5ppp/r1p5/p1n1rP2/8/2P2N1P/2P3P1/3R2K1 w - - 0 22',
    solution: ['d1d8', 'e5e8', 'd8e8'],
    expectedLevel: 'hard',
    lichessMateIn: 3,
    theme: 'Mat en trois coups',
    levels: ['very_easy', 'easy', 'medium', 'hard', 'expert']
  });
  assert.equal(validated, null);
});

test('la revalidation supprime les imports non mat et corrige les metadonnees', () => {
  const deleted = [];
  const updated = [];
  const rows = [
    {
      id: 'lichess-bad',
      fen: '2r2rk1/6pp/3Q1q2/8/3N1B2/6P1/PP1K3P/5R2 b - - 0 24',
      solution_json: '["f6d6","f4d6","f8f1"]',
      kind: 'lichess',
      mate_in: null,
      theme: 'Avantage'
    },
    {
      id: 'lichess-good',
      fen: 'r4rk1/pp3ppp/8/2bqp2Q/3N4/P2Bn2P/1PPN1P2/R1B2RK1 b - - 0 15',
      solution_json: '["d5g2"]',
      kind: 'lichess',
      mate_in: null,
      theme: 'Avantage'
    }
  ];
  const puzzles = {
    listImported: () => rows,
    deleteById: (id) => deleted.push(id),
    updateMetadata: (id, data) => updated.push({ id, ...data })
  };

  const result = revalidateImportedPuzzles({
    puzzles,
    logger: null,
    now: '2026-12-17T00:00:00.000Z'
  });

  assert.equal(result.scanned, 2);
  assert.equal(result.kept, 1);
  assert.equal(result.deleted, 1);
  assert.equal(result.updated, 1);
  assert.deepEqual(deleted, ['lichess-bad']);
  assert.equal(updated[0].id, 'lichess-good');
  assert.equal(updated[0].kind, 'mate_in_1');
  assert.equal(updated[0].mateIn, 1);
  assert.equal(updated[0].theme, 'Mat en 1 coup');
});

test('le script signale proprement un fichier Lichess invalide sans crash non gere', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'fast-chess-import-'));
  const invalidFile = path.join(dir, 'invalid.csv.zst');
  const dbPath = path.join(dir, 'test.db');
  await writeFile(invalidFile, 'not a zstd file');

  try {
    const result = await new Promise((resolve) => {
      const child = spawn(
        process.execPath,
        ['scripts/import-lichess-puzzles.mjs', '--file', invalidFile],
        {
          cwd: process.cwd(),
          env: {
            ...process.env,
            NODE_ENV: 'test',
            JWT_SECRET: 'a'.repeat(48),
            DB_PATH: dbPath
          },
          windowsHide: true
        }
      );
      let output = '';
      child.stdout.on('data', (chunk) => {
        output += chunk;
      });
      child.stderr.on('data', (chunk) => {
        output += chunk;
      });
      child.on('exit', (code) => resolve({ code, output }));
    });

    assert.equal(result.code, 1);
    assert.match(result.output, /invalide/i);
    assert.doesNotMatch(result.output, /Unhandled 'error' event/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
