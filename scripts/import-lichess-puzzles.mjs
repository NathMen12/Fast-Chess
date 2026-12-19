import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, open, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createZstdDecompress } from 'node:zlib';
import { Chess } from 'chess.js';
import dotenv from 'dotenv';
import { loadConfig } from '../server/config.js';
import { openDatabase } from '../server/db/index.js';
import { createPuzzlesRepository } from '../server/db/puzzles.js';
import { logger } from '../server/utils/logger.js';
import {
  findZstdFrameOffset,
  revalidateImportedPuzzles,
  validateImportedMatPuzzle
} from '../server/lichess-import.js';

dotenv.config({ quiet: true });

const DEFAULT_URL = 'https://database.lichess.org/lichess_db_puzzle.csv.zst';
const LEVELS = ['very_easy', 'easy', 'medium', 'hard', 'expert'];
const LEVEL_RANGES = {
  very_easy: [0, 1000],
  easy: [1001, 1400],
  medium: [1401, 1800],
  hard: [1801, 2200],
  expert: [2201, Number.POSITIVE_INFINITY]
};

const THEME_LABELS = {
  mate: 'Mat',
  mateIn1: 'Mat en un coup',
  mateIn2: 'Mat en deux coups',
  mateIn3: 'Mat en trois coups',
  mateIn4: 'Mat en quatre coups',
  mateIn5: 'Mat long',
  fork: 'Fourchette',
  pin: 'Clouage',
  skewer: 'Brochette',
  discoveredAttack: 'Attaque découverte',
  discoveredCheck: 'Découverte',
  attraction: 'Attraction',
  clearance: 'Dégagement',
  deflection: 'Déviation',
  interference: 'Interférence',
  sacrifice: 'Sacrifice',
  promotion: 'Promotion',
  underPromotion: 'Sous-promotion',
  endgame: 'Finale',
  middlegame: 'Milieu de partie',
  opening: 'Ouverture',
  hangingPiece: 'Pièce pendante',
  capturingDefender: 'Capture du défenseur',
  doubleCheck: 'Double échec',
  exposedKing: 'Roi exposé',
  kingsideAttack: 'Attaque côté roi',
  queensideAttack: 'Attaque côté dame',
  advancedPawn: 'Pion avancé',
  advantage: 'Avantage',
  crushing: 'Avantage décisif',
  equality: 'Égalité',
  defensiveMove: 'Coup défensif',
  quietMove: 'Coup tranquille',
  intermezzo: 'Zwischenzug',
  backRankMate: 'Mat du couloir',
  smotheredMate: 'Mat étouffé',
  anastasiaMate: 'Mat Anastasia',
  arabianMate: 'Mat arabe',
  bodenMate: 'Mat de Boden',
  epauletteMate: 'Mat épaulette',
  dovetailMate: 'Mat queue d’aronde',
  hookMate: 'Mat crochet',
  killBoxMate: 'Mat kill box',
  morphysMate: 'Mat Morphy',
  operaMate: 'Mat Opéra',
  triangleMate: 'Mat triangle',
  vukovicMate: 'Mat Vukovic',
  doubleBishopMate: 'Double fou',
  balestraMate: 'Mat Balestra',
  blindSwineMate: 'Mat Blind Swine',
  swallowstailMate: 'Mat swallowtail',
  pillsburysMate: 'Mat Pillsbury'
};

function parseArgs(argv) {
  const args = {
    url: process.env.LICHESS_PUZZLE_URL || DEFAULT_URL,
    file: process.env.LICHESS_PUZZLE_FILE || '',
    perLevel: 1000,
    levels: LEVELS,
    dryRun: false,
    overwrite: false,
    backfill: false
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--dry-run') args.dryRun = true;
    else if (arg === '--overwrite') args.overwrite = true;
    else if (arg === '--backfill') args.backfill = true;
    else if (arg === '--url') args.url = argv[++index] ?? args.url;
    else if (arg === '--file') args.file = argv[++index] ?? args.file;
    else if (arg === '--per-level') args.perLevel = Number(argv[++index] ?? args.perLevel);
    else if (arg === '--levels') {
      const raw = argv[++index] ?? '';
      args.levels = raw.split(',').map((level) => level.trim()).filter(Boolean);
    }
  }

  if (!Number.isInteger(args.perLevel) || args.perLevel < 0) args.perLevel = 1000;
  if (args.levels.length === 0) args.levels = LEVELS;
  return args;
}

function parseCsvLine(line) {
  const fields = [];
  let current = '';
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (quoted) {
      if (char === '"') {
        if (line[index + 1] === '"') {
          current += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        current += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ',') {
      fields.push(current);
      current = '';
    } else {
      current += char;
    }
  }
  fields.push(current);
  return fields;
}

function levelForRating(rating) {
  const value = Number(rating);
  if (!Number.isFinite(value)) return null;
  if (value <= LEVEL_RANGES.very_easy[1]) return 'very_easy';
  if (value <= LEVEL_RANGES.easy[1]) return 'easy';
  if (value <= LEVEL_RANGES.medium[1]) return 'medium';
  if (value <= LEVEL_RANGES.hard[1]) return 'hard';
  return 'expert';
}

function themeForPuzzle(themes) {
  const list = String(themes ?? '').trim().split(/\s+/).filter(Boolean);
  for (const theme of list) {
    if (THEME_LABELS[theme]) return THEME_LABELS[theme];
  }
  return list[0] ?? 'Tactique';
}

function mateInForThemes(themes) {
  const list = String(themes ?? '').trim().split(/\s+/).filter(Boolean);
  for (const theme of list) {
    const match = /^mateIn(\d)$/.exec(theme);
    if (match) {
      const value = Number(match[1]);
      if (Number.isInteger(value) && value > 0) return value;
    }
  }
  return null;
}

function splitLichessPuzzle(row) {
  const [externalId, fen, movesRaw, ratingRaw, , , , themes] = row;
  const moves = String(movesRaw ?? '').trim().split(/\s+/).filter(Boolean);
  if (!externalId || !fen || moves.length < 2) return null;

  const firstMove = moves[0];
  const chess = new Chess(fen);
  let played;
  try {
    played = chess.move({
      from: firstMove.slice(0, 2),
      to: firstMove.slice(2, 4),
      ...(firstMove[4] ? { promotion: firstMove[4] } : {})
    });
  } catch {
    return null;
  }
  if (!played) return null;

  const solution = moves.slice(1);
  if (solution.length === 0) return null;

  const currentFen = chess.fen();
  const level = levelForRating(ratingRaw);
  if (!level) return null;

  return {
    externalId: `lichess:${externalId}`,
    fen: currentFen,
    solution,
    rating: Number(ratingRaw) || null,
    level,
    theme: themeForPuzzle(themes),
    lichessMateIn: mateInForThemes(themes)
  };
}

function validateImportedPuzzle(fen, solution, expectedLevel, lichessMateIn = null, theme = null) {
  return validateImportedMatPuzzle({
    fen,
    solution,
    expectedLevel,
    lichessMateIn,
    theme,
    levels: LEVELS
  });
}

const MIN_ZSTD_BYTES = 1024;
const ZSTD_HEADER_BYTES = 64 * 1024;
const DOWNLOAD_TIMEOUT_MS = 5 * 60 * 1000;

async function resolveZstdDataOffset(file) {
  const handle = await open(file, 'r');
  try {
    const buffer = Buffer.alloc(ZSTD_HEADER_BYTES);
    const { bytesRead } = await handle.read(buffer, 0, ZSTD_HEADER_BYTES, 0);
    return findZstdFrameOffset(buffer.subarray(0, bytesRead));
  } finally {
    await handle.close();
  }
}

async function isValidZstdFile(file) {
  try {
    const info = await stat(file);
    if (!info.isFile() || info.size < MIN_ZSTD_BYTES) return false;
    return (await resolveZstdDataOffset(file)) >= 0;
  } catch {
    return false;
  }
}

async function downloadOnce(url, destination) {
  const temp = `${destination}.part`;
  await rm(temp, { force: true });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DOWNLOAD_TIMEOUT_MS);
  try {
    const response = await fetch(url, { signal: controller.signal, redirect: 'follow' });
    if (!response.ok || !response.body) {
      throw new Error(`Téléchargement Lichess échoué: ${response.status} ${response.statusText}`);
    }
    const contentType = String(response.headers.get('content-type') ?? '')
      .split(';')[0]
      .trim()
      .toLowerCase();
    if (contentType.startsWith('text/') || contentType.includes('json') || contentType.includes('html')) {
      throw new Error(`Réponse inattendue du serveur Lichess (${contentType || 'type inconnu'}).`);
    }
    const expectedBytes = Number(response.headers.get('content-length') ?? 0);
    const source = Readable.fromWeb(response.body);
    const writer = createWriteStream(temp);
    await pipeline(source, writer);
    const receivedBytes = writer.bytesWritten;
    if (expectedBytes > 0 && receivedBytes !== expectedBytes) {
      throw new Error(`Téléchargement incomplet (${receivedBytes}/${expectedBytes} octets).`);
    }
    if (!(await isValidZstdFile(temp))) {
      throw new Error('Fichier Lichess invalide (en-tête Zstd absent ou fichier trop petit).');
    }
    await rm(destination, { force: true });
    await rename(temp, destination);
  } finally {
    clearTimeout(timer);
    await rm(temp, { force: true }).catch(() => {});
  }
}

async function downloadToFile(url, destination, attempts = 3) {
  let lastError = null;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      await downloadOnce(url, destination);
      logger.info(`Catalogue Lichess téléchargé: ${destination}`);
      return;
    } catch (error) {
      lastError = error;
      logger.alert(
        `Téléchargement Lichess en échec (essai ${attempt}/${attempts}): ${error?.message ?? error}`
      );
      if (attempt < attempts) {
        await new Promise((resolve) => setTimeout(resolve, attempt * 3000));
      }
    }
  }
  throw lastError ?? new Error('Téléchargement Lichess impossible.');
}

async function* catalogLines(file) {
  const start = await resolveZstdDataOffset(file);
  if (start < 0) {
    throw new Error('Fichier Lichess invalide: frame Zstd introuvable.');
  }
  const raw = createReadStream(file, { start });
  const zstd = createZstdDecompress();
  let streamError = null;
  const fail = (error) => {
    streamError = streamError ?? error;
  };
  raw.on('error', (error) => {
    fail(error);
    zstd.destroy(error);
  });
  zstd.on('error', (error) => {
    fail(error);
    raw.destroy();
  });
  const rl = createInterface({ input: raw.pipe(zstd), crlfDelay: Infinity });
  rl.on('error', fail);
  try {
    for await (const line of rl) {
      if (streamError) throw streamError;
      yield line;
    }
    await new Promise((resolve) => setImmediate(resolve));
    if (streamError) throw streamError;
  } finally {
    rl.close();
    raw.destroy();
    zstd.destroy();
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const config = loadConfig(process.env);
  const db = openDatabase({ config, logger });
  const puzzles = createPuzzlesRepository(db);

  let file = args.file;
  if (!file) {
    const cacheDir = path.resolve(process.cwd(), 'data', 'lichess');
    await mkdir(cacheDir, { recursive: true });
    file = path.join(cacheDir, 'lichess_db_puzzle.csv.zst');
    const exists = await stat(file).catch(() => null);
    const valid = exists ? await isValidZstdFile(file) : false;
    if (exists && !valid) {
      logger.alert('Cache Lichess invalide détecté, suppression et nouveau téléchargement.');
      await rm(file, { force: true });
    }
    if (!valid || args.overwrite) {
      logger.info(`Téléchargement des puzzles Lichess vers ${file}…`);
      await downloadToFile(args.url, file);
    }
  } else if (!(await isValidZstdFile(file))) {
    throw new Error(`Fichier Lichess invalide ou introuvable: ${file}`);
  }

  if (args.backfill) {
    let scanned = 0;
    let matched = 0;
    let updated = 0;
    let headerSeen = false;

    for await (const line of catalogLines(file)) {
      if (!headerSeen) {
        headerSeen = line.toLowerCase().startsWith('puzzleid');
        continue;
      }
      if (!line.trim()) continue;
      scanned += 1;
      const row = parseCsvLine(line);
      if (row.length < 8) continue;
      const externalId = `lichess:${row[0]}`;
      const existing = puzzles.findByExternalId(externalId);
      if (!existing) continue;
      matched += 1;
      const lichessMateIn = mateInForThemes(row[7]);
      const nextMateIn = lichessMateIn ?? existing.mate_in ?? null;
      const currentKind = existing.kind ?? null;
      const nextKind =
        nextMateIn && (!currentKind || currentKind === 'lichess')
          ? `mate_in_${nextMateIn}`
          : currentKind;
      if ((existing.mate_in ?? null) === nextMateIn && currentKind === nextKind) continue;
      if (!args.dryRun) {
        puzzles.updateMetadata(existing.id, {
          kind: nextKind,
          mateIn: nextMateIn,
          updatedAt: new Date().toISOString()
        });
      }
      updated += 1;
    }

    if (scanned === 0) {
      throw new Error('Backfill Lichess: aucune ligne lue dans le catalogue.');
    }

    logger.info(
      `Backfill Lichess terminé: ${scanned} lignes lues, ${matched} problèmes trouvés, ${updated} mis à jour${args.dryRun ? ' (simulation)' : ''}`
    );
    db.close();
    return;
  }

  if (!args.backfill) {
    revalidateImportedPuzzles({ puzzles, logger, dryRun: args.dryRun });
  }

  const needed = new Map();
  const counts = puzzles.countBuiltinsByLevel();
  for (const level of args.levels) {
    needed.set(level, Math.max(0, args.perLevel - (counts[level] ?? 0)));
  }

  if ([...needed.values()].every((value) => value <= 0)) {
    logger.info('Catalogue déjà complet pour les niveaux demandés.');
    await puzzles && db.close();
    return;
  }

  const inserted = Object.fromEntries(LEVELS.map((level) => [level, 0]));
  const seenFen = new Set();
  const now = new Date().toISOString();
  let scanned = 0;
  let rejected = 0;

  let headerSeen = false;

  for await (const line of catalogLines(file)) {
    if (!headerSeen) {
      headerSeen = line.toLowerCase().startsWith('puzzleid');
      continue;
    }
    if (!line.trim()) continue;
    scanned += 1;

    const row = parseCsvLine(line);
    if (row.length < 8) {
      rejected += 1;
      continue;
    }

    const candidate = splitLichessPuzzle(row);
    if (!candidate) {
      rejected += 1;
      continue;
    }

    const remaining = needed.get(candidate.level) ?? 0;
    if (remaining <= 0 || inserted[candidate.level] >= remaining) continue;
    if (seenFen.has(candidate.fen)) continue;
    if (puzzles.existsByFen(candidate.fen)) continue;
    if (puzzles.findByExternalId(candidate.externalId)) continue;

    const validated = validateImportedPuzzle(
      candidate.fen,
      candidate.solution,
      candidate.level,
      candidate.lichessMateIn,
      candidate.theme
    );
    if (!validated) {
      rejected += 1;
      continue;
    }
    seenFen.add(candidate.fen);

    const targetLevel = validated.level;
    const targetRemaining = needed.get(targetLevel) ?? 0;
    if (targetRemaining <= 0 || inserted[targetLevel] >= targetRemaining) continue;

    if (!args.dryRun) {
      puzzles.insert({
        id: `lichess-${candidate.externalId.replace('lichess:', '')}`,
        title: `Problème ${candidate.externalId}`,
        fen: candidate.fen,
        solution: candidate.solution,
        level: targetLevel,
        theme: candidate.theme,
        source: 'builtin',
        creatorUserId: null,
        groupId: null,
        visibility: 'public',
        shareToken: null,
        generated: true,
        kind: validated.kind,
        mateIn: validated.mateIn,
        externalId: candidate.externalId,
        rating: candidate.rating,
        signature: `${candidate.fen}|${candidate.solution.join(' ')}`,
        createdAt: now,
        updatedAt: now
      });
    }
    inserted[targetLevel] += 1;

    if (LEVELS.every((level) => inserted[level] >= (needed.get(level) ?? 0))) {
      break;
    }
  }

  if (scanned === 0) {
    throw new Error('Import Lichess: aucune ligne lue dans le catalogue.');
  }

  const finalCounts = puzzles.countBuiltinsByLevel();
  logger.info(
    `Import Lichess terminé: ${scanned} lignes lues, ${rejected} rejetées, insertions=${JSON.stringify(inserted)}, totaux=${JSON.stringify(finalCounts)}`
  );
  db.close();
}

try {
  await main();
} catch (error) {
  logger.alert(`Import du catalogue Lichess en echec: ${error?.message ?? error}`);
  process.exitCode = 1;
}
