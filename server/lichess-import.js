import { Chess } from 'chess.js';

const UCI_PATTERN = /^[a-h][1-8][a-h][1-8][qrbn]?$/;
const ZSTD_FRAME_MAGIC = 0xfd2fb528;
const ZSTD_SKIPPABLE_MIN = 0x184d2a50;
const ZSTD_SKIPPABLE_MAX = 0x184d2a5f;

export function findZstdFrameOffset(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) return -1;
  let offset = 0;
  while (offset + 4 <= buffer.length) {
    const magic = buffer.readUInt32LE(offset);
    if (magic === ZSTD_FRAME_MAGIC) return offset;
    if (magic >= ZSTD_SKIPPABLE_MIN && magic <= ZSTD_SKIPPABLE_MAX) {
      if (offset + 8 > buffer.length) return -1;
      const skipSize = buffer.readUInt32LE(offset + 4);
      if (skipSize > 16 * 1024 * 1024) return -1;
      const next = offset + 8 + skipSize;
      if (next > buffer.length) return -1;
      offset = next;
      continue;
    }
    return -1;
  }
  return -1;
}

export function hasZstdFrame(buffer) {
  return findZstdFrameOffset(buffer) >= 0;
}

export function parseStoredSolution(solutionJson) {
  if (Array.isArray(solutionJson)) return solutionJson;
  try {
    const parsed = JSON.parse(String(solutionJson ?? '[]'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function validateMatLine(fen, solution) {
  if (!Array.isArray(solution) || solution.length === 0 || solution.length % 2 === 0) {
    return null;
  }

  let chess;
  try {
    chess = new Chess(fen);
  } catch {
    return null;
  }
  if (chess.isGameOver()) return null;

  for (const rawMove of solution) {
    const uci = String(rawMove ?? '').trim().toLowerCase();
    if (!UCI_PATTERN.test(uci)) return null;
    try {
      chess.move({
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        ...(uci[4] ? { promotion: uci[4] } : {})
      });
    } catch {
      return null;
    }
  }

  if (!chess.isCheckmate()) return null;

  const moves = (solution.length + 1) / 2;
  return {
    moves,
    kind: `mate_in_${moves}`,
    mateIn: moves
  };
}

export function mateThemeLabel(moves) {
  return `Mat en ${moves} coup${moves > 1 ? 's' : ''}`;
}

export function validateImportedMatPuzzle({
  fen,
  solution,
  expectedLevel,
  lichessMateIn = null,
  theme = null,
  levels = []
}) {
  const line = validateMatLine(fen, solution);
  if (!line) return null;
  if (lichessMateIn && Number(lichessMateIn) !== line.moves) return null;

  const themeLabel = /^mat\b/i.test(String(theme ?? ''))
    ? String(theme)
    : mateThemeLabel(line.moves);

  return {
    level: expectedLevel,
    kind: line.kind,
    mateIn: line.mateIn,
    theme: themeLabel
  };
}

export function revalidateImportedPuzzles({ puzzles, logger, dryRun = false, now = new Date().toISOString() }) {
  const rows = typeof puzzles.listImported === 'function' ? puzzles.listImported() : [];
  let kept = 0;
  let deleted = 0;
  let updated = 0;

  for (const row of rows) {
    const solution = parseStoredSolution(row.solution_json ?? row.solution);
    const line = validateMatLine(row.fen, solution);
    if (!line) {
      deleted += 1;
      if (!dryRun) puzzles.deleteById?.(row.id);
      continue;
    }

    kept += 1;
    const theme = /^mat\b/i.test(String(row.theme ?? ''))
      ? row.theme
      : mateThemeLabel(line.moves);
    const currentMateIn = Number(row.mate_in ?? row.mateIn ?? 0);
    if (
      row.kind !== line.kind ||
      currentMateIn !== line.mateIn ||
      (row.theme ?? null) !== theme
    ) {
      updated += 1;
      if (!dryRun) {
        puzzles.updateMetadata?.(row.id, {
          kind: line.kind,
          mateIn: line.mateIn,
          theme,
          updatedAt: now
        });
      }
    }
  }

  logger?.info?.(
    `Revalidation du catalogue Lichess: ${rows.length} analyses, ${kept} conserves, ${deleted} supprimes, ${updated} mis a jour${dryRun ? ' (simulation)' : ''}`
  );

  return { scanned: rows.length, kept, deleted, updated };
}
