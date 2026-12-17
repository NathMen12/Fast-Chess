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

function readBoolean(env, key, fallback) {
  const raw = readString(env, key, '');
  if (raw === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(raw.toLowerCase());
}

function readTrustProxy(env, isProduction, issues) {
  const raw = readString(env, 'TRUST_PROXY', '');
  if (raw === '') return isProduction ? 1 : false;
  const lower = raw.toLowerCase();
  if (['false', '0', 'off', 'no'].includes(lower)) return false;
  if (['true', '1', 'on', 'yes'].includes(lower)) return 1;
  if (/^\d+$/.test(raw)) {
    const hops = Number.parseInt(raw, 10);
    if (hops >= 0 && hops <= 10) return hops;
  }
  issues.push('TRUST_PROXY doit valoir un booleen ou un nombre de proxies entre 0 et 10.');
  return isProduction ? 1 : false;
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
  const puzzleGenerationEnabled = readBoolean(env, 'PUZZLE_GENERATION_ENABLED', nodeEnv !== 'test');
  const puzzleReservePerLevel = readInteger(env, 'PUZZLE_RESERVE_PER_LEVEL', 1000, { min: 0, max: 1000 }, issues);
  const puzzleGenerationIntervalMs = readInteger(env, 'PUZZLE_GENERATION_INTERVAL_MS', 45000, { min: 5000, max: 3600000 }, issues);
  const puzzleGenerationBatchSize = readInteger(env, 'PUZZLE_GENERATION_BATCH_SIZE', 10, { min: 1, max: 100 }, issues);
  const puzzleGenerationAttempts = readInteger(env, 'PUZZLE_GENERATION_ATTEMPTS', 400, { min: 10, max: 10000 }, issues);
  const puzzleGenerationTimeoutMs = readInteger(env, 'PUZZLE_GENERATION_TIMEOUT_MS', 8000, { min: 500, max: 60000 }, issues);
  const lichessAutoImport = readBoolean(env, 'LICHESS_AUTO_IMPORT', nodeEnv !== 'test');
  const lichessPerLevel = readInteger(env, 'LICHESS_PUZZLE_PER_LEVEL', 1000, { min: 0, max: 1000 }, issues);
  const lichessUrl = readString(env, 'LICHESS_PUZZLE_URL', '');
  const lichessFile = readString(env, 'LICHESS_PUZZLE_FILE', '');

  const adminHandleInput = readString(env, 'ADMIN_HANDLE', '');
  const adminPassword = readString(env, 'ADMIN_PASSWORD', '');
  const adminDisplayName = readString(env, 'ADMIN_DISPLAY_NAME', 'Administrateur');
  const adminHandle = adminHandleInput.replace(/^@/, '').toLowerCase();

  if (adminHandleInput && !adminPassword) {
    issues.push('ADMIN_PASSWORD est obligatoire lorsque ADMIN_HANDLE est defini.');
  }
  if (!adminHandleInput && adminPassword) {
    issues.push('ADMIN_HANDLE est obligatoire lorsque ADMIN_PASSWORD est defini.');
  }
  if (adminHandleInput && !adminHandle) {
    issues.push('ADMIN_HANDLE doit contenir au moins un caractere apres le @.');
  }
  if (adminHandle && !/^[a-z0-9_-]{3,20}$/.test(adminHandle)) {
    issues.push('ADMIN_HANDLE doit contenir entre 3 et 20 caracteres: lettres minuscules, chiffres, tiret ou underscore.');
  }
  if (adminPassword && (adminPassword.length < 8 || Buffer.byteLength(adminPassword, 'utf8') > 72)) {
    issues.push('ADMIN_PASSWORD doit contenir entre 8 et 72 octets.');
  }
  if (adminHandle && adminDisplayName && [...adminDisplayName].length > 30) {
    issues.push('ADMIN_DISPLAY_NAME ne doit pas depasser 30 caracteres.');
  }

  const admin =
    adminHandle && adminPassword
      ? Object.freeze({
          handle: adminHandle,
          password: adminPassword,
          displayName: adminDisplayName || adminHandle
        })
      : null;

  const jwtSecret = readString(env, 'JWT_SECRET', '');
  if (jwtSecret.length < 32) {
    issues.push('JWT_SECRET est obligatoire et doit contenir au moins 32 caracteres.');
  }

  if (queueMaxRange < queueBaseRange) {
    issues.push('QUEUE_MAX_RANGE doit être superieur ou egal a QUEUE_BASE_RANGE.');
  }

  const isProduction = nodeEnv === 'production';
  const trustProxy = readTrustProxy(env, isProduction, issues);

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
    puzzles: Object.freeze({
      generationEnabled: puzzleGenerationEnabled,
      reservePerLevel: puzzleReservePerLevel,
      generationIntervalMs: puzzleGenerationIntervalMs,
      generationBatchSize: puzzleGenerationBatchSize,
      generationAttempts: puzzleGenerationAttempts,
      generationTimeoutMs: puzzleGenerationTimeoutMs
    }),
    puzzleCatalog: Object.freeze({
      autoImport: lichessAutoImport,
      perLevel: lichessPerLevel,
      url: lichessUrl,
      file: lichessFile
    }),
    displayNameCooldownDays,
    admin,
    cookieSecure: isProduction,
    trustProxy,
    staticMaxAge: isProduction ? '1h' : 0
  });
}
