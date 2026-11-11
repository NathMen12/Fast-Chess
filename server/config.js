const APP_NAME = 'Fast Chess';

export class ConfigError extends Error {
  constructor(issues) {
    super(`Configuration invalide:\n- ${issues.join('\n- ')}`);
    this.name = 'ConfigError';
    this.issues = issues;
  }
}

function readString(env, key, fallback) {
  const value = env[key];
  if (value === undefined || value === null) return fallback;
  return String(value).trim();
}

function readInteger(env, key, fallback, constraints, issues) {
  const raw = readString(env, key, '');
  if (raw === '') return fallback;

  if (!/^-?\d+$/.test(raw)) {
    issues.push(`${key} doit être un entier (valeur reçue: ${raw}).`);
    return fallback;
  }

  const value = Number.parseInt(raw, 10);
  if (constraints.min !== undefined && value < constraints.min) {
    issues.push(`${key} doit être superieur ou egal a ${constraints.min}.`);
  }
  if (constraints.max !== undefined && value > constraints.max) {
    issues.push(`${key} doit être inferieur ou egal a ${constraints.max}.`);
  }
  return value;
}

function readEnum(env, key, allowed, fallback, issues) {
  const value = readString(env, key, fallback);
  if (!allowed.includes(value)) {
    issues.push(`${key} doit valoir l'une des valeurs: ${allowed.join(', ')}.`);
    return fallback;
  }
  return value;
}

export function loadConfig(env = process.env) {
  const issues = [];
  const nodeEnv = readEnum(env, 'NODE_ENV', ['development', 'test', 'production'], 'development', issues);

  const port = readInteger(env, 'PORT', 3000, { min: 1, max: 65535 }, issues);
  const sessionDays = readInteger(env, 'SESSION_DAYS', 30, { min: 1, max: 365 }, issues);
  const bcryptRounds = readInteger(env, 'BCRYPT_ROUNDS', 12, { min: 4, max: 15 }, issues);
  const eloInitial = readInteger(env, 'ELO_INITIAL', 1200, { min: 100, max: 3000 }, issues);
  const eloK = readInteger(env, 'ELO_K', 32, { min: 8, max: 64 }, issues);
  const rankedMinutes = readInteger(env, 'RANKED_MINUTES', 10, { min: 1, max: 180 }, issues);
  const rankedIncrementSeconds = readInteger(env, 'RANKED_INCREMENT_SECONDS', 0, { min: 0, max: 60 }, issues);
  const disconnectGraceSeconds = readInteger(env, 'DISCONNECT_GRACE_SECONDS', 30, { min: 1, max: 600 }, issues);
  const queueBaseRange = readInteger(env, 'QUEUE_BASE_RANGE', 100, { min: 0, max: 1000 }, issues);
  const queueRangeStep = readInteger(env, 'QUEUE_RANGE_STEP', 50, { min: 1, max: 1000 }, issues);
  const queueRangeIntervalSeconds = readInteger(env, 'QUEUE_RANGE_INTERVAL_SECONDS', 5, { min: 1, max: 60 }, issues);
  const queueMaxRange = readInteger(env, 'QUEUE_MAX_RANGE', 600, { min: 100, max: 3000 }, issues);
  const botWorkers = readInteger(env, 'BOT_WORKERS', 2, { min: 1, max: 4 }, issues);
  const botMoveDelayMs = readInteger(env, 'BOT_MOVE_DELAY_MS', 450, { min: 0, max: 5000 }, issues);
  const botMaxThinkMs = readInteger(env, 'BOT_MAX_THINK_MS', 900, { min: 100, max: 10000 }, issues);
  const displayNameCooldownDays = readInteger(env, 'DISPLAY_NAME_COOLDOWN_DAYS', 30, { min: 1, max: 365 }, issues);

  const jwtSecret = readString(env, 'JWT_SECRET', '');
  if (jwtSecret.length < 32) {
    issues.push('JWT_SECRET est obligatoire et doit contenir au moins 32 caracteres.');
  }

  if (queueMaxRange < queueBaseRange) {
    issues.push('QUEUE_MAX_RANGE doit être superieur ou egal a QUEUE_BASE_RANGE.');
  }

  const isProduction = nodeEnv === 'production';

  if (issues.length > 0) {
    throw new ConfigError(issues);
  }

  return Object.freeze({
    appName: APP_NAME,
    nodeEnv,
    isProduction,
    isDevelopment: nodeEnv === 'development',
    isTest: nodeEnv === 'test',
    host: readString(env, 'HOST', '127.0.0.1'),
    port,
    jwtSecret,
    dbPath: readString(env, 'DB_PATH', './data/fastchess.db'),
    sessionDays,
    bcryptRounds,
    eloInitial,
    eloK,
    rankedInitialMs: rankedMinutes * 60 * 1000,
    rankedIncrementMs: rankedIncrementSeconds * 1000,
    disconnectGraceMs: disconnectGraceSeconds * 1000,
    queue: Object.freeze({
      baseRange: queueBaseRange,
      rangeStep: queueRangeStep,
      rangeIntervalMs: queueRangeIntervalSeconds * 1000,
      maxRange: queueMaxRange
    }),
    bots: Object.freeze({
      workers: botWorkers,
      moveDelayMs: botMoveDelayMs,
      maxThinkMs: botMaxThinkMs
    }),
    displayNameCooldownDays,
    cookieSecure: isProduction,
    trustProxy: isProduction ? 1 : false,
    staticMaxAge: isProduction ? '1h' : 0
  });
}
