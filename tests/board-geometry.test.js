import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FILES,
  RANKS,
  coordsToSquare,
  isLightSquare,
  normalizeBoardPoint,
  parseFenPlacement,
  pieceAsset,
  pieceLabel,
  squareToCoords
} from '../client/public/js/board-geometry.js';

test('convertit les cases dans les deux orientations', () => {
  assert.deepEqual(squareToCoords('a1', 'w'), { x: 0, y: 7 });
  assert.deepEqual(squareToCoords('h8', 'w'), { x: 7, y: 0 });
  assert.deepEqual(squareToCoords('a1', 'b'), { x: 7, y: 0 });
  assert.deepEqual(squareToCoords('h8', 'b'), { x: 0, y: 7 });
  assert.deepEqual(squareToCoords('a1', 'left'), { x: 0, y: 0 });
  assert.deepEqual(squareToCoords('h1', 'left'), { x: 0, y: 7 });
  assert.deepEqual(squareToCoords('a8', 'left'), { x: 7, y: 0 });
  assert.deepEqual(squareToCoords('h8', 'left'), { x: 7, y: 7 });
});

test('la conversion aller-retour couvre les 64 cases', () => {
  for (const orientation of ['w', 'b', 'left']) {
    for (const file of FILES) {
      for (const rank of RANKS) {
        const square = `${file}${rank}`;
        const { x, y } = squareToCoords(square, orientation);
        assert.equal(coordsToSquare(x, y, orientation), square);
      }
    }
  }
});

test('identifie les cases claires et sombres', () => {
  assert.equal(isLightSquare('a1'), false);
  assert.equal(isLightSquare('h1'), true);
  assert.equal(isLightSquare('a8'), true);
  assert.equal(isLightSquare('h8'), false);
  assert.equal(isLightSquare('e4'), true);
});

test('associe chaque piece a un fichier existant', () => {
  const expected = {
    p: 'Pawn',
    n: 'Knight',
    b: 'Bishop',
    r: 'Rook',
    q: 'Queen',
    k: 'King'
  };

  for (const color of ['w', 'b']) {
    for (const [type, name] of Object.entries(expected)) {
      assert.equal(pieceAsset(color, type), `/assets/${color}_${name}.png?v=2`);
    }
  }

  assert.throws(() => pieceAsset('x', 'q'));
  assert.throws(() => pieceAsset('w', 'x'));
  assert.equal(pieceLabel('w', 'q'), 'Dame blanc');
  assert.equal(pieceLabel('b', 'n'), 'Cavalier noir');
});

test('parse la position initiale du FEN', () => {
  const pieces = parseFenPlacement('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');

  assert.equal(pieces.length, 32);
  assert.deepEqual(
    pieces.find((piece) => piece.square === 'd1'),
    { square: 'd1', color: 'w', type: 'q' }
  );
  assert.deepEqual(
    pieces.find((piece) => piece.square === 'e8'),
    { square: 'e8', color: 'b', type: 'k' }
  );
  assert.equal(pieces.filter((piece) => piece.color === 'w').length, 16);
  assert.equal(pieces.filter((piece) => piece.color === 'b').length, 16);
});

test('refuse les FEN invalides', () => {
  assert.throws(() => parseFenPlacement(''));
  assert.throws(() => parseFenPlacement('8/8/8/8/8/8/8'));
  assert.throws(() => parseFenPlacement('9/8/8/8/8/8/8/8'));
  assert.throws(() => parseFenPlacement('8/8/8/8/8/8/8/7X'));
});

test('normalise un point dans le plateau et le borne', () => {
  const rect = { left: 100, top: 50, width: 400, height: 400 };

  assert.deepEqual(normalizeBoardPoint(300, 250, rect), { x: 0.5, y: 0.5 });
  assert.deepEqual(normalizeBoardPoint(0, 0, rect), { x: 0, y: 0 });
  assert.deepEqual(normalizeBoardPoint(900, 900, rect), { x: 1, y: 1 });
  assert.throws(() => normalizeBoardPoint(0, 0, { width: 0, height: 0 }));
});