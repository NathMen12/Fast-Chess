import test from 'node:test';
import assert from 'node:assert/strict';
import { createLogger } from '../server/utils/logger.js';

class MemoryStream {
  constructor() {
    this.output = '';
  }

  write(chunk) {
    this.output += chunk;
    return true;
  }
}

function fixedNow() {
  return new Date('2026-11-10T09:15:30.123Z');
}

function buildLogger(overrides = {}) {
  const stdout = new MemoryStream();
  const stderr = new MemoryStream();
  const logger = createLogger({
    stdout,
    stderr,
    color: false,
    now: fixedNow,
    exitOnFatal: false,
    ...overrides
  });
  return { logger, stdout, stderr };
}

test('INFO respecte le format demande', () => {
  const { logger, stdout, stderr } = buildLogger();

  logger.info('Serveur demarre');

  assert.equal(stdout.output, '[INFO] 2026-11-10T09:15:30.123Z Serveur demarre\n');
  assert.equal(stderr.output, '');
});

test('ALERT est ecrit en jaune', () => {
  const { logger, stdout } = buildLogger({ color: true });

  logger.alert('Coup refuse');

  assert.match(stdout.output, /\x1b\[33m\[ALERT\]\x1b\[0m 2026-11-10T09:15:30\.123Z Coup refuse\n/);
});

test('ERROR est ecrit sur stderr en rouge', () => {
  const { logger, stdout, stderr } = buildLogger({ color: true });

  logger.error('Echec de requete');

  assert.equal(stdout.output, '');
  assert.match(stderr.output, /\x1b\[31m\[ERROR\]\x1b\[0m/);
});

test('FATAL-ERROR declenche la sortie du processus', () => {
  const { logger, stderr } = buildLogger({ color: true, exitOnFatal: true, exit: (code) => { stderr.exitCode = code; } });

  logger.fatal('Erreur critique');

  assert.equal(stderr.exitCode, 1);
  assert.match(stderr.output, /\[FATAL-ERROR\]/);
});

test('une erreur transmet sa pile', () => {
  const { logger, stderr } = buildLogger();

  logger.error('Panne', new Error('connexion perdue'));

  assert.match(stderr.output, /Panne/);
  assert.match(stderr.output, /Error: connexion perdue/);
});

test('un contexte structure est ajoute a la ligne', () => {
  const { logger, stdout } = buildLogger();

  logger.info('Statut', { utilisateurs: 3 });

  assert.match(stdout.output, /Statut/);
  assert.match(stdout.output, /utilisateurs: 3/);
});
