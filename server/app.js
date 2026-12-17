import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import {
  createIdentityMiddleware,
  redirectGroupOnly,
  requirePageAdmin,
  requirePageGlobalUser,
  requirePageUser
} from './auth/middleware.js';
import { createAuthRouter } from './routes/auth.js';
import { createUsersRouter } from './routes/users.js';
import { createGamesRouter } from './routes/games.js';
import { createFriendsRouter } from './routes/friends.js';
import { createInvitesRouter } from './routes/invites.js';
import { createAccountRouter } from './routes/account.js';
import { createLeaderboardRouter } from './routes/leaderboard.js';
import { createPlayersRouter } from './routes/players.js';
import { createAdminRouter } from './routes/admin.js';
import { createMetaRouter } from './routes/meta.js';
import { createGroupsRouter } from './routes/groups.js';
import { createPuzzlesRouter } from './routes/puzzles.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(here, '..');
const publicDir = path.join(projectRoot, 'client', 'public');
const assetsDir = path.join(projectRoot, 'assets');

function page(name) {
  return path.join(publicDir, name);
}

export function createApp({
  config,
  logger,
  users,
  gameService,
  friends,
  presence,
  notifications,
  inviteService,
  accountService,
  leaderboard,
  admin,
  groups,
  groupService,
  puzzleService,
  puzzleGeneration,
  puzzleGenerationPool,
  catalogImport,
  botPool
}) {
  if (!config) throw new Error('createApp: configuration manquante.');
  if (!logger) throw new Error('createApp: logger manquant.');
  if (!users) throw new Error('createApp: depot utilisateurs manquant.');
  if (!gameService) throw new Error('createApp: service de jeu manquant.');
  if (!friends) throw new Error('createApp: depot amis manquant.');
  if (!presence) throw new Error('createApp: service de presence manquant.');
  if (!notifications) throw new Error('createApp: service de notifications manquant.');
  if (!inviteService) throw new Error("createApp: service d'invitations manquant.");
  if (!accountService) throw new Error('createApp: service de compte manquant.');
  if (!leaderboard) throw new Error('createApp: depot de classement manquant.');
  if (!admin) throw new Error('createApp: depot administrateur manquant.');
  if (!groups) throw new Error('createApp: depot groupes manquant.');
  if (!groupService) throw new Error('createApp: service groupes manquant.');
  if (!puzzleService) throw new Error('createApp: service de problemes manquant.');

  const app = express();

  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);

  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: true,
        directives: {
          'default-src': ["'self'"],
          'base-uri': ["'self'"],
          'font-src': ["'self'"],
          'form-action': ["'self'"],
          'frame-ancestors': ["'none'"],
          'img-src': ["'self'", 'data:'],
          'object-src': ["'none'"],
          'script-src': ["'self'"],
          'script-src-attr': ["'none'"],
          'style-src': ["'self'", "'unsafe-inline'"],
          'connect-src': ["'self'", 'ws:', 'wss:'],
          'worker-src': ["'self'", 'blob:'],
          'upgrade-insecure-requests': config.isProduction ? [] : null
        }
      },
      crossOriginEmbedderPolicy: false,
      hsts: config.isProduction ? undefined : false,
      referrerPolicy: { policy: 'no-referrer' }
    })
  );

  app.use(express.json({ limit: '32kb', strict: true }));
  app.use(cookieParser());
  app.use(createIdentityMiddleware({ config, users }));

  app.use(
    '/assets',
    express.static(assetsDir, {
      fallthrough: true,
      etag: true,
      index: false,
      maxAge: 0
    })
  );

  app.get('/static/js/version.js', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(path.join(publicDir, 'js', 'version.js'));
  });

  app.use(
    '/static/css',
    express.static(path.join(publicDir, 'css'), {
      fallthrough: true,
      etag: true,
      index: false,
      maxAge: 0,
      setHeaders(res) {
        res.setHeader('Cache-Control', 'no-cache');
      }
    })
  );

  app.use(
    '/static/js',
    express.static(path.join(publicDir, 'js'), {
      fallthrough: true,
      etag: true,
      index: false,
      maxAge: 0,
      setHeaders(res) {
        res.setHeader('Cache-Control', 'no-cache');
      }
    })
  );

  app.use(
    '/static',
    express.static(publicDir, {
      fallthrough: true,
      etag: true,
      index: false,
      maxAge: config.staticMaxAge
    })
  );

  app.get('/vendor/chess.js', (req, res) => {
    res.sendFile(path.join(projectRoot, 'node_modules', 'chess.js', 'dist', 'esm', 'chess.js'), {
      maxAge: config.isProduction ? '7d' : 0
    });
  });

  if (config.isDevelopment) {
    const devDir = path.join(projectRoot, 'client', 'dev');
    app.use(
      '/dev',
      express.static(devDir, {
        fallthrough: true,
        etag: true,
        index: false,
        maxAge: 0
      })
    );
    app.get('/dev/board', (req, res) => {
      res.sendFile(path.join(devDir, 'dev-board.html'));
    });
  }

  app.get('/health', (req, res) => {
    res.json({
      status: 'ok',
      app: config.appName,
      uptime: Math.round(process.uptime()),
      onlineUsers: typeof presence.onlineCount === 'function' ? presence.onlineCount() : 0,
      onlineSockets: typeof presence.socketCount === 'function' ? presence.socketCount() : 0,
      bots: typeof botPool?.stats === 'function' ? botPool.stats() : null,
      puzzleGeneration: puzzleGeneration
        ? {
            enabled: Boolean(config.puzzles?.generationEnabled),
            running: Boolean(puzzleGeneration.running),
            lastResult: puzzleGeneration.lastResult ?? null,
            stats: typeof puzzleGenerationPool?.stats === 'function' ? puzzleGenerationPool.stats() : null
          }
        : null,
      catalogImport:
        typeof catalogImport?.status === 'function' ? catalogImport.status() : null
    });
  });

  app.get('/favicon.svg', (req, res) => {
    res.sendFile(page('favicon.svg'));
  });

  app.use('/api/auth', createAuthRouter({ config, users, logger }));
  app.use('/api/users', createUsersRouter({ users }));
  app.use('/api', createGamesRouter({ config, gameService, logger }));
  app.use(
    '/api/friends',
    createFriendsRouter({ users, friends, presence, notifications, logger })
  );
  app.use('/api/invites', createInvitesRouter({ inviteService, logger }));
  app.use('/api/account', createAccountRouter({ config, users, logger, accountService }));
  app.use('/api/puzzles', createPuzzlesRouter({ config, puzzleService, logger }));
  app.use('/api/leaderboard', createLeaderboardRouter({ leaderboard }));
  app.use('/api/players', createPlayersRouter({ users, leaderboard }));
  app.use('/api/meta', createMetaRouter());
  app.use(
    '/api/groups',
    createGroupsRouter({
      config,
      users,
      groups,
      presence,
      groupService,
      gameService,
      puzzleService,
      logger
    })
  );
  app.use(
    '/api/admin',
    createAdminRouter({ admin, presence, accountService, logger })
  );

  app.get('/login', (req, res) => {
    if (req.user) {
      res.redirect(req.user.isGroupOnly ? '/groups' : '/');
      return;
    }
    res.sendFile(page('login.html'));
  });

  app.get('/register', (req, res) => {
    if (req.user) {
      res.redirect(req.user.isGroupOnly ? '/groups' : '/');
      return;
    }
    res.sendFile(page('register.html'));
  });

  app.get('/profile', requirePageGlobalUser, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(page('profile.html'));
  });

  app.get('/training', requirePageGlobalUser, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(page('training.html'));
  });

  app.get('/training/bots', requirePageGlobalUser, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(page('training-bots.html'));
  });

  app.get('/training/human', requirePageGlobalUser, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(page('training-human.html'));
  });

  app.get('/ranked', requirePageGlobalUser, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(page('ranked.html'));
  });

  app.get('/friends', requirePageGlobalUser, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(page('friends.html'));
  });

  app.get('/settings', requirePageGlobalUser, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(page('settings.html'));
  });

  app.get('/changelog', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(page('changelog.html'));
  });

  app.get('/groups', requirePageUser, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(page('groups.html'));
  });

  app.get('/groups/create', requirePageGlobalUser, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(page('group-create.html'));
  });

  app.get('/groups/join', requirePageGlobalUser, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(page('group-join.html'));
  });

  app.get('/groups/:id', requirePageUser, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(page('group.html'));
  });

  app.get('/groups/:id/games/create', requirePageUser, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(page('group-game-create.html'));
  });

  app.get('/groups/:id/:section', requirePageUser, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(page('group.html'));
  });

  app.get('/groups/:id/:section/:sub', requirePageUser, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(page('group.html'));
  });

  app.get('/admin', requirePageAdmin, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.sendFile(page('admin.html'));
  });

  app.get('/problems', (req, res) => {
    if (req.user?.isGroupOnly && !groups.hasPublicPuzzleAccess?.(req.user.id)) {
      const memberships = groups.listForUser(req.user.id);
      const first = memberships[0];
      res.redirect(302, first ? `/groups/${first.id}/puzzles` : '/groups');
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(page('problems.html'));
  });

  app.get('/problems/create', requirePageGlobalUser, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(page('problem-create.html'));
  });

  app.get('/problems/play', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(page('problem.html'));
  });

  app.get('/problems/:id', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(page('problem.html'));
  });

  app.get('/p/:token', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(page('problem.html'));
  });

  app.get('/leaderboard', redirectGroupOnly, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(page('leaderboard.html'));
  });

  app.get('/classement', (req, res) => {
    res.redirect(302, '/leaderboard');
  });

  app.get('/players/:handle', redirectGroupOnly, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(page('player.html'));
  });

  app.get('/custom', redirectGroupOnly, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(page('custom.html'));
  });

  app.get('/room/:code', redirectGroupOnly, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(page('room.html'));
  });

  app.get('/game/:id', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(page('game.html'));
  });

  app.get('/replay/:id', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.sendFile(page('replay.html'));
  });

  app.get('/', (req, res) => {
    if (req.user?.isGroupOnly) {
      res.redirect(302, '/groups');
      return;
    }
    res.sendFile(page('index.html'));
  });

  app.use('/api', (req, res) => {
    res.status(404).json({ error: 'Ressource introuvable.' });
  });

  app.use((req, res) => {
    res.status(404).sendFile(page('404.html'));
  });

  app.use((error, req, res, next) => {
    if (res.headersSent) {
      next(error);
      return;
    }

    const isApi = req.path.startsWith('/api');
    const status = Number.isInteger(error.status) && error.status >= 400 ? error.status : 500;

    if (status >= 500) {
      logger.error(`Erreur serveur sur ${req.method} ${req.originalUrl}`, error);
    }

    if (isApi) {
      const payload = {
        error: status >= 500 ? 'Erreur interne du serveur.' : error.message
      };
      if (status < 500 && error.code) payload.code = error.code;
      if (status < 500 && error.details) payload.details = error.details;
      res.status(status).json(payload);
      return;
    }

    res.status(status).sendFile(page('500.html'));
  });

  return app;
}

export const paths = Object.freeze({
  projectRoot,
  publicDir,
  assetsDir
});
