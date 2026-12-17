import { Chess } from 'chess.js';

const MATE_SCORE = 100000;
const INFINITY = 1000000;
const SEARCH_STYLES = new Set(['aggressive', 'defensive', 'positional', 'random']);

const PIECE_VALUES = Object.freeze({
  p: 100,
  n: 320,
  b: 330,
  r: 500,
  q: 900,
  k: 0
});

const CENTER_WEIGHTS = Object.freeze({
  p: 6,
  n: 14,
  b: 10,
  r: 4,
  q: 2,
  k: 0
});

const LEVEL_SETTINGS = Object.freeze({
  1: { depth: 1, window: 180, quiescence: false, thinkMs: 220 },
  2: { depth: 2, window: 100, quiescence: false, thinkMs: 420 },
  3: { depth: 3, window: 35, quiescence: false, thinkMs: 700 },
  4: { depth: 3, window: 0, quiescence: true, thinkMs: 900 }
});

class SearchTimeout extends Error {
  constructor() {
    super('Recherche interrompue par la limite de temps.');
    this.name = 'SearchTimeout';
  }
}

function clampLevel(level) {
  if (!Number.isInteger(level)) return 2;
  return Math.min(4, Math.max(1, level));
}

function normalizeStyle(style) {
  return SEARCH_STYLES.has(style) ? style : 'positional';
}

function applyMove(chess, move) {
  return chess.move({
    from: move.from,
    to: move.to,
    ...(move.promotion ? { promotion: move.promotion } : {})
  });
}

function moveScore(move) {
  let score = 0;
  if (move.captured) {
    score += PIECE_VALUES[move.captured] * 10 - PIECE_VALUES[move.piece];
  }
  if (move.promotion) {
    score += PIECE_VALUES[move.promotion] ?? 800;
  }
  if (move.san.includes('#')) score += 100000;
  else if (move.san.includes('+')) score += 50;
  if (move.flags.includes('k') || move.flags.includes('q')) score += 30;
  return score;
}

function orderMoves(moves) {
  return moves
    .map((move) => ({ move, score: moveScore(move) }))
    .sort((left, right) => right.score - left.score)
    .map((entry) => entry.move);
}

function kingSafety(chess, color, style) {
  const board = chess.board();
  let king = null;

  for (const row of board) {
    for (const piece of row) {
      if (piece && piece.type === 'k' && piece.color === color) {
        king = piece;
      }
    }
  }

  if (!king) return 0;

  const fileIndex = king.square.charCodeAt(0) - 97;
  const rankNumber = Number(king.square[1]);
  const homeRank = color === 'w' ? 1 : 8;
  let safety = 0;

  const castled =
    (color === 'w' && (king.square === 'g1' || king.square === 'c1')) ||
    (color === 'b' && (king.square === 'g8' || king.square === 'c8'));
  if (castled) safety += 20;

  const pawnRank = color === 'w' ? rankNumber + 1 : rankNumber - 1;
  for (let file = fileIndex - 1; file <= fileIndex + 1; file += 1) {
    if (file < 0 || file > 7) continue;
    const square = `${String.fromCharCode(97 + file)}${pawnRank}`;
    const piece = chess.get(square);
    if (piece && piece.type === 'p' && piece.color === color) {
      safety += 6;
    }
  }

  if (king.square === `${String.fromCharCode(97 + fileIndex)}${homeRank}`) {
    safety += 4;
  }

  if (style === 'defensive') safety *= 1.8;

  return safety;
}

export function evaluatePosition(chess, style = 'positional') {
  const normalizedStyle = normalizeStyle(style);
  const board = chess.board();
  const pawnFiles = { w: new Map(), b: new Map() };
  const bishops = { w: 0, b: 0 };
  const kings = { w: null, b: null };
  let whiteScore = 0;
  const moveNumber = chess.moveNumber();

  for (const row of board) {
    for (const piece of row) {
      if (!piece) continue;
      const { color, type, square } = piece;
      const sign = color === 'w' ? 1 : -1;
      const fileIndex = square.charCodeAt(0) - 97;
      const rankNumber = Number(square[1]);

      whiteScore += sign * PIECE_VALUES[type];

      const centerDistance = Math.abs(fileIndex - 3.5) + Math.abs(rankNumber - 4.5);
      const activity = Math.max(0, 3.5 - centerDistance) * CENTER_WEIGHTS[type];
      whiteScore += sign * activity;

      if (type === 'p') {
        const hasFile = pawnFiles[color].get(fileIndex) ?? 0;
        pawnFiles[color].set(fileIndex, hasFile + 1);

        const advancement =
          color === 'w' ? Math.max(0, rankNumber - 2) : Math.max(0, 7 - rankNumber);
        whiteScore += sign * advancement * 4;

        if (normalizedStyle === 'defensive') {
          const shieldRank = color === 'w' ? 2 : 7;
          if (rankNumber === shieldRank) whiteScore += sign * 4;
        }
      }

      if (type === 'n' || type === 'b') {
        const homeRank = color === 'w' ? 1 : 8;
        if (rankNumber === homeRank && moveNumber <= 12) {
          whiteScore -= sign * 8;
        }
      }

      if (type === 'b') bishops[color] += 1;
      if (type === 'k') kings[color] = { square, fileIndex, rankNumber };

      if (normalizedStyle === 'aggressive' && type !== 'p' && type !== 'k') {
        const inOpponentHalf = color === 'w' ? rankNumber >= 5 : rankNumber <= 4;
        if (inOpponentHalf) whiteScore += sign * 8;
      }
    }
  }

  for (const color of ['w', 'b']) {
    const sign = color === 'w' ? 1 : -1;
    if (bishops[color] >= 2) whiteScore += sign * 25;

    for (const [file, count] of pawnFiles[color].entries()) {
      if (count > 1) whiteScore -= sign * (count - 1) * 12;
      const hasNeighbour = pawnFiles[color].has(file - 1) || pawnFiles[color].has(file + 1);
      if (!hasNeighbour) whiteScore -= sign * 6;
    }

    whiteScore += sign * kingSafety(chess, color, normalizedStyle);
  }

  if (normalizedStyle === 'aggressive') {
    for (const row of board) {
      for (const piece of row) {
        if (!piece || piece.type === 'k' || piece.type === 'p') continue;
        const enemyKing = piece.color === 'w' ? kings.b : kings.w;
        if (!enemyKing) continue;

        const fileIndex = piece.square.charCodeAt(0) - 97;
        const rankNumber = Number(piece.square[1]);
        const distance = Math.max(
          Math.abs(fileIndex - enemyKing.fileIndex),
          Math.abs(rankNumber - enemyKing.rankNumber)
        );

        if (distance <= 2) {
          whiteScore += piece.color === 'w' ? 10 : -10;
        }
      }
    }
  }

  if (normalizedStyle === 'positional') {
    const whiteCentralPawns = (pawnFiles.w.get(3) ?? 0) + (pawnFiles.w.get(4) ?? 0);
    const blackCentralPawns = (pawnFiles.b.get(3) ?? 0) + (pawnFiles.b.get(4) ?? 0);
    whiteScore += (whiteCentralPawns - blackCentralPawns) * 3;
  }

  return whiteScore;
}

function evaluateForTurn(chess, style) {
  const score = evaluatePosition(chess, style);
  return chess.turn() === 'w' ? score : -score;
}

function checkDeadline(context) {
  context.stats.nodes += 1;
  if ((context.stats.nodes & 1023) === 0 && performance.now() >= context.deadline) {
    throw new SearchTimeout();
  }
}

function quiescence(chess, alpha, beta, context, ply) {
  checkDeadline(context);

  if (chess.isGameOver()) {
    if (chess.isCheckmate()) return -MATE_SCORE + ply;
    return 0;
  }

  const inCheck = chess.isCheck();
  const moves = chess.moves({ verbose: true });
  if (moves.length === 0) return inCheck ? -MATE_SCORE + ply : 0;

  if (!inCheck) {
    const standPat = evaluateForTurn(chess, context.style);
    if (standPat >= beta) return beta;
    if (standPat > alpha) alpha = standPat;
  }

  const candidates = inCheck ? moves : moves.filter((move) => move.captured || move.promotion);

  for (const move of orderMoves(candidates)) {
    applyMove(chess, move);
    const score = -quiescence(chess, -beta, -alpha, context, ply + 1);
    chess.undo();

    if (score >= beta) return beta;
    if (score > alpha) alpha = score;
  }

  return alpha;
}

function negamax(chess, depth, alpha, beta, context, ply) {
  checkDeadline(context);

  if (chess.isGameOver()) {
    if (chess.isCheckmate()) return -MATE_SCORE + ply;
    return 0;
  }

  if (depth <= 0) {
    if (context.quiescence) return quiescence(chess, alpha, beta, context, ply);
    return evaluateForTurn(chess, context.style);
  }

  const moves = chess.moves({ verbose: true });
  if (moves.length === 0) {
    return chess.isCheck() ? -MATE_SCORE + ply : 0;
  }

  let best = -INFINITY;

  for (const move of orderMoves(moves)) {
    applyMove(chess, move);
    const score = -negamax(chess, depth - 1, -beta, -alpha, context, ply + 1);
    chess.undo();

    if (score > best) best = score;
    if (best > alpha) alpha = best;
    if (alpha >= beta) break;
  }

  return best;
}

function toResult(move, { score, depth, nodes, elapsedMs }) {
  return {
    from: move.from,
    to: move.to,
    promotion: move.promotion ?? null,
    san: move.san,
    score,
    depth,
    nodes,
    elapsedMs
  };
}

export function chooseBotMove({
  fen,
  style = 'positional',
  level = 2,
  maxThinkMs,
  rng = Math.random
}) {
  if (typeof fen !== 'string' || fen.trim() === '') {
    throw new Error('chooseBotMove: position FEN manquante.');
  }

  const normalizedStyle = normalizeStyle(style);
  const normalizedLevel = clampLevel(level);
  const settings = LEVEL_SETTINGS[normalizedLevel];
  const start = performance.now();
  const timeLimit = Math.max(30, Math.min(maxThinkMs ?? settings.thinkMs, 10000));

  const chess = new Chess(fen);
  if (chess.isGameOver()) return null;

  const legalMoves = chess.moves({ verbose: true });
  if (legalMoves.length === 0) return null;

  if (normalizedStyle === 'random') {
    const move = legalMoves[Math.floor(rng() * legalMoves.length)] ?? legalMoves[0];
    return toResult(move, {
      score: evaluateForTurn(chess, normalizedStyle),
      depth: 0,
      nodes: legalMoves.length,
      elapsedMs: Math.round(performance.now() - start)
    });
  }

  const context = {
    style: normalizedStyle,
    quiescence: settings.quiescence,
    deadline: start + timeLimit,
    stats: { nodes: 0 }
  };

  let completed = [];
  let lastDepth = 0;

  try {
    for (let depth = 1; depth <= settings.depth; depth += 1) {
      const scores = [];
      let alpha = -INFINITY;

      for (const move of orderMoves(legalMoves)) {
        applyMove(chess, move);

        let score;
        if (chess.isGameOver()) {
          score = chess.isCheckmate() ? MATE_SCORE : 0;
        } else {
          score = -negamax(chess, depth - 1, -INFINITY, -alpha, context, 1);
        }

        chess.undo();
        scores.push({ move, score });
        if (score > alpha) alpha = score;
      }

      scores.sort((left, right) => right.score - left.score);
      completed = scores;
      lastDepth = depth;

      if (scores[0] && scores[0].score >= MATE_SCORE - 100) break;
    }
  } catch (error) {
    if (!(error instanceof SearchTimeout)) throw error;
  }

  if (completed.length === 0) {
    const move = legalMoves[Math.floor(rng() * legalMoves.length)] ?? legalMoves[0];
    return toResult(move, {
      score: 0,
      depth: 0,
      nodes: context.stats.nodes,
      elapsedMs: Math.round(performance.now() - start)
    });
  }

  const bestScore = completed[0].score;
  const window = settings.window;
  const candidates =
    window > 0 ? completed.filter((entry) => entry.score >= bestScore - window) : [completed[0]];
  const chosen = candidates[Math.floor(rng() * candidates.length)] ?? completed[0];

  return toResult(chosen.move, {
    score: chosen.score,
    depth: lastDepth,
    nodes: context.stats.nodes,
    elapsedMs: Math.round(performance.now() - start)
  });
}

export const BOT_ENGINE_CONSTANTS = Object.freeze({
  MATE_SCORE,
  LEVEL_SETTINGS
});

export { PIECE_VALUES };