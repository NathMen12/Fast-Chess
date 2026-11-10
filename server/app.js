import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import helmet from 'helmet';

const here = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(here, '..');
const publicDir = path.join(projectRoot, 'client', 'public');
const assetsDir = path.join(projectRoot, 'assets');

function page(name) {
  return path.join(publicDir, name);
}

export function createApp({ config, logger }) {
  if (!config) throw new Error('createApp: configuration manquante.');
  if (!logger) throw new Error('createApp: logger manquant.');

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

  app.use(
    '/assets',
    express.static(assetsDir, {
      fallthrough: true,
      etag: true,
      index: false,
      maxAge: config.isProduction ? '7d' : 0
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
      uptime: Math.round(process.uptime())
    });
  });

  app.get('/favicon.svg', (req, res) => {
    res.sendFile(page('favicon.svg'));
  });

  app.get('/', (req, res) => {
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
      res.status(status).json({
        error: status >= 500 ? 'Erreur interne du serveur.' : error.message
      });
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
