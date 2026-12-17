import { Chess } from 'chess.js';
import { evaluatePosition, PIECE_VALUES } from './bots/engine.js';

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
const MATE_SCORE = 100000;

function uci(move) {
  return `${move.from}${move.to}${move.promotion ?? ''}`;
}

function apply(chess, move) {
  return chess.move({
    from: move.from,
    to: move.to,
    ...(move.promotion ? { promotion: move.promotion } : {})
  });
}

function cloneAfter(fen, move) {
  let chess;
  try {
    chess = new Chess(fen);
  } catch {
    return null;
  }
  try {
    apply(chess, move);
  } catch {
    return null;
  }
  return chess;
}

function materialForTurn(chess) {
  const score = evaluatePosition(chess, 'positional');
  return chess.turn() === 'w' ? score : -score;
}

function materialOnlyForTurn(chess) {
  let score = 0;
  for (const row of chess.board()) {
    for (const piece of row) {
      if (!piece) continue;
      score += (piece.color === 'w' ? 1 : -1) * (PIECE_VALUES[piece.type] ?? 0);
    }
  }
  return chess.turn() === 'w' ? score : -score;
}

function pieceCount(chess) {
  let count = 0;
  for (const row of chess.board()) {
    for (const piece of row) {
      if (piece) count += 1;
    }
  }
  return count;
}

export function analyzePuzzleCandidate(fen, options = {}) {
  let chess;
  try {
    chess = new Chess(fen);
  } catch {
    return null;
  }
  if (chess.isGameOver()) return null;

  const deadline = options.deadlineMs ? Date.now() + options.deadlineMs : Infinity;
  const turn = chess.turn();
  const moves = chess.moves({ verbose: true });
  if (moves.length === 0) return null;

  const matingMoves = [];
  for (const move of moves) {
    const after = cloneAfter(fen, move);
    if (after?.isCheckmate()) matingMoves.push(uci(move));
  }
  if (matingMoves.length === 1) {
    return {
      kind: 'mate_in_1',
      level: 'very_easy',
      line: [matingMoves[0]],
      key: matingMoves[0],
      mateIn: 1,
      theme: 'Mat en un coup'
    };
  }
  if (matingMoves.length > 1) return null;

  if (Date.now() > deadline) return null;

  const mate2Keys = [];
  for (const move of moves) {
    if (Date.now() > deadline) return null;
    const afterKey = cloneAfter(fen, move);
    if (!afterKey || afterKey.isCheckmate()) continue;
    const replies = afterKey.moves({ verbose: true });
    if (replies.length === 0 || replies.length > 30) continue;

    const lines = [];
    let isMate2 = true;
    for (const reply of replies) {
      const afterReply = cloneAfter(afterKey.fen(), reply);
      if (!afterReply || afterReply.isCheckmate()) {
        isMate2 = false;
        break;
      }
      const mates = afterReply
        .moves({ verbose: true })
        .filter((candidate) => cloneAfter(afterReply.fen(), candidate)?.isCheckmate())
        .map(uci);
      if (mates.length !== 1) {
        isMate2 = false;
        break;
      }
      lines.push([uci(move), uci(reply), mates[0]]);
    }
    if (isMate2) {
      const firstLine = lines[0];
      mate2Keys.push({
        key: uci(move),
        line: firstLine,
        replyCount: replies.length,
        allLines: lines
      });
    }
  }
  if (mate2Keys.length === 1) {
    const found = mate2Keys[0];
    const sacrifice = found.key.slice(2, 4) === found.line[1].slice(2, 4);
    return {
      kind: 'mate_in_2',
      level: sacrifice ? 'expert' : 'hard',
      line: found.line,
      key: found.key,
      mateIn: 2,
      replyCount: found.replyCount,
      theme: 'Mat en deux coups'
    };
  }
  if (mate2Keys.length > 1) return null;

  if (pieceCount(chess) > 14) return null;
  if (Date.now() > deadline) return null;

  const bestByKey = [];
  const baseMaterial = materialOnlyForTurn(chess);
  for (const move of moves) {
    if (Date.now() > deadline) return null;
    const afterKey = cloneAfter(fen, move);
    if (!afterKey || afterKey.isCheckmate()) continue;
    const replies = afterKey.moves({ verbose: true });
    if (replies.length === 0 || replies.length > 45) continue;

    let worstReply = null;
    let worstScore = Infinity;
    let worstMaterial = Infinity;
    for (const reply of replies) {
      const afterReply = cloneAfter(afterKey.fen(), reply);
      if (!afterReply) continue;
      if (afterReply.isCheckmate()) {
        worstScore = -Infinity;
        worstReply = reply;
        break;
      }
      const score = materialForTurn(afterReply);
      if (score < worstScore) {
        worstScore = score;
        worstReply = reply;
        worstMaterial = materialOnlyForTurn(afterReply);
      }
    }
    if (!worstReply || worstScore === -Infinity) continue;

    const afterReply = cloneAfter(afterKey.fen(), worstReply);
    const immediateMaterial = materialOnlyForTurn(afterKey);
    // afterReply: turn is back to the mover, so materialOnlyForTurn(afterReply)
    // is already scored from the mover's perspective.
    const materialAfterReply = materialOnlyForTurn(afterReply);

    // Worst-case opponent reply must be chosen after seeing the mover's best
    // third ply, otherwise fork patterns are mis-scored (the opponent only
    // picks Qe7 if Rxe7 wins the queen, otherwise it keeps material equal).
    let worstReplyAfterThird = null;
    let worstThirdMaterial = Infinity;
    let worstThirdEval = Infinity;
    for (const reply of replies) {
      const afterReplyCandidate = cloneAfter(afterKey.fen(), reply);
      if (!afterReplyCandidate || afterReplyCandidate.isCheckmate()) {
        worstThirdMaterial = -Infinity;
        worstReplyAfterThird = reply;
        break;
      }
      let bestThirdMaterial = -Infinity;
      let bestThirdEval = -Infinity;
      for (const third of afterReplyCandidate.moves({ verbose: true })) {
        const afterThird = cloneAfter(afterReplyCandidate.fen(), third);
        if (!afterThird) continue;
        const moverMaterial = -materialOnlyForTurn(afterThird);
        const moverEval = -materialForTurn(afterThird);
        if (moverMaterial > bestThirdMaterial || (moverMaterial === bestThirdMaterial && moverEval > bestThirdEval)) {
          bestThirdMaterial = moverMaterial;
          bestThirdEval = moverEval;
        }
      }
      if (bestThirdMaterial === -Infinity) continue;
      if (bestThirdMaterial < worstThirdMaterial || (bestThirdMaterial === worstThirdMaterial && bestThirdEval < worstThirdEval)) {
        worstThirdMaterial = bestThirdMaterial;
        worstThirdEval = bestThirdEval;
        worstReplyAfterThird = reply;
      }
    }
    if (!worstReplyAfterThird || worstThirdMaterial === -Infinity) continue;

    bestByKey.push({
      key: uci(move),
      reply: uci(worstReplyAfterThird),
      line: [uci(move), uci(worstReplyAfterThird)],
      score: worstThirdEval,
      materialAfterReply: worstThirdMaterial,
      immediateMaterial
    });
  }

  if (bestByKey.length === 0) return null;
  bestByKey.sort((a, b) => b.materialAfterReply - a.materialAfterReply || b.score - a.score);
  const [best, second] = bestByKey;
  const materialGain = best.materialAfterReply - baseMaterial;
  const separation = second ? best.materialAfterReply - second.materialAfterReply : Infinity;

  if (materialGain >= 250 && separation >= 120) {
    let level = 'easy';
    if (materialGain >= 500) level = 'medium';
    if (materialGain >= 800) level = 'hard';
    if (materialGain >= 850 && separation >= 250) level = 'expert';
    return {
      kind: 'material_gain',
      level,
      line: best.line,
      key: best.key,
      reply: best.reply,
      materialGain,
      separation,
      theme: 'Gain matériel'
    };
  }

  return null;
}

function squareName(fileIndex, rankNumber) {
  return `${FILES[fileIndex]}${rankNumber}`;
}

function buildFen({ pieces, turn = 'w', castling = '-' }) {
  const rows = [];
  for (let rank = 8; rank >= 1; rank -= 1) {
    let row = '';
    let empty = 0;
    for (let file = 0; file < 8; file += 1) {
      const piece = pieces.get(squareName(file, rank));
      if (!piece) {
        empty += 1;
        continue;
      }
      if (empty > 0) row += String(empty);
      empty = 0;
      row += piece;
    }
    if (empty > 0) row += String(empty);
    rows.push(row);
  }
  return `${rows.join('/')} ${turn} ${castling} - 0 1`;
}

function setPiece(map, square, piece) {
  map.set(square, piece);
}

export function buildTemplateCandidates(rng = Math.random) {
  const candidates = [];
  const pick = (items) => items[Math.floor(rng() * items.length)];

  const matePatterns = [
    { king: 'g8', queen: 'h5', knight: 'f5', rook: 'h1', pawns: ['g7', 'h7'], blackRook: 'f8' },
    { king: 'g8', queen: 'h5', knight: 'd5', rook: 'h1', pawns: ['g7', 'h7'], blackRook: 'f8' },
    { king: 'c8', queen: 'a5', knight: 'c5', rook: 'a1', pawns: ['b7', 'c7'], blackRook: 'd8' }
  ];
  for (const pattern of matePatterns) {
    const pieces = new Map();
    setPiece(pieces, pattern.king, 'k');
    if (pattern.blackRook) setPiece(pieces, pattern.blackRook, 'r');
    for (const pawn of pattern.pawns) setPiece(pieces, pawn, 'p');
    setPiece(pieces, pattern.queen, 'Q');
    setPiece(pieces, pattern.knight, 'N');
    setPiece(pieces, pattern.rook, 'R');
    setPiece(pieces, 'e1', 'K');
    candidates.push(buildFen({ pieces, turn: 'w' }));
  }

  // Back-rank mates with a friendly pawn shield and a distant rook.
  const backRankKings = ['g8', 'c8', 'e8'];
  const backRankRooks = ['e1', 'd1', 'a1', 'h1'];
  const kings = [...backRankKings, ...backRankKings.map((square) => {
    const file = square[0];
    const mirrored = String.fromCharCode(97 + (7 - (file.charCodeAt(0) - 97)));
    return `${mirrored}8`;
  })];
  for (const king of kings) {
    const fileIndex = king.charCodeAt(0) - 97;
    for (const rook of backRankRooks) {
      const pieces = new Map();
      setPiece(pieces, king, 'k');
      for (const offset of [-1, 0, 1]) {
        const pawnFile = fileIndex + offset;
        if (pawnFile >= 0 && pawnFile < 8) setPiece(pieces, `${FILES[pawnFile]}7`, 'p');
      }
      setPiece(pieces, rook, 'R');
      setPiece(pieces, 'e1', 'K');
      if (pieces.get(king) === 'k' && rook !== 'e1') {
        candidates.push(buildFen({ pieces, turn: 'w' }));
      }
    }
  }

  // Scholar / smothered-style mates with light variation.
  const scholarQueens = ['h5', 'd1', 'h4'];
  for (const queen of scholarQueens) {
    const pieces = new Map();
    for (const [square, piece] of [
      ['e8', 'k'], ['d8', 'q'], ['a8', 'r'], ['h8', 'r'], ['c8', 'b'], ['f8', 'b'], ['b8', 'n'], ['g8', 'n'],
      ['a7', 'p'], ['b7', 'p'], ['c7', 'p'], ['d7', 'p'], ['f7', 'p'], ['g7', 'p'], ['h7', 'p'],
      ['e1', 'K'], ['a1', 'R'], ['h1', 'R'], ['c1', 'B'], ['b1', 'N'], ['g1', 'N'], ['c4', 'B'], ['e4', 'P'],
      ['a2', 'P'], ['b2', 'P'], ['d2', 'P'], ['f2', 'P'], ['g2', 'P'], ['h2', 'P']
    ]) setPiece(pieces, square, piece);
    pieces.set('d7', '.');
    pieces.delete('d7');
    setPiece(pieces, queen, 'Q');
    if (queen !== 'd1') pieces.delete('d1');
    candidates.push(buildFen({ pieces, turn: 'w', castling: 'KQkq' }));
  }
  const smothered = new Map();
  setPiece(smothered, 'g8', 'k');
  setPiece(smothered, 'h8', 'r');
  setPiece(smothered, 'g7', 'p');
  setPiece(smothered, 'h7', 'p');
  setPiece(smothered, 'h6', 'N');
  setPiece(smothered, 'g1', 'K');
  candidates.push(buildFen({ pieces: smothered, turn: 'w' }));

  // Material-gain endgames: a free queen or rook, plus a royal fork pattern.
  const materialPatterns = [
    { queen: 'd8', rook: 'e1', king: 'g1', target: 'a8' },
    { queen: 'h5', rook: 'e1', king: 'g1', target: 'b8' },
    { queen: 'c7', rook: 'a1', king: 'g1', target: 'h8' }
  ];
  for (const pattern of materialPatterns) {
    const pieces = new Map();
    setPiece(pieces, 'e8', 'k');
    setPiece(pieces, pattern.target, 'r');
    setPiece(pieces, pattern.queen, 'Q');
    setPiece(pieces, pattern.rook, 'R');
    setPiece(pieces, pattern.king, 'K');
    candidates.push(buildFen({ pieces, turn: 'w' }));
  }

  const fork = new Map();
  setPiece(fork, 'd8', 'k');
  setPiece(fork, 'c8', 'q');
  setPiece(fork, 'a7', 'r');
  setPiece(fork, 'e4', 'N');
  setPiece(fork, 'g1', 'K');
  candidates.push(buildFen({ pieces: fork, turn: 'w' }));

  // Shuffle to vary which candidates are attempted first.
  for (let index = candidates.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(rng() * (index + 1));
    [candidates[index], candidates[swapIndex]] = [candidates[swapIndex], candidates[index]];
  }

  return [...new Set(candidates)].slice(0, 60);
}

function parseMove(move) {
  if (typeof move === 'string') {
    const value = move.trim().toLowerCase();
    return /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(value) ? value : null;
  }
  if (!move || typeof move !== 'object') return null;
  const from = String(move.from ?? '').toLowerCase();
  const to = String(move.to ?? '').toLowerCase();
  const promotion = move.promotion ? String(move.promotion).toLowerCase() : '';
  if (!/^[a-h][1-8]$/.test(from) || !/^[a-h][1-8]$/.test(to)) return null;
  return `${from}${to}${promotion}`;
}

export function candidateFensFromGame(game, rng = Math.random) {
  if (!game?.moves?.length) return [];
  const chess = new Chess();
  const candidates = [];

  for (const rawMove of game.moves) {
    const moveUci = parseMove(rawMove);
    candidates.push(chess.fen());
    if (!moveUci) break;
    try {
      const played = chess.move({
        from: moveUci.slice(0, 2),
        to: moveUci.slice(2, 4),
        ...(moveUci[4] ? { promotion: moveUci[4] } : {})
      });
      if (!played) break;
    } catch {
      break;
    }
    if (chess.isGameOver()) break;
  }

  for (let index = candidates.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(rng() * (index + 1));
    [candidates[index], candidates[swapIndex]] = [candidates[swapIndex], candidates[index]];
  }
  return candidates;
}

export function generatePuzzleCandidates({ games = [], attempts = 120, rng = Math.random } = {}) {
  const templateCandidates = buildTemplateCandidates(rng);
  const mined = [];
  for (const game of games) {
    mined.push(...candidateFensFromGame(game, rng));
  }

  const seen = new Set();
  const out = [];
  const pool = [...mined, ...templateCandidates];
  for (const fen of pool) {
    if (seen.has(fen)) continue;
    seen.add(fen);
    out.push(fen);
    if (out.length >= attempts) break;
  }
  return out;
}

export function validatePuzzleCandidate(fen) {
  return analyzePuzzleCandidate(fen);
}

export { MATE_SCORE };
