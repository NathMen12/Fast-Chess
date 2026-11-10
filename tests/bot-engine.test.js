import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { chooseBotMove, evaluatePosition } from '../server/bots/engine.js';
import { BOT_DEFINITIONS, getBotDefinition, listBotDefinitions } from '../server/bots/definitions.js';

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

test('les definitions de bots sont completes et uniques', () => {
  const ids = new Set();
  const styles = new Set();

  for (const bot of BOT_DEFINITIONS) {
    assert.ok(bot.id);
    assert.ok(bot.name);
    assert.ok(bot.description.length > 20);
    assert.ok(bot.level >= 1 && bot.level <= 4);
    assert.ok(bot.elo > 0);
    assert.ok(!ids.has(bot.id));
    ids.add(bot.id);
    styles.add(bot.style);
  }

  assert.ok(styles.has('aggressive'));
  assert.ok(styles.has('defensive'));
  assert.ok(styles.has('positional'));
  assert.ok(styles.has('random'));
  assert.equal(getBotDefinition('apprenti').name, 'Apprenti');
  assert.equal(getBotDefinition('inconnu'), null);
  assert.equal(listBotDefinitions().length, BOT_DEFINITIONS.length);
});

test('chaque niveau produit un coup legal', () => {
  for (const level of [1, 2, 3, 4]) {
    const move = chooseBotMove({
      fen: START_FEN,
      style: 'positional',
      level,
      maxThinkMs: 250,
      rng: () => 0.37
    });

    assert.ok(move, `niveau ${level}`);
    const chess = new Chess(START_FEN);
    assert.doesNotThrow(() =>
      chess.move({ from: move.from, to: move.to, ...(move.promotion ? { promotion: move.promotion } : {}) })
    );
    assert.equal(typeof move.nodes, 'number');
    assert.equal(typeof move.elapsedMs, 'number');
  }
});

test('le niveau le plus eleve trouve un mat en un', () => {
  const fen = '6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1';
  const move = chooseBotMove({
    fen,
    style: 'positional',
    level: 4,
    maxThinkMs: 500
  });

  assert.equal(move.san, 'Ra8#');
  assert.ok(move.score >= 90000);
});

test('le style aleatoire choisit vraiment parmi les coups legaux', () => {
  const chess = new Chess(START_FEN);
  const legal = new Set(chess.moves());
  const move = chooseBotMove({
    fen: START_FEN,
    style: 'random',
    level: 1,
    rng: () => 0
  });

  assert.ok(legal.has(move.san));
  assert.equal(move.depth, 0);
});

test('une position terminee ne produit aucun coup', () => {
  const checkmate = '7k/6Q1/6K1/8/8/8/8/8 b - - 0 1';
  assert.equal(chooseBotMove({ fen: checkmate, style: 'positional', level: 4 }), null);

  const stalemate = '7k/5K2/6Q1/8/8/8/8/8 b - - 0 1';
  assert.equal(chooseBotMove({ fen: stalemate, style: 'defensive', level: 3 }), null);
});

test('refuse une FEN vide', () => {
  assert.throws(() => chooseBotMove({ fen: '' }));
});

test('evalue la position initiale comme symetrique', () => {
  const chess = new Chess(START_FEN);
  const score = evaluatePosition(chess, 'positional');
  assert.ok(Math.abs(score) < 5);
});