import { randomBytes, randomUUID } from 'node:crypto';
import { Chess } from 'chess.js';
import {
  AppError,
  ForbiddenError,
  NotFoundError
} from './utils/errors.js';

export const PUZZLE_LEVELS = Object.freeze([
  'very_easy',
  'easy',
  'medium',
  'hard',
  'expert'
]);

const LEVEL_SET = new Set(PUZZLE_LEVELS);
const SQUARE_PATTERN = /^[a-h][1-8]$/;
const UCI_PATTERN = /^[a-h][1-8][a-h][1-8][qrbn]?$/;
const TOKEN_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MAX_TITLE_LENGTH = 80;
const MAX_THEME_LENGTH = 40;
const MAX_SOLUTION_PLY = 15;

const BUILTIN_PUZZLES = Object.freeze([
  Object.freeze({
    id: 'builtin-very-easy-1',
    title: 'Mat au fond du plateau',
    level: 'very_easy',
    theme: 'Mat de fond de plateau',
    kind: 'mate_in_1',
    mateIn: 1,
    fen: '6k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 1',
    solution: ['e1e8']
  }),
  Object.freeze({
    id: 'builtin-very-easy-2',
    title: 'Mat noir au premier rang',
    level: 'very_easy',
    theme: 'Mat de fond de plateau',
    kind: 'mate_in_1',
    mateIn: 1,
    fen: '4r1k1/5ppp/8/8/8/8/5PPP/6K1 b - - 0 1',
    solution: ['e8e1']
  }),
  Object.freeze({
    id: 'builtin-easy-1',
    title: 'Dame et fou, mat classique',
    level: 'easy',
    theme: 'Mat',
    kind: 'mate_in_1',
    mateIn: 1,
    fen: 'r1bqk2r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 0 4',
    solution: ['h5f7']
  }),
  Object.freeze({
    id: 'builtin-easy-2',
    title: 'Mat en coin',
    level: 'easy',
    theme: 'Mat',
    kind: 'mate_in_1',
    mateIn: 1,
    fen: '6rk/6pp/7N/8/8/8/8/6K1 w - - 0 1',
    solution: ['h6f7']
  }),
  Object.freeze({
    id: 'builtin-medium-1',
    title: 'La fourchette du cavalier',
    level: 'medium',
    theme: 'Fourchette',
    fen: '3qk3/r7/8/8/4N3/8/8/4R1K1 w - - 0 1',
    solution: ['e4c5']
  }),
  Object.freeze({
    id: 'builtin-medium-2',
    title: 'Attaque au centre',
    level: 'medium',
    theme: 'Fourchette',
    fen: '3k3r/8/8/4N3/8/8/8/6K1 w - - 0 1',
    solution: ['e5f7']
  }),
  Object.freeze({
    id: 'builtin-hard-1',
    title: 'Sacrifice de tour au premier rang',
    level: 'hard',
    theme: 'Mat en deux coups',
    kind: 'mate_in_2',
    mateIn: 2,
    fen: '4r3/1k6/pp3P2/1b5p/3R1p2/P1R2P2/1P4PP/6K1 b - - 0 35',
    solution: ['e8e1', 'g1f2', 'e1f1']
  }),
  Object.freeze({
    id: 'builtin-hard-2',
    title: 'Mat du couloir en deux coups',
    level: 'hard',
    theme: 'Mat du couloir',
    kind: 'mate_in_2',
    mateIn: 2,
    fen: '6k1/5ppp/r1p5/p1n1rP2/8/2P2N1P/2P3P1/3R2K1 w - - 0 22',
    solution: ['d1d8', 'e5e8', 'd8e8']
  }),
  Object.freeze({
    id: 'builtin-expert-1',
    title: 'Mat forcé en deux coups',
    level: 'expert',
    theme: 'Mat en deux coups',
    kind: 'mate_in_2',
    mateIn: 2,
    fen: '3rk2r/2qn2p1/p1Q1p3/3n3p/8/8/PP4PP/5R1K w k - 0 24',
    solution: ['c6e6', 'd5e7', 'e6f7']
  }),
  Object.freeze({
    id: 'builtin-expert-2',
    title: 'Mat étouffé',
    level: 'expert',
    theme: 'Mat',
    kind: 'mate_in_1',
    mateIn: 1,
    fen: '6rk/6pp/7N/8/8/8/8/6K1 w - - 0 1',
    solution: ['h6f7']
  })
]);

function readObjectBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new AppError('Requête invalide.', { status: 400, code: 'invalid_body' });
  }
  return body;
}

function validateTitle(value) {
  const title = String(value ?? '').trim().replace(/\s+/g, ' ').slice(0, MAX_TITLE_LENGTH);
  if (title.length < 2) {
    throw new AppError('Le titre du problème doit contenir au moins 2 caractères.', {
      status: 400,
      code: 'invalid_puzzle_title'
    });
  }
  return title;
}

function validateTheme(value) {
  const theme = String(value ?? '').trim().slice(0, MAX_THEME_LENGTH);
  return theme || null;
}

function validateLevel(value) {
  const level = String(value ?? '').trim();
  if (!LEVEL_SET.has(level)) {
    throw new AppError('Niveau de difficulté invalide.', {
      status: 400,
      code: 'invalid_puzzle_level'
    });
  }
  return level;
}

function validateFen(value) {
  const fen = String(value ?? '').trim();
  if (!fen) {
    throw new AppError('Position FEN manquante.', {
      status: 400,
      code: 'invalid_puzzle_fen'
    });
  }

  try {
    const chess = new Chess(fen);
    const board = chess.board();
    let whiteKings = 0;
    let blackKings = 0;
    for (const row of board) {
      for (const piece of row) {
        if (!piece) continue;
        if (piece.type === 'k' && piece.color === 'w') whiteKings += 1;
        if (piece.type === 'k' && piece.color === 'b') blackKings += 1;
      }
    }
    if (whiteKings !== 1 || blackKings !== 1) {
      throw new AppError('La position doit contenir exactement un roi de chaque couleur.', {
        status: 400,
        code: 'invalid_puzzle_kings'
      });
    }
    if (chess.isGameOver()) {
      throw new AppError('La position de départ est déjà terminée.', {
        status: 400,
        code: 'invalid_puzzle_position'
      });
    }
    return chess.fen();
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError('Position FEN invalide.', {
      status: 400,
      code: 'invalid_puzzle_fen',
      cause: error
    });
  }
}

function normalizeUci(move) {
  if (typeof move === 'string') {
    const value = move.trim().toLowerCase();
    if (!UCI_PATTERN.test(value)) return null;
    return value;
  }

  if (!move || typeof move !== 'object' || Array.isArray(move)) return null;
  const from = String(move.from ?? '').trim().toLowerCase();
  const to = String(move.to ?? '').trim().toLowerCase();
  const promotion = move.promotion ? String(move.promotion).trim().toLowerCase() : '';
  if (!SQUARE_PATTERN.test(from) || !SQUARE_PATTERN.test(to)) return null;
  if (promotion && !['q', 'r', 'b', 'n'].includes(promotion)) return null;
  return `${from}${to}${promotion}`;
}

function puzzleSignature(fen, solution) {
  return `${String(fen).trim().split(/\s+/)[0]}|${Array.isArray(solution) ? solution.join(' ') : ''}`;
}

function uciOfMove(move) {
  return `${move.from}${move.to}${move.promotion ?? ''}`;
}

function cloneAfterUci(fen, uciText) {
  const chess = new Chess(fen);
  try {
    chess.move({
      from: uciText.slice(0, 2),
      to: uciText.slice(2, 4),
      ...(uciText[4] ? { promotion: uciText[4] } : {})
    });
  } catch {
    return null;
  }
  return chess;
}

function matingMoves(fen) {
  const chess = new Chess(fen);
  return chess
    .moves({ verbose: true })
    .filter((move) => cloneAfterUci(fen, uciOfMove(move))?.isCheckmate())
    .map(uciOfMove);
}

function isMateInOne(fen, uciText) {
  return cloneAfterUci(fen, uciText)?.isCheckmate() ?? false;
}

function isMateInTwoKey(fen, keyUci) {
  const afterKey = cloneAfterUci(fen, keyUci);
  if (!afterKey || afterKey.isCheckmate()) return false;
  const replies = afterKey.moves({ verbose: true });
  if (replies.length === 0) return false;
  for (const reply of replies) {
    const afterReply = cloneAfterUci(afterKey.fen(), uciOfMove(reply));
    if (!afterReply || afterReply.isCheckmate()) return false;
    const mates = matingMoves(afterReply.fen());
    if (mates.length !== 1) return false;
  }
  return true;
}

function validateMateDepth(fen, solution) {
  const first = solution[0];
  if (isMateInOne(fen, first)) {
    return { kind: 'mate_in_1', mateIn: 1 };
  }
  if (solution.length >= 3 && isMateInTwoKey(fen, first)) {
    return { kind: 'mate_in_2', mateIn: 2 };
  }
  return null;
}

function inferMateIn(puzzle) {
  const explicit = Number(puzzle?.mateIn ?? puzzle?.mate_in);
  if (Number.isInteger(explicit) && explicit > 0) return explicit;
  const kindMatch = /^mate_in_(\d+)$/.exec(String(puzzle?.kind ?? ''));
  if (kindMatch) {
    const value = Number(kindMatch[1]);
    if (Number.isInteger(value) && value > 0) return value;
  }
  const theme = String(puzzle?.theme ?? '');
  const themeMatch = /mat en (un|1|deux|2|trois|3|quatre|4) coups?/i.exec(theme);
  if (themeMatch) {
    const word = themeMatch[1].toLowerCase();
    if (word === 'un' || word === '1') return 1;
    if (word === 'deux' || word === '2') return 2;
    if (word === 'trois' || word === '3') return 3;
    if (word === 'quatre' || word === '4') return 4;
  }
  const solution = Array.isArray(puzzle?.solution) ? puzzle.solution : [];
  const looksLikeMate =
    /^mat\b/i.test(theme) || /^mat (de |du |étouffé|arabe|étouff|boden|anastasia)/i.test(theme);
  if (looksLikeMate && solution.length > 0 && solution.length % 2 === 1) {
    return (solution.length + 1) / 2;
  }
  return null;
}

function puzzleObjective(puzzle) {
  const solution = Array.isArray(puzzle.solution) ? puzzle.solution : [];
  const movesToPlay = solution.length > 0 ? Math.ceil(solution.length / 2) : null;
  const mateIn = inferMateIn(puzzle);
  if (mateIn) {
    return {
      mateIn,
      movesToPlay: mateIn,
      label: `Mat en ${mateIn} coup${mateIn > 1 ? 's' : ''}`
    };
  }
  const plural = movesToPlay && movesToPlay > 1 ? 's' : '';
  if (puzzle.kind === 'material_gain') {
    return {
      mateIn: null,
      movesToPlay,
      label: movesToPlay ? `Gain de matériel en ${movesToPlay} coup${plural}` : 'Gain de matériel'
    };
  }
  return {
    mateIn: null,
    movesToPlay,
    label: movesToPlay ? `Tactique en ${movesToPlay} coup${plural}` : 'Tactique'
  };
}

function validateStoredSolution(fen, solutionInput) {
  if (!Array.isArray(solutionInput) || solutionInput.length === 0 || solutionInput.length > MAX_SOLUTION_PLY) {
    throw new AppError('La solution doit contenir entre 1 et 15 demi-coups.', {
      status: 400,
      code: 'invalid_puzzle_solution'
    });
  }

  const solution = [];
  for (const rawMove of solutionInput) {
    const uci = normalizeUci(rawMove);
    if (!uci) {
      throw new AppError('Coup de solution invalide.', {
        status: 400,
        code: 'invalid_puzzle_solution'
      });
    }
    solution.push(uci);
  }

  const chess = new Chess(fen);
  for (const uci of solution) {
    try {
      const move = chess.move({
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        ...(uci[4] ? { promotion: uci[4] } : {})
      });
      if (!move) throw new Error('Coup illégal.');
    } catch (error) {
      throw new AppError('La solution contient un coup illégal.', {
        status: 400,
        code: 'invalid_puzzle_solution',
        cause: error
      });
    }
  }

  return solution;
}

function generateShareToken() {
  const bytes = randomBytes(12);
  let token = '';
  for (const byte of bytes) {
    token += TOKEN_ALPHABET[byte % TOKEN_ALPHABET.length];
  }
  return token;
}

function parseJson(value, fallback) {
  if (Array.isArray(value)) return value;
  try {
    const parsed = JSON.parse(String(value ?? '[]'));
    return Array.isArray(parsed) ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function mapPuzzle(row) {
  if (!row) return null;
  return {
    id: row.id,
    title: row.title,
    fen: row.fen,
    solution: parseJson(row.solution_json, []),
    level: row.level,
    theme: row.theme ?? null,
    source: row.source,
    creatorUserId: row.creator_user_id ?? null,
    groupId: row.group_id ?? null,
    visibility: row.visibility,
    shareToken: row.share_token ?? null,
    generated: Boolean(row.generated ?? 0),
    kind: row.kind ?? null,
    mateIn: row.mate_in ?? null,
    externalId: row.external_id ?? null,
    rating: row.rating ?? null,
    signature: row.signature ?? null,
    shareUrl: row.share_token ? `/problems/${row.id}?token=${row.share_token}` : `/problems/${row.id}`,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function mapAttempt(row) {
  if (!row) return null;
  return {
    id: row.id,
    puzzleId: row.puzzle_id,
    userId: row.user_id ?? null,
    guestId: row.guest_id ?? null,
    status: row.status,
    attempts: row.attempts ?? 0,
    moves: parseJson(row.moves_json, []),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    completedAt: row.completed_at ?? null
  };
}

export class PuzzleService {
  constructor({ puzzles, groups, logger }) {
    this.puzzles = puzzles;
    this.groups = groups;
    this.logger = logger;
    this.levels = PUZZLE_LEVELS;
  }

  seedBuiltin() {
    const now = new Date().toISOString();
    for (const puzzle of BUILTIN_PUZZLES) {
      const existing = this.puzzles.findById(puzzle.id);
      if (!existing) {
        this.puzzles.insert({
          id: puzzle.id,
          title: puzzle.title,
          fen: puzzle.fen,
          solution: puzzle.solution,
          level: puzzle.level,
          theme: puzzle.theme,
          source: 'builtin',
          creatorUserId: null,
          groupId: null,
          visibility: 'public',
          shareToken: null,
          kind: puzzle.kind ?? null,
          mateIn: puzzle.mateIn ?? null,
          createdAt: now,
          updatedAt: now
        });
      } else {
        const solutionJson = JSON.stringify(puzzle.solution);
        const contentChanged =
          existing.title !== puzzle.title ||
          existing.fen !== puzzle.fen ||
          existing.solution_json !== solutionJson ||
          existing.level !== puzzle.level ||
          existing.theme !== puzzle.theme;
        if (contentChanged) {
          this.puzzles.updatePuzzleContent?.(puzzle.id, {
            title: puzzle.title,
            fen: puzzle.fen,
            solution: puzzle.solution,
            level: puzzle.level,
            theme: puzzle.theme,
            kind: puzzle.kind ?? null,
            mateIn: puzzle.mateIn ?? null,
            updatedAt: now
          });
          this.puzzles.deleteAttemptsForPuzzle?.(puzzle.id);
        } else if (
          (existing.kind ?? null) !== (puzzle.kind ?? null) ||
          (existing.mate_in ?? null) !== (puzzle.mateIn ?? null)
        ) {
          this.puzzles.updateMetadata?.(puzzle.id, {
            kind: puzzle.kind ?? null,
            mateIn: puzzle.mateIn ?? null,
            updatedAt: now
          });
        }
      }
    }
  }

  canAccessPuzzle(puzzle, identity) {
    if (!puzzle) return false;
    if (puzzle.visibility === 'public') {
      if (!identity?.isGroupOnly) return true;
      if (!identity.userId) return false;
      return Boolean(this.groups.hasPublicPuzzleAccess?.(identity.userId));
    }
    if (!identity?.userId) return false;
    if (!puzzle.groupId) return false;
    return Boolean(this.groups.findMember(puzzle.groupId, identity.userId));
  }

  puzzlePublic(puzzle, identity, { includeSolution = false } = {}) {
    if (!puzzle) return null;
    const objective = puzzleObjective(puzzle);
    const base = {
      id: puzzle.id,
      title: puzzle.title,
      fen: puzzle.fen,
      level: puzzle.level,
      theme: puzzle.theme,
      source: puzzle.source,
      creatorUserId: puzzle.creatorUserId,
      groupId: puzzle.groupId,
      visibility: puzzle.visibility,
      shareToken: puzzle.shareToken,
      shareUrl: puzzle.shareUrl,
      turn: new Chess(puzzle.fen).turn(),
      generated: Boolean(puzzle.generated),
      kind: puzzle.kind ?? null,
      mateIn: objective.mateIn ?? puzzle.mateIn ?? null,
      movesToPlay: objective.movesToPlay ?? null,
      objective: objective.label,
      externalId: puzzle.externalId ?? null,
      rating: puzzle.rating ?? null,
      signature: puzzle.signature ?? null,
      canHint: puzzle.source === 'builtin',
      canReveal: puzzle.source === 'builtin',
      createdAt: puzzle.createdAt,
      updatedAt: puzzle.updatedAt
    };
    if (includeSolution) base.solution = puzzle.solution;
    return base;
  }

  qualityScore(puzzleId, aggregates = null) {
    const stats = (aggregates ?? this.puzzles.aggregateAttemptsByPuzzle?.() ?? {})[puzzleId];
    if (!stats) return { score: 0, attempts: 0, solved: 0, failed: 0, rate: null };
    const attempts = stats.attempts ?? 0;
    const solved = stats.solved ?? 0;
    const failed = stats.failed ?? 0;
    const decided = solved + failed;
    const rate = decided > 0 ? solved / decided : null;
    let score = 0;
    if (attempts >= 5 && rate !== null && rate < 0.15) score -= 40;
    else if (attempts >= 10 && rate !== null && rate < 0.25) score -= 20;
    if (attempts >= 3 && rate === 1) score -= 5;
    return { score, attempts, solved, failed, rate };
  }

  puzzleFamily(puzzle) {
    const solution = Array.isArray(puzzle.solution) ? puzzle.solution : [];
    const theme = puzzle.theme ?? 'Sans thème';
    let kind = puzzle.kind ?? null;
    if (!kind) {
      if (/mat en (un|1) coup/i.test(theme)) kind = 'mate_in_1';
      else if (/mat en (deux|2) coups?/i.test(theme)) kind = 'mate_in_2';
      else if (/^(avantage|gain|pi[eè]ce pendante)/i.test(theme)) kind = 'material_gain';
      else if (solution.length === 1) kind = 'mate_in_1';
      else if (solution.length >= 3) kind = 'tactic';
      else kind = 'unknown';
    }
    const keyPiece = solution[0] ? String(solution[0]).slice(0, 2) : '';
    const firstMovePattern = solution[0] ? String(solution[0]).replace(/[a-h]/g, '#').replace(/[0-9]/g, '#') : '';
    return `${kind}|${theme}|${keyPiece}|${firstMovePattern}`;
  }

  chainPool(level, identity) {
    const rows = this.puzzles.list({ level, source: 'builtin' }).map(mapPuzzle);
    const accessible = rows.filter((puzzle) => this.canAccessPuzzle(puzzle, identity));
    const aggregates = this.puzzles.aggregateAttemptsByPuzzle?.() ?? {};

    const attemptsByPuzzle = new Map();
    if (identity?.userId) {
      for (const attempt of this.puzzles.listAttemptsForUser(identity.userId).map(mapAttempt)) {
        const current = attemptsByPuzzle.get(attempt.puzzleId);
        if (!current || attempt.status === 'solved' || new Date(attempt.updatedAt) > new Date(current.updatedAt)) {
          attemptsByPuzzle.set(attempt.puzzleId, attempt);
        }
      }
    }

    const familyCounts = new Map();
    for (const puzzle of accessible) {
      const family = this.puzzleFamily(puzzle);
      familyCounts.set(family, (familyCounts.get(family) ?? 0) + 1);
    }

    return accessible.map((puzzle) => {
      const attempt = attemptsByPuzzle.get(puzzle.id) ?? null;
      const quality = this.qualityScore(puzzle.id, aggregates);
      const family = this.puzzleFamily(puzzle);
      const familySize = familyCounts.get(family) ?? 0;
      let priority = 0;
      if (!attempt) priority = 3;
      else if (attempt.status === 'in_progress') priority = 4;
      else if (attempt.status === 'failed' || attempt.status === 'abandoned') priority = 2;
      else if (attempt.status === 'solved') priority = 1;
      return { puzzle, attempt, quality, priority, family, familySize };
    });
  }

  nextPuzzle({ level, excludeIds = [], identity = null, mode = 'chain' } = {}) {
    const normalizedLevel = validateLevel(level);
    const exclude = new Set(Array.isArray(excludeIds) ? excludeIds.map((id) => String(id)) : []);
    const pool = this.chainPool(normalizedLevel, identity);

    const fresh = pool.filter((entry) => entry.priority === 3 && !exclude.has(entry.puzzle.id));
    const retry = pool.filter((entry) => entry.priority === 2 && !exclude.has(entry.puzzle.id));
    const inProgress = pool.filter((entry) => entry.priority === 4 && !exclude.has(entry.puzzle.id));
    const solved = pool.filter((entry) => entry.priority === 1 && !exclude.has(entry.puzzle.id));

    let candidates = [];
    if (mode === 'review_failed') {
      candidates = [...retry, ...inProgress];
    } else {
      candidates = [...fresh, ...inProgress, ...retry, ...solved];
    }
    if (candidates.length === 0 && mode !== 'review_failed') {
      candidates = pool.filter((entry) => !exclude.has(entry.puzzle.id));
    }
    if (candidates.length === 0) {
      candidates = pool;
    }
    if (candidates.length === 0) return null;

    const seenFamilies = new Set(
      [...exclude]
        .slice(-3)
        .map((id) => pool.find((entry) => entry.puzzle.id === id)?.family)
        .filter(Boolean)
    );
    const familyPenalty = (entry) => {
      let penalty = 0;
      if (seenFamilies.has(entry.family)) penalty += 1000000;
      if (entry.familySize >= 120) penalty += 10;
      else if (entry.familySize >= 40) penalty += 5;
      return penalty;
    };

    const topPriority = Math.max(...candidates.map((entry) => entry.priority));
    const reserved = candidates.filter(
      (entry) => entry.priority === topPriority && familyPenalty(entry) < 1000000
    );
    const usable = reserved.length > 0 ? reserved : candidates.filter((entry) => entry.priority === topPriority);

    const seedText = `${normalizedLevel}:${[...exclude].join(',')}`;
    let seed = 0;
    for (const ch of seedText) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;
    const rng = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const poolToPick = usable.length > 0 ? usable : candidates;
    poolToPick.sort((a, b) =>
      familyPenalty(a) - familyPenalty(b) ||
      b.quality.score - a.quality.score ||
      String(a.puzzle.id).localeCompare(String(b.puzzle.id))
    );
    const chosenEntry = poolToPick[Math.floor(rng() * Math.min(poolToPick.length, 25))];

    const chosen = chosenEntry.puzzle;
    const attempt = identity?.userId
      ? mapAttempt(this.puzzles.findBestAttemptForUser(chosen.id, identity.userId))
      : null;

    return {
      puzzle: this.puzzlePublic(chosen, identity, { includeSolution: Boolean(attempt?.status === 'solved') }),
      attempt,
      exhausted: exclude.size >= Math.max(1, pool.length)
    };
  }

  dailyPuzzleIds(date = new Date()) {
    const dayKey = date.toISOString().slice(0, 10);
    const pool = this.chainPoolForDaily();
    const byLevel = new Map(PUZZLE_LEVELS.map((level) => [level, []]));
    for (const entry of pool) {
      if (!byLevel.has(entry.puzzle.level)) byLevel.set(entry.puzzle.level, []);
      byLevel.get(entry.puzzle.level).push(entry.puzzle);
    }

    let seed = 0;
    for (const ch of dayKey) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;
    const rng = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    const ids = [];
    for (const level of PUZZLE_LEVELS) {
      const items = byLevel.get(level) ?? [];
      if (items.length === 0) continue;
      const index = Math.floor(rng() * items.length);
      ids.push(items[index].id);
    }
    return ids;
  }

  chainPoolForDaily() {
    const rows = this.puzzles.list({ source: 'builtin' }).map(mapPuzzle);
    return rows
      .filter((puzzle) => puzzle.visibility === 'public')
      .map((puzzle) => ({
        puzzle,
        quality: { score: 0 }
      }));
  }

  dailyChallenge(identity = null) {
    const ids = this.dailyPuzzleIds();
    const puzzles = [];
    for (const id of ids) {
      const puzzle = mapPuzzle(this.puzzles.findById(id));
      if (!puzzle || !this.canAccessPuzzle(puzzle, identity)) continue;
      const attempt = identity?.userId
        ? mapAttempt(this.puzzles.findBestAttemptForUser(puzzle.id, identity.userId))
        : null;
      puzzles.push({
        ...this.puzzlePublic(puzzle, identity, { includeSolution: Boolean(attempt?.status === 'solved') }),
        myStatus: attempt?.status ?? 'not_started'
      });
    }
    return {
      date: new Date().toISOString().slice(0, 10),
      puzzles
    };
  }

  levelSummaries(identity = null) {
    const counts = this.puzzles.countBuiltinsByLevel();
    const poolByLevel = new Map(PUZZLE_LEVELS.map((level) => [level, []]));
    for (const level of PUZZLE_LEVELS) {
      poolByLevel.set(level, this.chainPool(level, identity));
    }

    return PUZZLE_LEVELS.map((level) => {
      const pool = poolByLevel.get(level) ?? [];
      const total = counts[level] ?? pool.length;
      const solved = pool.filter((entry) => entry.attempt?.status === 'solved').length;
      const failed = pool.filter((entry) => entry.attempt?.status === 'failed' || entry.attempt?.status === 'abandoned').length;
      const fresh = pool.filter((entry) => entry.priority === 3).length;
      return {
        level,
        total,
        solved,
        failed,
        fresh,
        remaining: Math.max(0, total - solved)
      };
    });
  }

  listPuzzles({ level = null, source = null, groupId = null, identity = null } = {}) {
    const filters = {};
    if (level && LEVEL_SET.has(level)) filters.level = level;
    if (source && ['builtin', 'user'].includes(source)) filters.source = source;
    if (groupId !== null && groupId !== undefined && groupId !== '') {
      const normalized = String(groupId).trim();
      if (!normalized) return [];
      filters.groupId = normalized;
    }

    const rows = this.puzzles.list(filters);
    const puzzles = rows
      .map(mapPuzzle)
      .filter((puzzle) => this.canAccessPuzzle(puzzle, identity));
    const levelOrder = new Map(PUZZLE_LEVELS.map((level, index) => [level, index]));
    puzzles.sort((a, b) => (levelOrder.get(a.level) - levelOrder.get(b.level)) || String(a.title).localeCompare(String(b.title)));
    return puzzles.map((puzzle) => this.puzzlePublic(puzzle, identity));
  }

  getPuzzle(id, identity) {
    const puzzle = mapPuzzle(this.puzzles.findById(id));
    if (!puzzle || !this.canAccessPuzzle(puzzle, identity)) {
      throw new NotFoundError('Problème introuvable.');
    }
    const attempt = identity?.userId ? mapAttempt(this.puzzles.findBestAttemptForUser(puzzle.id, identity.userId)) : null;
    return {
      puzzle: this.puzzlePublic(puzzle, identity, { includeSolution: Boolean(attempt?.status === 'solved') }),
      attempt
    };
  }

  getPuzzleByToken(token, identity) {
    const puzzle = mapPuzzle(this.puzzles.findByShareToken(token));
    if (!puzzle || !this.canAccessPuzzle(puzzle, identity)) {
      throw new NotFoundError('Problème introuvable.');
    }
    const attempt = identity?.userId ? mapAttempt(this.puzzles.findBestAttemptForUser(puzzle.id, identity.userId)) : null;
    return {
      puzzle: this.puzzlePublic(puzzle, identity, { includeSolution: Boolean(attempt?.status === 'solved') }),
      attempt
    };
  }

  createPuzzle(user, bodyInput) {
    if (!user) {
      throw new ForbiddenError('Un compte est requis pour créer un problème.');
    }
    if (user.isGroupOnly) {
      throw new ForbiddenError('Ce compte est limité à son groupe.');
    }

    const body = readObjectBody(bodyInput);
    const title = validateTitle(body.title);
    const fen = validateFen(body.fen);
    const level = validateLevel(body.level);
    const theme = validateTheme(body.theme);
    const solution = validateStoredSolution(fen, body.solution);
    const depth = validateMateDepth(fen, solution);
    const groupId = body.groupId ? String(body.groupId).trim() : null;

    if (groupId) {
      const group = this.groups.findById(groupId);
      if (!group) throw new NotFoundError('Groupe introuvable.');
      const member = this.groups.findMember(groupId, user.id);
      if (!member) throw new ForbiddenError('Vous devez être membre du groupe pour créer un problème de groupe.');
    }

    const now = new Date().toISOString();
    const id = randomUUID();
    let shareToken = generateShareToken();
    for (let attempt = 0; attempt < 20 && this.puzzles.findByShareToken(shareToken); attempt += 1) {
      shareToken = generateShareToken();
    }

    const row = this.puzzles.insert({
      id,
      title,
      fen,
      solution,
      level,
      theme,
      source: 'user',
      creatorUserId: user.id,
      groupId,
      visibility: groupId ? 'group' : 'public',
      shareToken,
      kind: depth?.kind ?? null,
      mateIn: depth?.mateIn ?? null,
      createdAt: now,
      updatedAt: now
    });

    const puzzle = mapPuzzle(row);
    this.logger?.info(`Nouveau problème créé: ${title} (${puzzle.id}) par @${user.handle}`);
    return this.puzzlePublic(puzzle, { userId: user.id }, { includeSolution: true });
  }

  startAttempt(puzzleId, identity) {
    const puzzle = mapPuzzle(this.puzzles.findById(puzzleId));
    if (!puzzle || !this.canAccessPuzzle(puzzle, identity)) {
      throw new NotFoundError('Problème introuvable.');
    }

    if (!identity?.userId && !identity?.guestId) {
      throw new ForbiddenError('Identité requise pour tenter un problème.');
    }

    const now = new Date().toISOString();
    const counted = Boolean(identity.userId);

    if (!counted) {
      const attempt = {
        id: null,
        puzzleId: puzzle.id,
        userId: null,
        guestId: identity.guestId,
        status: 'in_progress',
        attempts: 0,
        moves: [],
        createdAt: now,
        updatedAt: now,
        completedAt: null
      };
      return { puzzle: this.puzzlePublic(puzzle, identity), attempt, counted: false };
    }

    const active = mapAttempt(this.puzzles.findActiveAttemptForUser(puzzle.id, identity.userId));
    if (active) {
      return { puzzle: this.puzzlePublic(puzzle, identity), attempt: active, counted: true };
    }

    const best = mapAttempt(this.puzzles.findBestAttemptForUser(puzzle.id, identity.userId));
    if (best?.status === 'solved') {
      return {
        puzzle: this.puzzlePublic(puzzle, identity, { includeSolution: true }),
        attempt: best,
        counted: true
      };
    }

    const row = this.puzzles.insertAttempt({
      puzzleId: puzzle.id,
      userId: identity.userId,
      guestId: null,
      status: 'in_progress',
      attempts: 0,
      moves: [],
      createdAt: now,
      updatedAt: now,
      completedAt: null
    });

    return {
      puzzle: this.puzzlePublic(puzzle, identity),
      attempt: mapAttempt(row),
      counted: true
    };
  }

  submitMove(puzzleId, identity, bodyInput) {
    const body = readObjectBody(bodyInput);
    const played = normalizeUci(body.move ?? body);
    if (!played) {
      throw new AppError('Coup invalide.', { status: 400, code: 'invalid_move' });
    }

    const puzzle = mapPuzzle(this.puzzles.findById(puzzleId));
    if (!puzzle || !this.canAccessPuzzle(puzzle, identity)) {
      throw new NotFoundError('Problème introuvable.');
    }

    const counted = Boolean(identity?.userId);
    let attempt = null;
    if (counted) {
      attempt = mapAttempt(this.puzzles.findActiveAttemptForUser(puzzle.id, identity.userId));
      if (!attempt) {
        const started = this.startAttempt(puzzle.id, identity);
        attempt = started.attempt;
      }
      if (attempt.status !== 'in_progress') {
        throw new AppError('Cet essai est déjà terminé.', {
          status: 409,
          code: 'attempt_finished'
        });
      }
    } else {
      attempt = {
        id: null,
        puzzleId: puzzle.id,
        userId: null,
        guestId: identity?.guestId ?? null,
        status: 'in_progress',
        attempts: 0,
        moves: parseJson(body.moves, []),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        completedAt: null
      };
    }

    const ply = attempt.moves.filter((move) => move.owner === 'player').length;
    const playerPlyIndex = ply;
    const expectedPlayer = puzzle.solution[playerPlyIndex * 2];
    const currentFen = (() => {
      try {
        return attempt.moves.length
          ? this.applyUciSequence(puzzle.fen, attempt.moves.map((move) => move.uci))
          : puzzle.fen;
      } catch {
        return puzzle.fen;
      }
    })();
    const now = new Date().toISOString();

    const isImmediateWin = isMateInOne(currentFen, played);
    const isForcedReplyWin = played === expectedPlayer;

    if (!isImmediateWin && !isForcedReplyWin) {
      attempt.status = 'failed';
      attempt.attempts = (attempt.attempts ?? 0) + 1;
      attempt.moves = [...attempt.moves, { owner: 'player', uci: played }];
      attempt.updatedAt = now;
      attempt.completedAt = now;
      if (counted && attempt.id) this.puzzles.updateAttempt(attempt.id, attempt);
      return {
        puzzle: this.puzzlePublic(puzzle, identity),
        attempt,
        status: 'failed',
        counted,
        message: 'Mauvais coup.'
      };
    }

    attempt.moves = [...attempt.moves, { owner: 'player', uci: played }];

    if (isImmediateWin && cloneAfterUci(currentFen, played)?.isCheckmate()) {
      attempt.status = 'solved';
      attempt.attempts = (attempt.attempts ?? 0) + 1;
      attempt.updatedAt = now;
      attempt.completedAt = now;
      if (counted && attempt.id) this.puzzles.updateAttempt(attempt.id, attempt);
      return {
        puzzle: this.puzzlePublic(puzzle, identity, { includeSolution: true }),
        attempt,
        status: 'solved',
        counted,
        fen: cloneAfterUci(currentFen, played)?.fen() ?? this.applyUciSequence(puzzle.fen, attempt.moves.map((move) => move.uci)),
        message: 'Problème réussi.'
      };
    }

    const replyIndex = playerPlyIndex * 2 + 1;
    const reply = puzzle.solution[replyIndex] ?? null;
    let nextFen = null;

    if (!reply) {
      attempt.status = 'solved';
      attempt.attempts = (attempt.attempts ?? 0) + 1;
      attempt.updatedAt = now;
      attempt.completedAt = now;
      if (counted && attempt.id) this.puzzles.updateAttempt(attempt.id, attempt);
      return {
        puzzle: this.puzzlePublic(puzzle, identity, { includeSolution: true }),
        attempt,
        status: 'solved',
        counted,
        fen: this.applyUciSequence(puzzle.fen, puzzle.solution),
        message: 'Problème réussi.'
      };
    }

    attempt.moves = [...attempt.moves, { owner: 'opponent', uci: reply }];
    attempt.updatedAt = now;
    nextFen = this.applyUciSequence(puzzle.fen, attempt.moves.map((move) => move.uci));

    if (replyIndex + 1 >= puzzle.solution.length) {
      attempt.status = 'solved';
      attempt.attempts = (attempt.attempts ?? 0) + 1;
      attempt.completedAt = now;
      if (counted && attempt.id) this.puzzles.updateAttempt(attempt.id, attempt);
      return {
        puzzle: this.puzzlePublic(puzzle, identity, { includeSolution: true }),
        attempt,
        status: 'solved',
        counted,
        reply,
        fen: nextFen,
        message: 'Problème réussi.'
      };
    }

    if (counted && attempt.id) this.puzzles.updateAttempt(attempt.id, attempt);

    return {
      puzzle: this.puzzlePublic(puzzle, identity),
      attempt,
      status: 'correct',
      reply,
      fen: nextFen,
      counted,
      message: 'Coup correct.'
    };
  }

  applyUciSequence(fen, sequence) {
    const chess = new Chess(fen);
    for (const uci of sequence) {
      chess.move({
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        ...(uci[4] ? { promotion: uci[4] } : {})
      });
    }
    return chess.fen();
  }

  hint(puzzleId, identity) {
    const puzzle = mapPuzzle(this.puzzles.findById(puzzleId));
    if (!puzzle || !this.canAccessPuzzle(puzzle, identity)) {
      throw new NotFoundError('Problème introuvable.');
    }
    if (puzzle.source !== 'builtin') {
      throw new ForbiddenError('Les problèmes créés par les utilisateurs n’ont pas d’indice.');
    }
    return {
      puzzle: this.puzzlePublic(puzzle, identity),
      hint: puzzle.hint ?? puzzle.theme ?? 'Cherchez le coup qui force la suite.'
    };
  }

  reveal(puzzleId, identity) {
    const puzzle = mapPuzzle(this.puzzles.findById(puzzleId));
    if (!puzzle || !this.canAccessPuzzle(puzzle, identity)) {
      throw new NotFoundError('Problème introuvable.');
    }
    if (puzzle.source !== 'builtin') {
      throw new ForbiddenError('La solution n’est pas disponible pour les problèmes créés par les utilisateurs.');
    }

    const now = new Date().toISOString();
    let attempt = null;
    if (identity?.userId) {
      attempt = mapAttempt(this.puzzles.findActiveAttemptForUser(puzzle.id, identity.userId));
      if (attempt) {
        attempt.status = 'failed';
        attempt.attempts = (attempt.attempts ?? 0) + 1;
        attempt.updatedAt = now;
        attempt.completedAt = now;
        this.puzzles.updateAttempt(attempt.id, attempt);
      }
    }

    return {
      puzzle: this.puzzlePublic(puzzle, identity, { includeSolution: true }),
      attempt,
      solution: puzzle.solution
    };
  }

  abandon(puzzleId, identity, bodyInput = {}) {
    const puzzle = mapPuzzle(this.puzzles.findById(puzzleId));
    if (!puzzle || !this.canAccessPuzzle(puzzle, identity)) {
      throw new NotFoundError('Problème introuvable.');
    }

    if (!identity?.userId) {
      return { puzzle: this.puzzlePublic(puzzle, identity), attempt: null, counted: false };
    }

    const now = new Date().toISOString();
    let attempt = mapAttempt(this.puzzles.findActiveAttemptForUser(puzzle.id, identity.userId));
    if (!attempt) {
      const started = this.startAttempt(puzzle.id, identity);
      attempt = started.attempt;
    }
    if (attempt.status === 'in_progress') {
      attempt.status = 'abandoned';
      attempt.attempts = (attempt.attempts ?? 0) + 1;
      attempt.updatedAt = now;
      attempt.completedAt = now;
      if (attempt.id) this.puzzles.updateAttempt(attempt.id, attempt);
    }

    return {
      puzzle: this.puzzlePublic(puzzle, identity),
      attempt,
      counted: true
    };
  }

  attemptsSummary(puzzleId, user) {
    const puzzle = mapPuzzle(this.puzzles.findById(puzzleId));
    if (!puzzle) throw new NotFoundError('Problème introuvable.');

    const isCreator = puzzle.creatorUserId === user.id;
    let isGroupManager = false;
    if (puzzle.groupId) {
      const member = this.groups.findMember(puzzle.groupId, user.id);
      isGroupManager = member?.role === 'owner' || member?.role === 'admin';
    }

    if (!isCreator && !isGroupManager) {
      throw new ForbiddenError('Vous ne pouvez pas consulter le suivi de ce problème.');
    }

    const rows = this.puzzles.listAttemptsForPuzzle(puzzle.id).map(mapAttempt);
    const byUser = new Map();
    for (const attempt of rows) {
      if (!attempt.userId) continue;
      const current = byUser.get(attempt.userId);
      if (!current) {
        byUser.set(attempt.userId, attempt);
        continue;
      }
      if (attempt.status === 'solved' && current.status !== 'solved') {
        byUser.set(attempt.userId, attempt);
        continue;
      }
      if (new Date(attempt.updatedAt) > new Date(current.updatedAt)) {
        byUser.set(attempt.userId, attempt);
      }
    }

    const summaries = [...byUser.values()].map((attempt) => {
      const member = puzzle.groupId ? this.groups.findMember(puzzle.groupId, attempt.userId) : null;
      return {
        userId: attempt.userId,
        displayName: member?.displayName ?? null,
        handle: member?.handle ?? null,
        status: attempt.status,
        attempts: attempt.attempts,
        lastAttemptAt: attempt.updatedAt,
        solvedAt: attempt.status === 'solved' ? attempt.completedAt : null
      };
    }).sort((a, b) => String(a.displayName ?? '').localeCompare(String(b.displayName ?? '')));

    return {
      puzzle: this.puzzlePublic(puzzle, { userId: user.id }),
      totals: {
        attempts: summaries.reduce((sum, item) => sum + item.attempts, 0),
        solved: summaries.filter((item) => item.status === 'solved').length,
        failed: summaries.filter((item) => item.status === 'failed').length,
        abandoned: summaries.filter((item) => item.status === 'abandoned').length,
        inProgress: summaries.filter((item) => item.status === 'in_progress').length,
        users: summaries.length
      },
      attempts: summaries
    };
  }

  canManagePuzzle(puzzle, user) {
    if (!puzzle || !user || puzzle.source !== 'user') return false;
    if (puzzle.creatorUserId === user.id) return true;
    if (!puzzle.groupId) return false;
    const member = this.groups.findMember(puzzle.groupId, user.id);
    return member?.role === 'owner' || member?.role === 'admin';
  }

  assertPuzzleManager(puzzle, user) {
    if (!puzzle) throw new NotFoundError('Problème introuvable.');
    if (puzzle.source !== 'user') {
      throw new ForbiddenError('Les problèmes intégrés ne peuvent pas être modifiés.');
    }
    if (!this.canManagePuzzle(puzzle, user)) {
      throw new ForbiddenError('Vous ne pouvez pas modérer ce problème.');
    }
  }

  updatePuzzle(puzzleId, user, bodyInput) {
    const puzzle = mapPuzzle(this.puzzles.findById(puzzleId));
    this.assertPuzzleManager(puzzle, user);
    const body = readObjectBody(bodyInput);

    const title = body.title === undefined ? puzzle.title : validateTitle(body.title);
    const fen = body.fen === undefined ? puzzle.fen : validateFen(body.fen);
    const level = body.level === undefined ? puzzle.level : validateLevel(body.level);
    const theme = body.theme === undefined ? puzzle.theme : validateTheme(body.theme);
    const solutionInput = body.solution === undefined ? puzzle.solution : body.solution;
    const solution = validateStoredSolution(fen, solutionInput);
    const depth = validateMateDepth(fen, solution);
    const now = new Date().toISOString();

    this.puzzles.updatePuzzleContent(puzzle.id, {
      title,
      fen,
      solution,
      level,
      theme,
      kind: depth?.kind ?? null,
      mateIn: depth?.mateIn ?? null,
      updatedAt: now
    });

    const updated = mapPuzzle(this.puzzles.findById(puzzle.id));
    this.logger?.info(`Problème modifié: ${updated.title} (${updated.id}) par @${user.handle}`);
    return this.puzzlePublic(updated, { userId: user.id }, { includeSolution: true });
  }

  deletePuzzle(puzzleId, user) {
    const puzzle = mapPuzzle(this.puzzles.findById(puzzleId));
    this.assertPuzzleManager(puzzle, user);
    this.puzzles.deleteById(puzzle.id);
    this.logger?.alert(`Problème supprimé: ${puzzle.title} (${puzzle.id}) par @${user.handle}`);
    return true;
  }

  resetPuzzleAttempts(puzzleId, user) {
    const puzzle = mapPuzzle(this.puzzles.findById(puzzleId));
    this.assertPuzzleManager(puzzle, user);
    const reset = this.puzzles.deleteAttemptsForPuzzle(puzzle.id);
    this.logger?.alert(`Essais réinitialisés: ${puzzle.title} (${puzzle.id}) par @${user.handle}`);
    return { reset };
  }

  listGroupPuzzles(groupId, user, { includePublic = false } = {}) {
    const group = this.groups.findById(groupId);
    if (!group) throw new NotFoundError('Groupe introuvable.');
    const member = this.groups.findMember(groupId, user.id);
    if (!member) throw new ForbiddenError('Vous n’êtes pas membre de ce groupe.');
    const groupManager = member.role === 'owner' || member.role === 'admin';

    let rows = this.puzzles.list({ groupId }).map(mapPuzzle);
    if (includePublic && group.allowPublicPuzzles) {
      const publicRows = this.puzzles
        .list({ source: 'builtin' })
        .map(mapPuzzle)
        .filter((puzzle) => puzzle.visibility === 'public' && !puzzle.groupId);
      rows = [...rows, ...publicRows];
    }
    return rows.map((puzzle) => {
      const attempt = mapAttempt(this.puzzles.findBestAttemptForUser(puzzle.id, user.id));
      const canManage = puzzle.source === 'user' && (puzzle.creatorUserId === user.id || groupManager);
      return {
        ...this.puzzlePublic(
          puzzle,
          {
            userId: user.id,
            isGroupOnly: Boolean(user.isGroupOnly)
          },
          { includeSolution: canManage }
        ),
        myStatus: attempt?.status ?? 'not_started',
        myAttempts: attempt?.attempts ?? 0,
        canManage,
        canEdit: canManage,
        canDelete: canManage
      };
    });
  }

  myProgress(user) {
    const rows = this.puzzles.listAttemptsForUser(user.id).map(mapAttempt);
    const bestByPuzzle = new Map();
    for (const attempt of rows) {
      const current = bestByPuzzle.get(attempt.puzzleId);
      if (!current || attempt.status === 'solved' || new Date(attempt.updatedAt) > new Date(current.updatedAt)) {
        bestByPuzzle.set(attempt.puzzleId, attempt);
      }
    }

    const byLevel = Object.fromEntries(PUZZLE_LEVELS.map((level) => [level, { solved: 0, failed: 0, abandoned: 0, inProgress: 0 }]));
    for (const attempt of bestByPuzzle.values()) {
      const puzzle = mapPuzzle(this.puzzles.findById(attempt.puzzleId));
      if (!puzzle || !byLevel[puzzle.level]) continue;
      if (attempt.status === 'solved') byLevel[puzzle.level].solved += 1;
      if (attempt.status === 'failed') byLevel[puzzle.level].failed += 1;
      if (attempt.status === 'abandoned') byLevel[puzzle.level].abandoned += 1;
      if (attempt.status === 'in_progress') byLevel[puzzle.level].inProgress += 1;
    }

    return { byLevel, attempts: [...bestByPuzzle.values()] };
  }
}

export { BUILTIN_PUZZLES };
