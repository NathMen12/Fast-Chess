import { createUsersRepository } from './db/users.js';
import { createGamesRepository } from './db/games.js';
import { createFriendsRepository } from './db/friends.js';
import { createLeaderboardRepository } from './db/leaderboard.js';
import { createAdminRepository } from './db/admin.js';
import { createGroupsRepository } from './db/groups.js';
import { createPuzzlesRepository } from './db/puzzles.js';
import { PuzzleService } from './puzzle-service.js';
import { createPuzzleGenerationPool } from './puzzle-generation-pool.js';
import { createCatalogImporter } from './catalog-import.js';
import { createBotPool } from './bots/pool.js';
import { GameService } from './game/game-service.js';
import { Matchmaking } from './game/matchmaking.js';
import { InviteService } from './game/invite-service.js';
import { Presence } from './presence.js';
import { NotificationHub } from './notifications.js';
import { AccountService } from './account-service.js';
import { GroupService } from './group-service.js';
import { bootstrapAdminAccount } from './admin/bootstrap.js';

export function createServices({ config, db, logger }) {
  const users = createUsersRepository(db);
  const games = createGamesRepository(db);
  const friends = createFriendsRepository(db);
  const leaderboard = createLeaderboardRepository(db);
  const admin = createAdminRepository(db);
  const groups = createGroupsRepository(db);
  const puzzles = createPuzzlesRepository(db);
  const presence = new Presence();
  const notifications = new NotificationHub();
  const botPool = createBotPool({ size: config.bots.workers, logger });
  const gameService = new GameService({
    config,
    logger,
    users,
    games,
    botPool,
    groups,
    notifications
  });
  const matchmaking = new Matchmaking({
    config,
    logger,
    users,
    gameService
  });
  const inviteService = new InviteService({
    logger,
    users,
    friends,
    presence,
    gameService,
    notifications
  });
  const accountService = new AccountService({
    db,
    logger,
    gameService,
    matchmaking,
    inviteService,
    notifications,
    users,
    config,
    presence,
    groups
  });
  const groupService = new GroupService({
    config,
    logger,
    users,
    groups,
    presence,
    gameService,
    notifications
  });
  const puzzleService = new PuzzleService({
    puzzles,
    groups,
    logger
  });
  puzzleService.seedBuiltin();
  if (!config.puzzles.generationEnabled && typeof puzzles.deleteLocalGenerated === 'function') {
    const removed = puzzles.deleteLocalGenerated();
    if (removed > 0) {
      logger.info(`${removed} probleme(s) genere(s) localement supprime(s) du catalogue`);
    }
  }

  const puzzleGenerationPool = createPuzzleGenerationPool({ logger });
  const PUZZLE_LEVEL_ORDER = ['very_easy', 'easy', 'medium', 'hard', 'expert'];
  const gamesRepoListFinished = (limit) => games.listFinishedForAnalysis(limit);

  function generatedTitle(candidate) {
    const labels = {
      very_easy: 'Mat rapide',
      easy: 'Coup gagnant',
      medium: 'Combinaison courte',
      hard: 'Sacrifice gagnant',
      expert: 'Mat force'
    };
    return `${labels[candidate.level] ?? 'Probleme'} ${candidate.kind === 'mate_in_2' ? 'en deux coups' : ''}`.trim();
  }

  const puzzleGeneration = {
    timer: null,
    running: false,
    lastResult: null,
    levelIndex: 0,
    async tick() {
      const puzzlesConfig = config.puzzles ?? {};
      if (!puzzlesConfig.generationEnabled) return null;
      if (this.running) return null;

      const botStats = typeof botPool.stats === 'function' ? botPool.stats() : {
        queueLength: 0,
        active: 0,
        pending: 0
      };
      if ((botStats.queueLength ?? 0) > 0 || (botStats.pending ?? botStats.active ?? 0) > 0) {
        return null;
      }

      if (typeof presence.socketCount === 'function' && presence.socketCount() > 0) {
        return null;
      }

      const reserve = puzzlesConfig.reservePerLevel ?? 1000;
      let counts = puzzles.countBuiltinsByLevel();
      let pruned = 0;
      for (const level of PUZZLE_LEVEL_ORDER) {
        const excess = (counts[level] ?? 0) - reserve;
        if (excess > 0) {
          pruned += puzzles.deleteOldestGenerated(level, excess);
        }
      }
      if (pruned > 0) counts = puzzles.countBuiltinsByLevel();

      const deficits = PUZZLE_LEVEL_ORDER
        .map((level) => ({ level, missing: reserve - (counts[level] ?? 0) }))
        .filter((item) => item.missing > 0);
      if (deficits.length === 0) {
        this.lastResult = {
          checkedAt: new Date().toISOString(),
          inserted: 0,
          candidates: 0,
          pruned,
          done: true
        };
        return this.lastResult;
      }

      const target = deficits[this.levelIndex % deficits.length];
      this.levelIndex += 1;
      this.running = true;
      try {
        const games = typeof gamesRepoListFinished === 'function'
          ? gamesRepoListFinished(40)
          : [];
        const result = await puzzleGenerationPool.run(
          {
            level: target.level,
            limit: Math.min(puzzlesConfig.generationBatchSize ?? 10, target.missing),
            maxAttempts: puzzlesConfig.generationAttempts ?? 400,
            timeoutMs: puzzlesConfig.generationTimeoutMs ?? 8000,
            seed: Date.now() % 2147483647,
            games,
            existingFens: puzzles.list({ source: 'builtin' }).map((row) => row.fen)
          },
          { timeoutMs: (puzzlesConfig.generationTimeoutMs ?? 8000) + 3000 }
        );

        let inserted = 0;
        const now = new Date().toISOString();
        for (const candidate of result.candidates ?? []) {
          if (puzzles.existsByFen(candidate.fen)) continue;
          const currentCounts = puzzles.countBuiltinsByLevel();
          if ((currentCounts[candidate.level] ?? 0) >= reserve) continue;
          const id = `generated-${candidate.level}-${Date.now()}-${inserted}`;
          try {
            puzzles.insert({
              id,
              title: generatedTitle(candidate),
              fen: candidate.fen,
              solution: candidate.solution,
              level: candidate.level,
              theme: candidate.theme ?? 'Auto-généré',
              source: 'builtin',
              creatorUserId: null,
              groupId: null,
              visibility: 'public',
              shareToken: null,
              generated: true,
              kind: candidate.kind ?? null,
              mateIn: candidate.mateIn ?? null,
              externalId: candidate.externalId ?? null,
              rating: candidate.rating ?? null,
              signature: candidate.signature ?? `${candidate.fen}|${(candidate.solution ?? []).join(' ')}`,
              createdAt: now,
              updatedAt: now
            });
            inserted += 1;
          } catch {
            // Doublon concurrent ou FEN invalide: on ignore ce candidat.
          }
        }

        this.lastResult = {
          checkedAt: new Date().toISOString(),
          level: target.level,
          inserted,
          candidates: result.candidates?.length ?? 0,
          pruned
        };
        if (inserted > 0) {
          puzzleService.logger?.info(
            `Generation de problemes: ${inserted} probleme(s) ${target.level} ajoute(s)`
          );
        }
        return this.lastResult;
      } catch (error) {
        puzzleService.logger?.error('Generation de problemes en echec', error);
        this.lastResult = {
          checkedAt: new Date().toISOString(),
          level: target.level,
          inserted: 0,
          candidates: 0,
          pruned,
          error: error.message
        };
        return this.lastResult;
      } finally {
        this.running = false;
      }
    },
    start() {
      const puzzlesConfig = config.puzzles ?? {};
      if (!puzzlesConfig.generationEnabled || this.timer) return;
      this.timer = setInterval(() => {
        void this.tick();
      }, puzzlesConfig.generationIntervalMs ?? 45000);
      this.timer.unref?.();
      setTimeout(() => {
        void this.tick();
      }, 5000).unref?.();
    },
    stop() {
      if (this.timer) clearInterval(this.timer);
      this.timer = null;
    }
  };

  puzzleGeneration.start();
  const catalogImport = createCatalogImporter({ config, logger });

  gameService.initialize();

  return {
    users,
    games,
    friends,
    presence,
    notifications,
    botPool,
    gameService,
    matchmaking,
    inviteService,
    accountService,
    leaderboard,
    admin,
    groups,
    groupService,
    puzzles,
    puzzleService,
    puzzleGeneration,
    puzzleGenerationPool,
    catalogImport,
    bootstrapAdmin() {
      return bootstrapAdminAccount({ config, users, logger });
    },
    async shutdown() {
      catalogImport.stop();
      puzzleGeneration.stop();
      matchmaking.close();
      inviteService.close();
      await gameService.shutdown();
      await botPool.close();
      await puzzleGenerationPool.close();
    }
  };
}