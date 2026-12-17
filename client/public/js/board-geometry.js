export const FILES = Object.freeze(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']);
export const RANKS = Object.freeze(['1', '2', '3', '4', '5', '6', '7', '8']);

export const PIECE_NAMES = Object.freeze({
  p: 'Pion',
  n: 'Cavalier',
  b: 'Fou',
  r: 'Tour',
  q: 'Dame',
  k: 'Roi'
});

const PIECE_TYPES = new Set(Object.keys(PIECE_NAMES));
const SQUARE_PATTERN = /^[a-h][1-8]$/;

function assertSquare(square) {
  if (typeof square !== 'string' || !SQUARE_PATTERN.test(square)) {
    throw new Error(`Case invalide: ${square}`);
  }
}

function assertOrientation(orientation) {
  if (orientation !== 'w' && orientation !== 'b' && orientation !== 'left') {
    throw new Error(`Orientation invalide: ${orientation}`);
  }
}

function assertCoordinate(value, name) {
  if (!Number.isInteger(value) || value < 0 || value > 7) {
    throw new Error(`${name} doit être un entier entre 0 et 7.`);
  }
}

export function squareToCoords(square, orientation = 'w') {
  assertSquare(square);
  assertOrientation(orientation);

  const fileIndex = FILES.indexOf(square[0]);
  const rankNumber = Number(square[1]);

  if (orientation === 'w') {
    return { x: fileIndex, y: 8 - rankNumber };
  }
  if (orientation === 'b') {
    return { x: 7 - fileIndex, y: rankNumber - 1 };
  }
  return { x: rankNumber - 1, y: fileIndex };
}

export function coordsToSquare(x, y, orientation = 'w') {
  assertCoordinate(x, 'x');
  assertCoordinate(y, 'y');
  assertOrientation(orientation);

  if (orientation === 'w') {
    return `${FILES[x]}${8 - y}`;
  }
  if (orientation === 'b') {
    return `${FILES[7 - x]}${y + 1}`;
  }
  return `${FILES[y]}${x + 1}`;
}

export function isLightSquare(square) {
  assertSquare(square);
  const fileIndex = FILES.indexOf(square[0]);
  const rankNumber = Number(square[1]);
  return (fileIndex + rankNumber) % 2 === 0;
}

const PIECE_ASSET_VERSION = '2';

export function pieceAsset(color, type) {
  if (color !== 'w' && color !== 'b') {
    throw new Error(`Couleur de piece invalide: ${color}`);
  }
  if (!PIECE_TYPES.has(type)) {
    throw new Error(`Type de piece invalide: ${type}`);
  }

  const names = { p: 'Pawn', n: 'Knight', b: 'Bishop', r: 'Rook', q: 'Queen', k: 'King' };
  return `/assets/${color}_${names[type]}.png?v=${PIECE_ASSET_VERSION}`;
}

export function pieceLabel(color, type) {
  const name = PIECE_NAMES[type];
  if (!name) throw new Error(`Type de piece invalide: ${type}`);
  return `${name} ${color === 'w' ? 'blanc' : 'noir'}`;
}

export function parseFenPlacement(fen) {
  if (typeof fen !== 'string' || fen.trim() === '') {
    throw new Error('FEN invalide.');
  }

  const placement = fen.trim().split(/\s+/)[0];
  const rows = placement.split('/');

  if (rows.length !== 8) {
    throw new Error('FEN invalide: huit rangées attendues.');
  }

  const pieces = [];

  rows.forEach((row, rowIndex) => {
    let fileIndex = 0;

    for (const character of row) {
      if (/^[1-8]$/.test(character)) {
        fileIndex += Number(character);
        if (fileIndex > 8) throw new Error('FEN invalide: rangée trop longue.');
        continue;
      }

      const type = character.toLowerCase();
      if (!PIECE_TYPES.has(type)) {
        throw new Error(`FEN invalide: piece inconnue ${character}.`);
      }

      if (fileIndex > 7) throw new Error('FEN invalide: colonne hors limites.');

      pieces.push({
        square: `${FILES[fileIndex]}${8 - rowIndex}`,
        color: character === character.toUpperCase() ? 'w' : 'b',
        type
      });
      fileIndex += 1;
    }

    if (fileIndex !== 8) {
      throw new Error('FEN invalide: rangée incomplete.');
    }
  });

  return pieces;
}

export function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

export function normalizeBoardPoint(clientX, clientY, rect) {
  if (!rect || rect.width <= 0 || rect.height <= 0) {
    throw new Error('Rectangle de plateau invalide.');
  }

  return {
    x: clamp((clientX - rect.left) / rect.width, 0, 1),
    y: clamp((clientY - rect.top) / rect.height, 0, 1)
  };
}