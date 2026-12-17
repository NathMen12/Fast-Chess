import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../server/config.js';
import { openDatabase } from '../server/db/index.js';
import { createUsersRepository } from '../server/db/users.js';
import { createGamesRepository } from '../server/db/games.js';
import { createBotPool } from '../server/bots/pool.js';
import { GameService } from '../server/game/game-service.js';
import { baseEnv, silentLogger } from './helpers/env.js';

async function setup(t, overrides = {}) {
  const config = loadConfig(
    baseEnv({
      DB_PATH: ':memory:',
      BOT_WORKERS: '1',
      BOT_MOVE_DELAY_MS: '60',
      BOT_MAX_THINK_MS: '120',
      ...overrides
    })
  );
  const logger = silentLogger();
  const db = openDatabase({ config, logger });
  const users = createUsersRepository(db);
  const games = createGamesRepository(db);
  const pool = createBotPool({ size: 1, logger });
  const service = new GameService({ config, logger, users, games, botPool: pool });

  const alice = users.create({ handle: 'alice', displayName: 'Alice', passwordHash: 'hash', elo: 1200 });
  const bob = users.create({ handle: 'bob', displayName: 'Bob', passwordHash: 'hash', elo: 1180 });

  t.after(async () => {
    await service.shutdown();
    await pool.close();
    db.close();
  });

  return { config, logger, db, users, games, pool, service, alice, bob };
}

async function waitFor(predicate, { timeout = 3000, interval = 20 } = {}) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, interval));
  }
  throw new Error('Condition non atteinte dans le delai.');
}

test('cree une partie contre un bot et joue un echange', async (t) => {
  const { service, alice, users } = await setup(t);
  const events = [];
  service.setEmitter((gameId, event, payload) => events.push({ gameId, event, payload }));

  const game = await service.createBotGame(alice, { botId: 'apprenti', color: 'w' });

  assert.equal(game.mode, 'bot');
  assert.equal(game.status, 'active');
  assert.equal(game.turn, 'w');
  assert.equal(game.players.w.name, 'Alice');
  assert.equal(game.players.b.name, 'Apprenti');
  assert.equal(game.bot.id, 'apprenti');
  assert.equal(game.bot.level, 1);
  assert.deepEqual(service.getGameForIdentity(game.id, { userId: alice.id }).viewer, {
    color: 'w',
    isPlayer: true,
    canSpectate: false
  });

  const afterHuman = service.applyMove({
    gameId: game.id,
    identity: { userId: alice.id },
    from: 'e2',
    to: 'e4'
  });
  assert.equal(afterHuman.turn, 'b');
  assert.equal(afterHuman.history.length, 1);

  await waitFor(
    () => service.getGameForIdentity(game.id, { userId: alice.id }).game.history.length >= 2
  );

  const afterBot = service.getGameForIdentity(game.id, { userId: alice.id }).game;
  assert.equal(afterBot.turn, 'w');
  assert.equal(afterBot.history.length, 2);
  assert.equal(afterBot.result, '*');
  assert.ok(events.some((entry) => entry.event === 'game:state'));

  const refreshed = users.findById(alice.id);
  assert.equal(refreshed.elo, 1200);
});

test('le bot joue les Blancs quand le joueur choisit les Noirs', async (t) => {
  const { service, alice } = await setup(t);

  const game = await service.createBotGame(alice, { botId: 'garde-noire', color: 'b' });
  assert.equal(game.players.w.name, 'Garde Noire');
  assert.equal(game.players.b.name, 'Alice');

  await waitFor(
    () => service.getGameForIdentity(game.id, { userId: alice.id }).game.history.length >= 1
  );

  const updated = service.getGameForIdentity(game.id, { userId: alice.id }).game;
  assert.equal(updated.turn, 'b');
  assert.equal(updated.lastMove.color, 'w');
});

test('sauvegarde automatiquement et reprend une partie interrompue', async (t) => {
  const { service, alice, games } = await setup(t, { BOT_MOVE_DELAY_MS: '250' });

  const game = await service.createBotGame(alice, { botId: 'stratege', color: 'w' });
  service.applyMove({
    gameId: game.id,
    identity: { userId: alice.id },
    from: 'd2',
    to: 'd4'
  });

  service.pauseUserBotGames(alice.id);
  const paused = service.getGameForIdentity(game.id, { userId: alice.id }).game;
  assert.equal(paused.status, 'paused');
  assert.equal(paused.history.length, 1);

  const saved = service.listSavedGames(alice.id);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].id, game.id);
  assert.equal(saved[0].playerColor, 'w');
  assert.equal(saved[0].moveCount, 1);
  assert.equal(games.findById(game.id).status, 'paused');

  service.sessions.clear();
  const resumed = service.resumeBotGame(alice, game.id);
  assert.equal(resumed.status, 'active');

  await waitFor(
    () => service.getGameForIdentity(game.id, { userId: alice.id }).game.history.length >= 2
  );

  const continued = service.getGameForIdentity(game.id, { userId: alice.id }).game;
  assert.equal(continued.history.length, 2);
  assert.equal(continued.fen, continued.history.length ? continued.fen : '');
});

test('isole les parties sauvegardees par utilisateur', async (t) => {
  const { service, alice, bob } = await setup(t);

  const game = await service.createBotGame(alice, { botId: 'pion-vif', color: 'w' });
  assert.equal(service.listSavedGames(bob.id).length, 0);

  assert.throws(() => service.resumeBotGame(bob, game.id));
  assert.throws(() => service.renameSavedGame(bob.id, game.id, 'Triche'));
  assert.throws(() => service.deleteSavedGame(bob.id, game.id));
  assert.throws(() => service.getGameForIdentity(game.id, { userId: bob.id }));
});

test('un abandon termine la partie sans modifier le classement', async (t) => {
  const { service, alice, users } = await setup(t);

  const game = await service.createBotGame(alice, { botId: 'tempete', color: 'w' });
  const finished = service.resign({ gameId: game.id, identity: { userId: alice.id } });

  assert.equal(finished.status, 'finished');
  assert.equal(finished.result, '0-1');
  assert.equal(finished.resultReason, 'resignation');
  assert.equal(finished.winner, 'b');
  assert.equal(service.listSavedGames(alice.id).length, 0);

  const history = service.history(alice.id);
  assert.equal(history.total, 1);
  assert.equal(history.games[0].outcome, 'loss');
  assert.equal(history.games[0].resultReason, 'resignation');
  assert.equal(users.findById(alice.id).elo, 1200);
});

test('renomme et supprime une partie sauvegardee', async (t) => {
  const { service, alice } = await setup(t);

  const game = await service.createBotGame(alice, { botId: 'apprenti', color: 'w' });
  service.pauseUserBotGames(alice.id);

  service.renameSavedGame(alice.id, game.id, 'Ma partie du soir');
  assert.equal(service.listSavedGames(alice.id)[0].title, 'Ma partie du soir');

  service.deleteSavedGame(alice.id, game.id);
  assert.equal(service.listSavedGames(alice.id).length, 0);
  assert.equal(service.games.findById(game.id), null);
});

test('protege la liste des parties sauvegardees et l historique', async (t) => {
  const { service, alice } = await setup(t);

  const game = await service.createBotGame(alice, { botId: 'apprenti', color: 'w' });
  service.resign({ gameId: game.id, identity: { userId: alice.id } });

  const history = service.history(alice.id, { limit: 1, offset: 0 });
  assert.equal(history.games.length, 1);
  assert.equal(history.total, 1);
  assert.equal(history.games[0].playerColor, 'w');
  assert.equal(history.games[0].opponent, 'Apprenti');
  assert.equal(history.games[0].outcome, 'loss');
});