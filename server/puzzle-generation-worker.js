import { parentPort } from 'node:worker_threads';
import { Chess } from 'chess.js';
import {
  analyzePuzzleCandidate,
  buildTemplateCandidates,
  candidateFensFromGame
} from './puzzle-generator.js';

if (!parentPort) {
  throw new Error('Le worker de generation doit etre execute dans un worker thread.');
}

function parseArgs(task) {
  const level = task.level;
  const maxAttempts = Math.max(1, Math.floor(task.maxAttempts ?? 120));
  const seed = Number.isFinite(task.seed) ? task.seed : 1;
  let state = seed >>> 0 || 1;
  const rng = () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
  return { level, maxAttempts, rng };
}

function minedCandidates(games, rng) {
  const candidates = [];
  for (const game of games ?? []) {
    const moves = game?.moves ?? [];
    if (!Array.isArray(moves) || moves.length < 12) continue;
    candidates.push(...candidateFensFromGame(game, rng));
  }
  for (let index = candidates.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(rng() * (index + 1));
    [candidates[index], candidates[swapIndex]] = [candidates[swapIndex], candidates[index]];
  }
  return candidates;
}

parentPort.on('message', (message) => {
  const { id, task } = message ?? {};
  try {
    const { level, maxAttempts, rng } = parseArgs(task ?? {});
    const templates = buildTemplateCandidates(rng);
    const mined = minedCandidates(task?.games ?? [], rng);
    const ordered = level === 'very_easy' || level === 'easy'
      ? [...templates, ...mined]
      : [...mined, ...templates];
    const seen = new Set(task?.existingFens ?? []);
    const candidates = [];
    for (const fen of ordered) {
      if (seen.has(fen)) continue;
      seen.add(fen);
      try {
        if (new Chess(fen).isGameOver()) continue;
      } catch {
        continue;
      }
      candidates.push(fen);
      if (candidates.length >= maxAttempts) break;
    }

    const deadline = Date.now() + Math.max(250, Math.floor(task?.timeoutMs ?? 8000));
    const found = [];

    for (const fen of candidates) {
      if (Date.now() > deadline) break;
      let chess;
      try {
        chess = new Chess(fen);
      } catch {
        continue;
      }
      if (chess.isGameOver()) continue;

      const remaining = Math.max(50, deadline - Date.now());
      const analysis = analyzePuzzleCandidate(fen, {
        deadlineMs: Math.min(1500, remaining)
      });
      if (!analysis) continue;
      if (level && analysis.level !== level) continue;

      found.push({
        fen,
        solution: analysis.line,
        level: analysis.level,
        theme: analysis.theme,
        kind: analysis.kind,
        mateIn: analysis.mateIn ?? null
      });
      if (found.length >= (task?.limit ?? 1)) break;
    }

    parentPort.postMessage({ id, result: { candidates: found } });
  } catch (error) {
    parentPort.postMessage({
      id,
      error: {
        message: error?.message ?? 'Erreur inconnue du generateur de problemes.',
        stack: error?.stack ?? null
      }
    });
  }
});
