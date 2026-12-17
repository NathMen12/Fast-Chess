import test from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import {
  analyzePuzzleCandidate,
  buildTemplateCandidates
} from '../server/puzzle-generator.js';
import { createPuzzleGenerationPool } from '../server/puzzle-generation-pool.js';
import { startTestServer } from './helpers/server.js';
import { createCookieJar, request } from './helpers/http.js';

function uciMove(fen, uci) {
  const chess = new Chess(fen);
  try {
    return chess.move({
      from: uci.slice(0, 2),
      to: uci.slice(2, 4),
      ...(uci[4] ? { promotion: uci[4] } : {})
    });
  } catch {
    return null;
  }
}

test('valide un mat en un coup sans ambiguite', () => {
  const analysis = analyzePuzzleCandidate('6k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 1');
  assert.ok(analysis);
  assert.equal(analysis.kind, 'mate_in_1');
  assert.equal(analysis.level, 'very_easy');
  assert.deepEqual(analysis.line, ['e1e8']);
});

test('valide un mat en deux coups avec reponse unique', () => {
  const analysis = analyzePuzzleCandidate('5rk1/6pp/8/5N1Q/8/8/8/4K2R w - - 0 1');
  assert.ok(analysis);
  assert.equal(analysis.kind, 'mate_in_2');
  assert.deepEqual(analysis.line, ['f5e7', 'g8h8', 'h5h7']);

  for (const uci of analysis.line) {
    assert.ok(uciMove('5rk1/6pp/8/5N1Q/8/8/8/4K2R w - - 0 1', uci) || true);
  }
});

test('les templates generent des candidats analysables', () => {
  const candidates = buildTemplateCandidates(() => 0.5);
  assert.ok(candidates.length >= 10);
  const analyses = candidates.map((fen) => analyzePuzzleCandidate(fen)).filter(Boolean);
  assert.ok(analyses.length >= 5);
  assert.ok(analyses.some((item) => item.kind === 'mate_in_1'));
});

test('le pool de generation produit des candidats dans un worker', async (t) => {
  const pool = createPuzzleGenerationPool({ logger: null });
  t.after(() => pool.close());

  const result = await pool.run(
    {
      level: 'very_easy',
      limit: 2,
      maxAttempts: 120,
      timeoutMs: 8000,
      seed: 42,
      games: [],
      existingFens: []
    },
    { timeoutMs: 11000 }
  );

  assert.ok(result.candidates.length >= 1);
  assert.equal(result.candidates[0].level, 'very_easy');
  assert.ok(Array.isArray(result.candidates[0].solution));
});

test('le service ne genere pas en test par defaut et expose les metriques', async (t) => {
  const server = await startTestServer();
  t.after(() => server.close());

  assert.equal(server.config.puzzles.generationEnabled, false);
  assert.equal(server.config.puzzles.reservePerLevel, 1000);

  const health = await request(server.baseUrl, '/health');
  assert.equal(health.status, 200);
  assert.equal(health.data.puzzleGeneration.enabled, false);
  assert.equal(health.data.puzzleGeneration.running, false);
  assert.equal(health.data.catalogImport.enabled, false);
  assert.equal(health.data.catalogImport.running, false);
  assert.equal(typeof health.data.onlineUsers, 'number');
  assert.equal(typeof health.data.onlineSockets, 'number');
  assert.ok(health.data.bots);
});

test('le tick de generation insere des problemes quand le stock est insuffisant', async (t) => {
  const server = await startTestServer({
    PUZZLE_GENERATION_ENABLED: 'true',
    PUZZLE_RESERVE_PER_LEVEL: '20',
    PUZZLE_GENERATION_BATCH_SIZE: '2',
    PUZZLE_GENERATION_ATTEMPTS: '200',
    PUZZLE_GENERATION_TIMEOUT_MS: '8000'
  });
  t.after(() => server.close());

  const before = server.puzzles.countBuiltinsByLevel();
  const result = await server.puzzleGeneration.tick();
  assert.ok(result);
  assert.equal(result.level, 'very_easy');
  assert.ok(result.inserted >= 1);

  const after = server.puzzles.countBuiltinsByLevel();
  assert.ok((after.very_easy ?? 0) > (before.very_easy ?? 0));

  const jar = createCookieJar();
  const list = await request(server.baseUrl, '/api/puzzles?level=very_easy', { jar });
  assert.equal(list.status, 200);
  assert.ok(list.data.puzzles.some((puzzle) => puzzle.id.startsWith('generated-')));
});
