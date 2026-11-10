import test from 'node:test';
import assert from 'node:assert/strict';
import { ChessGame } from '../server/game/chess-game.js';
import { ChessMoveError } from '../server/utils/errors.js';

test('une nouvelle partie commence aux Blancs', () => {
  const game = new ChessGame();
  const snapshot = game.snapshot();

  assert.equal(snapshot.turn, 'w');
  assert.equal(snapshot.moveNumber, 1);
  assert.equal(snapshot.history.length, 0);
  assert.equal(snapshot.result.result, '*');
  assert.equal(snapshot.inCheck, false);
});

test('applique un coup legal et renvoie les details', () => {
  const game = new ChessGame();
  const move = game.applyMove({ from: 'e2', to: 'e4' });

  assert.equal(move.san, 'e4');
  assert.equal(move.color, 'w');
  assert.equal(move.piece, 'p');
  assert.equal(move.turn, 'b');
  assert.match(move.fen, /^rnbqkbnr\/pppppppp\/8\/8\/4P3\//);
  assert.equal(game.history().length, 1);
});

test('refuse un coup illegal et un format invalide', () => {
  const game = new ChessGame();

  assert.throws(() => game.applyMove({ from: 'e2', to: 'e5' }), ChessMoveError);
  assert.throws(() => game.applyMove({ from: 'z9', to: 'e4' }), ChessMoveError);
  assert.throws(() => game.applyMove({ from: 'e2', to: 'e2' }), ChessMoveError);
  assert.equal(game.history().length, 0);
});

test('gere le roque avec ses drapeaux', () => {
  const game = new ChessGame();
  for (const [from, to] of [
    ['e2', 'e4'],
    ['e7', 'e5'],
    ['g1', 'f3'],
    ['b8', 'c6'],
    ['f1', 'c4'],
    ['g8', 'f6']
  ]) {
    game.applyMove({ from, to });
  }

  const castle = game.applyMove({ from: 'e1', to: 'g1' });
  assert.equal(castle.san, 'O-O');
  assert.match(castle.flags, /k/);
  assert.equal(game.snapshot().turn, 'b');
});

test('exige une promotion et accepte une piece choisie', () => {
  const game = new ChessGame({ fen: '7k/4P3/8/8/8/8/P7/K7 w - - 0 1' });

  assert.throws(() => game.applyMove({ from: 'e7', to: 'e8' }), (error) => {
    assert.equal(error.code, 'promotion_required');
    return true;
  });

  assert.throws(
    () => game.applyMove({ from: 'e7', to: 'e8', promotion: 'x' }),
    (error) => {
      assert.equal(error.code, 'invalid_promotion');
      return true;
    }
  );

  const move = game.applyMove({ from: 'e7', to: 'e8', promotion: 'n' });
  assert.equal(move.promotion, 'n');
  assert.equal(move.isGameOver, false);
});

test('detecte un echec et mat', () => {
  const game = new ChessGame();
  for (const [from, to] of [
    ['f2', 'f3'],
    ['e7', 'e5'],
    ['g2', 'g4']
  ]) {
    game.applyMove({ from, to });
  }

  const mate = game.applyMove({ from: 'd8', to: 'h4' });
  assert.equal(mate.isGameOver, true);
  assert.equal(mate.checkSquare, 'e1');
  assert.equal(mate.result.result, '0-1');
  assert.equal(mate.result.reason, 'checkmate');
  assert.equal(mate.result.winner, 'b');

  assert.throws(() => game.applyMove({ from: 'e1', to: 'f2' }), (error) => {
    assert.equal(error.code, 'game_over');
    return true;
  });
});

test('detecte le pat', () => {
  const game = new ChessGame({ fen: '7k/5K2/6Q1/8/8/8/8/8 b - - 0 1' });
  const snapshot = game.snapshot();

  assert.equal(snapshot.isGameOver, true);
  assert.equal(snapshot.result.result, '1/2-1/2');
  assert.equal(snapshot.result.reason, 'stalemate');
});

test('detecte le materiel insuffisant', () => {
  const game = new ChessGame({ fen: '8/8/8/8/8/8/8/K6k w - - 0 1' });
  const snapshot = game.snapshot();

  assert.equal(snapshot.result.result, '1/2-1/2');
  assert.equal(snapshot.result.reason, 'insufficient_material');
});

test('conserve une partie PGN et ses en-tetes', () => {
  const game = new ChessGame({
    headers: {
      Event: 'Fast Chess',
      White: 'Joueur blanc',
      Black: 'Joueur noir'
    }
  });
  game.applyMove({ from: 'e2', to: 'e4' });
  game.applyMove({ from: 'e7', to: 'e5' });
  game.setResult('*');

  const pgn = game.pgn();
  const restored = new ChessGame({ pgn });

  assert.equal(restored.fen(), game.fen());
  assert.equal(restored.history().length, 2);
  assert.equal(restored.getHeaders().Event, 'Fast Chess');
  assert.equal(restored.getHeaders().White, 'Joueur blanc');
});

test('refuse une position FEN ou un PGN invalide', () => {
  assert.throws(() => new ChessGame({ fen: 'position invalide' }), (error) => {
    assert.equal(error.code, 'invalid_fen');
    return true;
  });

  assert.throws(() => new ChessGame({ pgn: '1. e4 e5 2. CoupInvalide' }), (error) => {
    assert.equal(error.code, 'invalid_pgn');
    return true;
  });
});