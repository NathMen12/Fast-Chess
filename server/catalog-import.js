import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const scriptPath = path.join(projectRoot, 'scripts', 'import-lichess-puzzles.mjs');
const RETRY_BASE_MS = 5 * 60 * 1000;
const RETRY_MAX_MS = 60 * 60 * 1000;

function stripAnsi(value) {
  return String(value ?? '').replace(/\u001b\[[0-9;]*m/g, '');
}

export function createCatalogImporter({ config, logger }) {
  const catalog = config.puzzleCatalog ?? {};
  const status = {
    enabled: Boolean(catalog.autoImport),
    running: false,
    startedAt: null,
    finishedAt: null,
    lastExitCode: null,
    lastError: null,
    attempt: 0,
    nextRetryAt: null
  };
  let child = null;
  let retryTimer = null;
  let stopped = false;

  function scheduleRetry() {
    if (!status.enabled || stopped || retryTimer) return;
    status.attempt += 1;
    const delay = Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** (status.attempt - 1));
    status.nextRetryAt = new Date(Date.now() + delay).toISOString();
    logger.alert(
      `Nouvel essai du catalogue Lichess dans ${Math.round(delay / 60000)} min`
    );
    retryTimer = setTimeout(() => {
      retryTimer = null;
      status.nextRetryAt = null;
      start();
    }, delay);
    retryTimer.unref?.();
  }

  function pipeLines(stream, level) {
    if (!stream) return;
    let buffer = '';
    stream.setEncoding('utf8');
    stream.on('data', (chunk) => {
      buffer += chunk;
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        const text = stripAnsi(line).trim();
        if (text) logger[level](`[catalogue] ${text}`);
      }
    });
    stream.on('end', () => {
      const text = stripAnsi(buffer).trim();
      if (text) logger[level](`[catalogue] ${text}`);
    });
  }

  function start() {
    if (!status.enabled || status.running || child || stopped) return false;
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
      status.nextRetryAt = null;
    }
    status.running = true;
    status.startedAt = new Date().toISOString();
    status.finishedAt = null;
    status.lastExitCode = null;
    status.lastError = null;

    const args = [scriptPath];
    if (Number.isInteger(catalog.perLevel)) {
      args.push('--per-level', String(catalog.perLevel));
    }
    if (catalog.url) args.push('--url', catalog.url);
    if (catalog.file) args.push('--file', catalog.file);

    const env = { ...process.env };
    if (catalog.url) env.LICHESS_PUZZLE_URL = catalog.url;
    if (catalog.file) env.LICHESS_PUZZLE_FILE = catalog.file;

    try {
      child = spawn(process.execPath, args, {
        cwd: projectRoot,
        env,
        windowsHide: true
      });
    } catch (error) {
      status.running = false;
      status.finishedAt = new Date().toISOString();
      status.lastError = error?.message ?? 'Lancement impossible.';
      logger.alert('Import du catalogue Lichess impossible', error);
      scheduleRetry();
      return false;
    }

    pipeLines(child.stdout, 'info');
    pipeLines(child.stderr, 'alert');

    child.on('error', (error) => {
      status.lastError = error?.message ?? 'Erreur du processus d import.';
      logger.alert('Import du catalogue Lichess en erreur', error);
    });

    child.on('exit', (code, signal) => {
      child = null;
      status.running = false;
      status.finishedAt = new Date().toISOString();
      status.lastExitCode = code;
      if (code === 0) {
        status.attempt = 0;
        status.nextRetryAt = null;
        logger.info('Import du catalogue Lichess termine');
      } else {
        status.lastError = status.lastError ?? `Code de sortie ${code ?? signal}`;
        logger.alert(`Import du catalogue Lichess interrompu (${code ?? signal})`);
        scheduleRetry();
      }
    });

    logger.info('Verification du catalogue Lichess en arriere-plan');
    return true;
  }

  function stop() {
    stopped = true;
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
      status.nextRetryAt = null;
    }
    if (!child) return;
    try {
      child.kill();
    } catch {
      // Processus deja termine.
    }
    child = null;
    status.running = false;
  }

  return {
    start,
    stop,
    status() {
      return { ...status };
    }
  };
}
