import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer } from './helpers/server.js';
import { createCookieJar, request } from './helpers/http.js';

const PASSWORD = 'motdepasse123';

async function register(server, displayName) {
  const jar = createCookieJar();
  const response = await request(server.baseUrl, '/api/auth/register', {
    method: 'POST',
    body: {
      displayName,
      handle: displayName.toLowerCase(),
      password: PASSWORD
    },
    jar
  });
  assert.equal(response.status, 201);
  return { jar, user: response.data.user };
}

async function createGroup(server, owner, name = 'Cercle') {
  const response = await request(server.baseUrl, '/api/groups', {
    method: 'POST',
    body: {
      name,
      description: '',
      icon: 'knight',
      initialElo: 1400,
      kFactor: 24
    },
    jar: owner.jar
  });
  assert.equal(response.status, 201);
  return response.data.group;
}

test('le catalogue integre contient les cinq niveaux et resout un probleme', async (t) => {
  const server = await startTestServer();
  t.after(() => server.close());
  const alice = await register(server, 'Alice');

  const list = await request(server.baseUrl, '/api/puzzles', { jar: alice.jar });
  assert.equal(list.status, 200);
  assert.equal(list.data.puzzles.length, 10);
  assert.deepEqual(
    [...new Set(list.data.puzzles.map((puzzle) => puzzle.level))].sort(),
    ['easy', 'expert', 'hard', 'medium', 'very_easy']
  );

  const puzzle = list.data.puzzles.find((item) => item.id === 'builtin-very-easy-1');
  assert.ok(puzzle);
  assert.equal(puzzle.solution, undefined);

  const started = await request(server.baseUrl, `/api/puzzles/${puzzle.id}/attempts`, {
    method: 'POST',
    jar: alice.jar,
    body: {}
  });
  assert.equal(started.status, 201);
  assert.equal(started.data.counted, true);

  const solved = await request(server.baseUrl, `/api/puzzles/${puzzle.id}/move`, {
    method: 'POST',
    jar: alice.jar,
    body: { move: { from: 'e1', to: 'e8' } }
  });
  assert.equal(solved.status, 200);
  assert.equal(solved.data.status, 'solved');
  assert.deepEqual(solved.data.puzzle.solution, ['e1e8']);

  const summary = await request(server.baseUrl, `/api/puzzles/${puzzle.id}/attempts-summary`, {
    jar: alice.jar
  });
  assert.equal(summary.status, 403);

  const hint = await request(server.baseUrl, `/api/puzzles/${puzzle.id}/hint`, {
    method: 'POST',
    jar: alice.jar,
    body: {}
  });
  assert.equal(hint.status, 200);
  assert.equal(typeof hint.data.hint, 'string');
});

test('un mauvais coup echoue et un invite ne compte pas dans les statistiques', async (t) => {
  const server = await startTestServer();
  t.after(() => server.close());
  const alice = await register(server, 'Alice');
  const jar = createCookieJar();

  const guestMove = await request(server.baseUrl, '/api/puzzles/builtin-very-easy-1/move', {
    method: 'POST',
    jar,
    body: { move: { from: 'e1', to: 'e2' } }
  });
  assert.equal(guestMove.status, 200);
  assert.equal(guestMove.data.status, 'failed');
  assert.equal(guestMove.data.counted, false);

  const failed = await request(server.baseUrl, '/api/puzzles/builtin-very-easy-1/attempts', {
    method: 'POST',
    jar: alice.jar,
    body: {}
  });
  assert.equal(failed.status, 201);

  const wrong = await request(server.baseUrl, '/api/puzzles/builtin-very-easy-1/move', {
    method: 'POST',
    jar: alice.jar,
    body: { move: { from: 'e1', to: 'e2' } }
  });
  assert.equal(wrong.status, 200);
  assert.equal(wrong.data.status, 'failed');
  assert.equal(wrong.data.counted, true);
});

test('creation par lien, probleme de groupe et suivi reserve au createur ou aux admins', async (t) => {
  const server = await startTestServer();
  t.after(() => server.close());
  const alice = await register(server, 'Alice');
  const bob = await register(server, 'Bob');
  const carol = await register(server, 'Carol');
  const group = await createGroup(server, alice);

  await request(server.baseUrl, '/api/groups/join', {
    method: 'POST',
    jar: bob.jar,
    body: { code: group.joinCode }
  });

  const created = await request(server.baseUrl, '/api/puzzles', {
    method: 'POST',
    jar: alice.jar,
    body: {
      title: 'Mat rapide',
      fen: '6k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 1',
      level: 'very_easy',
      theme: 'Mat',
      solution: ['e1e8'],
      groupId: group.id
    }
  });
  assert.equal(created.status, 201);
  assert.equal(created.data.puzzle.visibility, 'group');
  assert.ok(created.data.puzzle.shareToken);
  assert.equal(created.data.puzzle.canHint, false);
  assert.equal(created.data.puzzle.canReveal, false);
  assert.equal(created.data.puzzle.mateIn, 1);
  assert.equal(created.data.puzzle.objective, 'Mat en 1 coup');

  const outsider = await request(server.baseUrl, `/api/puzzles/${created.data.puzzle.id}`, {
    jar: carol.jar
  });
  assert.equal(outsider.status, 404);

  const list = await request(server.baseUrl, `/api/groups/${group.id}/puzzles`, { jar: bob.jar });
  assert.equal(list.status, 200);
  assert.equal(list.data.puzzles.length, 1);
  assert.equal(list.data.puzzles[0].myStatus, 'not_started');

  const started = await request(server.baseUrl, `/api/puzzles/${created.data.puzzle.id}/attempts`, {
    method: 'POST',
    jar: bob.jar,
    body: {}
  });
  assert.equal(started.status, 201);

  const solved = await request(server.baseUrl, `/api/puzzles/${created.data.puzzle.id}/move`, {
    method: 'POST',
    jar: bob.jar,
    body: { move: { from: 'e1', to: 'e8' } }
  });
  assert.equal(solved.status, 200);
  assert.equal(solved.data.status, 'solved');

  const summaryBob = await request(server.baseUrl, `/api/puzzles/${created.data.puzzle.id}/attempts-summary`, {
    jar: bob.jar
  });
  assert.equal(summaryBob.status, 403);

  const summaryAlice = await request(server.baseUrl, `/api/puzzles/${created.data.puzzle.id}/attempts-summary`, {
    jar: alice.jar
  });
  assert.equal(summaryAlice.status, 200);
  assert.equal(summaryAlice.data.totals.solved, 1);
  assert.equal(summaryAlice.data.attempts[0].displayName, 'Bob');
});

test('un mat en un coup plus court que la solution annoncee est accepte', async (t) => {
  const server = await startTestServer();
  t.after(() => server.close());
  const alice = await register(server, 'Alice');
  const now = new Date().toISOString();
  server.puzzles.insert({
    id: 'builtin-alt-mate',
    title: 'Mat alternatif',
    fen: '4r1k1/5ppp/8/8/8/8/5PPP/3QR1K1 w - - 0 1',
    solution: ['d1d8', 'e8d8', 'e1e8'],
    level: 'medium',
    theme: 'Mat en deux coups',
    source: 'builtin',
    creatorUserId: null,
    groupId: null,
    visibility: 'public',
    shareToken: null,
    createdAt: now,
    updatedAt: now
  });

  const started = await request(server.baseUrl, '/api/puzzles/builtin-alt-mate/attempts', {
    method: 'POST',
    jar: alice.jar,
    body: {}
  });
  assert.equal(started.status, 201);

  const solved = await request(server.baseUrl, '/api/puzzles/builtin-alt-mate/move', {
    method: 'POST',
    jar: alice.jar,
    body: { move: { from: 'e1', to: 'e8' } }
  });
  assert.equal(solved.status, 200);
  assert.equal(solved.data.status, 'solved');
});

test('la selection evite de repeter la meme famille recente', async (t) => {
  const server = await startTestServer();
  t.after(() => server.close());
  const now = new Date().toISOString();
  const existing = server.puzzles.list({ level: 'very_easy', source: 'builtin' }).map((row) => row.id);
  const fen = '6k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 1';
  const insert = (id, solution) =>
    server.puzzles.insert({
      id,
      title: id,
      fen,
      solution,
      level: 'very_easy',
      theme: 'Mat en un coup',
      source: 'builtin',
      creatorUserId: null,
      groupId: null,
      visibility: 'public',
      shareToken: null,
      createdAt: now,
      updatedAt: now
    });

  insert('family-a', ['e1e8']);
  insert('family-b', ['e1e8']);
  insert('family-c', ['e1e8']);
  insert('family-d', ['e1e8']);
  insert('family-z', ['d1d8']);

  const result = server.puzzleService.nextPuzzle({
    level: 'very_easy',
    excludeIds: [...existing, 'family-a', 'family-b', 'family-c']
  });
  assert.equal(result.puzzle.id, 'family-z');
});

test('resout une solution multi-coups et un gain materiel en deux plis', async (t) => {
  const server = await startTestServer();
  t.after(() => server.close());
  const alice = await register(server, 'Alice');
  const now = new Date().toISOString();
  const insert = (id, solution, kind, theme) =>
    server.puzzles.insert({
      id,
      title: id,
      fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
      solution,
      level: 'easy',
      theme,
      source: 'builtin',
      creatorUserId: null,
      groupId: null,
      visibility: 'public',
      shareToken: null,
      kind,
      createdAt: now,
      updatedAt: now
    });

  insert('builtin-multi', ['e2e4', 'e7e5', 'g1f3'], 'tactic', 'Tactique');
  insert('builtin-material', ['e2e4', 'e7e5'], 'material_gain', 'Gain matériel');

  const first = await request(server.baseUrl, '/api/puzzles/builtin-multi/attempts', {
    method: 'POST',
    jar: alice.jar,
    body: {}
  });
  assert.equal(first.status, 201);

  const reply = await request(server.baseUrl, '/api/puzzles/builtin-multi/move', {
    method: 'POST',
    jar: alice.jar,
    body: { move: { from: 'e2', to: 'e4' } }
  });
  assert.equal(reply.status, 200);
  assert.equal(reply.data.status, 'correct');
  assert.equal(reply.data.reply, 'e7e5');

  const solved = await request(server.baseUrl, '/api/puzzles/builtin-multi/move', {
    method: 'POST',
    jar: alice.jar,
    body: { move: { from: 'g1', to: 'f3' } }
  });
  assert.equal(solved.status, 200);
  assert.equal(solved.data.status, 'solved');
  assert.equal(solved.data.attempt.moves.length, 3);

  const material = await request(server.baseUrl, '/api/puzzles/builtin-material/move', {
    method: 'POST',
    jar: alice.jar,
    body: { move: { from: 'e2', to: 'e4' } }
  });
  assert.equal(material.status, 200);
  assert.equal(material.data.status, 'solved');
  assert.equal(material.data.reply, 'e7e5');
  assert.equal(material.data.attempt.moves.length, 2);
  assert.ok(Array.isArray(material.data.puzzle.solution));
});

test('un non-membre ne peut pas lister les problemes d un groupe', async (t) => {
  const server = await startTestServer();
  t.after(() => server.close());
  const alice = await register(server, 'Alice');
  const bob = await register(server, 'Bob');
  const carol = await register(server, 'Carol');
  const group = await createGroup(server, alice);

  await request(server.baseUrl, '/api/groups/join', {
    method: 'POST',
    jar: bob.jar,
    body: { code: group.joinCode }
  });

  const created = await request(server.baseUrl, '/api/puzzles', {
    method: 'POST',
    jar: alice.jar,
    body: {
      title: 'Mat groupe',
      fen: '6k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 1',
      level: 'very_easy',
      theme: 'Mat',
      solution: ['e1e8'],
      groupId: group.id
    }
  });
  assert.equal(created.status, 201);

  const memberList = await request(
    server.baseUrl,
    `/api/puzzles?groupId=${encodeURIComponent(group.id)}`,
    { jar: bob.jar }
  );
  assert.equal(memberList.status, 200);
  assert.ok(memberList.data.puzzles.some((puzzle) => puzzle.id === created.data.puzzle.id));

  const outsiderList = await request(
    server.baseUrl,
    `/api/puzzles?groupId=${encodeURIComponent(group.id)}`,
    { jar: carol.jar }
  );
  assert.equal(outsiderList.status, 200);
  assert.equal(outsiderList.data.puzzles.length, 0);
});

test('les comptes de groupe sont restreints aux problemes autorises', async (t) => {
  const server = await startTestServer();
  t.after(() => server.close());
  const alice = await register(server, 'Alice');
  const group = await createGroup(server, alice);

  const access = await request(server.baseUrl, `/api/groups/${group.id}/access`, {
    method: 'POST',
    jar: alice.jar,
    body: { displayName: 'Member One' }
  });
  assert.equal(access.status, 201);
  const groupJar = createCookieJar();
  const login = await request(server.baseUrl, '/api/groups/access/login', {
    method: 'POST',
    jar: groupJar,
    body: { code: access.data.code }
  });
  assert.equal(login.status, 200);

  const forbiddenList = await request(server.baseUrl, '/api/puzzles', { jar: groupJar });
  assert.equal(forbiddenList.status, 200);
  assert.equal(forbiddenList.data.puzzles.length, 0);

  const forbiddenPuzzle = await request(server.baseUrl, '/api/puzzles/builtin-very-easy-1', {
    jar: groupJar
  });
  assert.equal(forbiddenPuzzle.status, 404);

  const forbiddenCreate = await request(server.baseUrl, '/api/puzzles', {
    method: 'POST',
    jar: groupJar,
    body: {
      title: 'Interdit',
      fen: '6k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 1',
      level: 'very_easy',
      theme: 'Mat',
      solution: ['e1e8']
    }
  });
  assert.equal(forbiddenCreate.status, 403);

  const updated = await request(server.baseUrl, `/api/groups/${group.id}`, {
    method: 'PATCH',
    jar: alice.jar,
    body: { allowPublicPuzzles: true }
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.data.group.allowPublicPuzzles, true);
  assert.equal(updated.data.group.name, group.name);
  assert.equal(updated.data.group.icon, group.icon);

  const allowedList = await request(server.baseUrl, '/api/puzzles', { jar: groupJar });
  assert.equal(allowedList.status, 200);
  assert.equal(allowedList.data.puzzles.length, 10);

  const allowedPuzzle = await request(server.baseUrl, '/api/puzzles/builtin-very-easy-1', {
    jar: groupJar
  });
  assert.equal(allowedPuzzle.status, 200);
});

test('un mat en deux coups exige la ligne complete jusqu au mat', async (t) => {
  const server = await startTestServer();
  t.after(() => server.close());
  const alice = await register(server, 'Alice');

  const started = await request(server.baseUrl, '/api/puzzles/builtin-hard-1/attempts', {
    method: 'POST',
    jar: alice.jar,
    body: {}
  });
  assert.equal(started.status, 201);
  assert.equal(started.data.puzzle.movesToPlay, 2);

  const key = await request(server.baseUrl, '/api/puzzles/builtin-hard-1/move', {
    method: 'POST',
    jar: alice.jar,
    body: { move: { from: 'e8', to: 'e1' } }
  });
  assert.equal(key.status, 200);
  assert.equal(key.data.status, 'correct');
  assert.equal(key.data.reply, 'g1f2');

  const mate = await request(server.baseUrl, '/api/puzzles/builtin-hard-1/move', {
    method: 'POST',
    jar: alice.jar,
    body: { move: { from: 'e1', to: 'f1' } }
  });
  assert.equal(mate.status, 200);
  assert.equal(mate.data.status, 'solved');
  assert.equal(mate.data.attempt.moves.length, 3);
});

test('moderation des problemes de groupe', async (t) => {
  const server = await startTestServer();
  t.after(() => server.close());
  const alice = await register(server, 'Alice');
  const bob = await register(server, 'Bob');
  const carol = await register(server, 'Carol');
  const group = await createGroup(server, alice);

  for (const member of [bob, carol]) {
    await request(server.baseUrl, '/api/groups/join', {
      method: 'POST',
      jar: member.jar,
      body: { code: group.joinCode }
    });
  }

  const created = await request(server.baseUrl, '/api/puzzles', {
    method: 'POST',
    jar: bob.jar,
    body: {
      title: 'Probleme de Bob',
      fen: '6k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 1',
      level: 'very_easy',
      theme: 'Mat',
      solution: ['e1e8'],
      groupId: group.id
    }
  });
  assert.equal(created.status, 201);
  const puzzleId = created.data.puzzle.id;

  const memberList = await request(server.baseUrl, `/api/groups/${group.id}/puzzles`, {
    jar: bob.jar
  });
  const bobPuzzle = memberList.data.puzzles.find((item) => item.id === puzzleId);
  assert.equal(bobPuzzle.canManage, true);
  assert.ok(Array.isArray(bobPuzzle.solution));

  const carolList = await request(server.baseUrl, `/api/groups/${group.id}/puzzles`, {
    jar: carol.jar
  });
  assert.equal(carolList.data.puzzles.find((item) => item.id === puzzleId).canManage, false);

  const carolUpdate = await request(server.baseUrl, `/api/puzzles/${puzzleId}`, {
    method: 'PATCH',
    jar: carol.jar,
    body: { title: 'Interdit' }
  });
  assert.equal(carolUpdate.status, 403);

  const carolDelete = await request(server.baseUrl, `/api/puzzles/${puzzleId}`, {
    method: 'DELETE',
    jar: carol.jar
  });
  assert.equal(carolDelete.status, 403);

  const started = await request(server.baseUrl, `/api/puzzles/${puzzleId}/attempts`, {
    method: 'POST',
    jar: carol.jar,
    body: {}
  });
  assert.equal(started.status, 201);

  const updated = await request(server.baseUrl, `/api/puzzles/${puzzleId}`, {
    method: 'PATCH',
    jar: bob.jar,
    body: {
      title: 'Probleme corrige',
      theme: 'Mat',
      level: 'easy',
      fen: '6k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 1',
      solution: ['e1e8']
    }
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.data.puzzle.title, 'Probleme corrige');
  assert.equal(updated.data.puzzle.level, 'easy');

  const summary = await request(server.baseUrl, `/api/puzzles/${puzzleId}/attempts-summary`, {
    jar: alice.jar
  });
  assert.equal(summary.status, 200);
  assert.equal(summary.data.totals.users, 1);

  const reset = await request(server.baseUrl, `/api/puzzles/${puzzleId}/attempts/reset`, {
    method: 'POST',
    jar: alice.jar
  });
  assert.equal(reset.status, 200);
  assert.equal(reset.data.reset >= 1, true);

  const afterReset = await request(server.baseUrl, `/api/puzzles/${puzzleId}/attempts-summary`, {
    jar: alice.jar
  });
  assert.equal(afterReset.data.totals.users, 0);

  const deleted = await request(server.baseUrl, `/api/puzzles/${puzzleId}`, {
    method: 'DELETE',
    jar: alice.jar
  });
  assert.equal(deleted.status, 204);

  const missing = await request(server.baseUrl, `/api/puzzles/${puzzleId}`);
  assert.equal(missing.status, 404);
});

test('la purge des problemes generes localement epargne les imports Lichess', async (t) => {
  const server = await startTestServer();
  t.after(() => server.close());
  const now = new Date().toISOString();
  const base = {
    title: 'Test',
    fen: '6k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 1',
    solution: ['e1e8'],
    level: 'very_easy',
    theme: 'Mat',
    source: 'builtin',
    creatorUserId: null,
    groupId: null,
    visibility: 'public',
    shareToken: null,
    createdAt: now,
    updatedAt: now
  };
  server.puzzles.insert({ ...base, id: 'generated-local-test', generated: true, externalId: null });
  server.puzzles.insert({ ...base, id: 'lichess-test-keep', generated: true, externalId: 'lichess:test' });

  const removed = server.puzzles.deleteLocalGenerated();
  assert.equal(removed >= 1, true);
  assert.equal(server.puzzles.findById('generated-local-test'), null);
  assert.ok(server.puzzles.findById('lichess-test-keep'));
});

test('expose l objectif de mat et le nombre de coups', async (t) => {
  const server = await startTestServer();
  t.after(() => server.close());

  const mateInOne = await request(server.baseUrl, '/api/puzzles/builtin-very-easy-1');
  assert.equal(mateInOne.status, 200);
  assert.equal(mateInOne.data.puzzle.mateIn, 1);
  assert.equal(mateInOne.data.puzzle.movesToPlay, 1);
  assert.equal(mateInOne.data.puzzle.objective, 'Mat en 1 coup');

  const mateInTwo = await request(server.baseUrl, '/api/puzzles/builtin-hard-1');
  assert.equal(mateInTwo.status, 200);
  assert.equal(mateInTwo.data.puzzle.mateIn, 2);
  assert.equal(mateInTwo.data.puzzle.movesToPlay, 2);
  assert.equal(mateInTwo.data.puzzle.objective, 'Mat en 2 coups');

  const tactic = await request(server.baseUrl, '/api/puzzles/builtin-medium-1');
  assert.equal(tactic.status, 200);
  assert.equal(tactic.data.puzzle.mateIn, null);
  assert.equal(tactic.data.puzzle.movesToPlay, 1);
  assert.equal(tactic.data.puzzle.objective, 'Tactique en 1 coup');
});
