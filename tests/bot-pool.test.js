import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { createBotPool } from '../server/bots/pool.js';

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const logger = { info() {}, alert() {}, error() {}, fatal() {} };

function assertLegal(fen, move) {
  const chess = new Chess(fen);
  const legal = chess.moves({ verbose: true }).some(
    (candidate) =>
      candidate.from === move.from &&
      candidate.to === move.to &&
      (candidate.promotion ?? null) === (move.promotion ?? null)
  );
  assert.ok(legal, `coup illegal ${move.from}${move.to}${move.promotion ?? ''}`);
}

test('execute un calcul dans un worker', async (t) => {
  const pool = createBotPool({ size: 1, logger });
  t.after(() => pool.close());

  const move = await pool.run({
    fen: START_FEN,
    style: 'positional',
    level: 2,
    maxThinkMs: 120
  });

  assert.ok(move);
  assertLegal(START_FEN, move);
  assert.equal(pool.size, 1);
});

test('traite plusieurs demandes concurrentes puis se ferme', async (t) => {
  const pool = createBotPool({ size: 2, logger });
  t.after(() => pool.close());

  const tasks = [
    pool.run({ fen: START_FEN, style: 'aggressive', level: 1, maxThinkMs: 100 }),
    pool.run({ fen: START_FEN, style: 'defensive', level: 2, maxThinkMs: 150 }),
    pool.run({ fen: START_FEN, style: 'positional', level: 1, maxThinkMs: 100 })
  ];

  const results = await Promise.all(tasks);
  for (const move of results) assertLegal(START_FEN, move);

  await pool.close();
  await assert.rejects(() =>
    pool.run({ fen: START_FEN, style: 'random', level: 1 })
  );
});