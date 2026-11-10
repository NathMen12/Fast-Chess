import { inspect } from 'node:util';

const RESET = '\x1b[0m';

const LEVELS = Object.freeze({
  info: { label: 'INFO', color: '\x1b[36m', stream: 'stdout' },
  alert: { label: 'ALERT', color: '\x1b[33m', stream: 'stdout' },
  error: { label: 'ERROR', color: '\x1b[31m', stream: 'stderr' },
  fatal: { label: 'FATAL-ERROR', color: '\x1b[1;97;41m', stream: 'stderr' }
});

function formatMeta(meta) {
  if (meta === undefined || meta === null) return '';
  if (meta instanceof Error) {
    const cause = meta.cause instanceof Error ? `\nCause: ${meta.cause.stack || meta.cause.message}` : '';
    return `\n${meta.stack || `${meta.name}: ${meta.message}`}${cause}`;
  }
  if (typeof meta === 'string') return meta ? ` ${meta}` : '';
  try {
    return `\n${inspect(meta, { depth: 4, breakLength: 120, colors: false })}`;
  } catch {
    return '\n[meta non serialisable]';
  }
}

function normalizeMessage(message) {
  if (message instanceof Error) return message.message;
  if (typeof message === 'string') return message;
  if (message === undefined || message === null) return '';
  try {
    return String(message);
  } catch {
    return '[message non serialisable]';
  }
}

export function createLogger(options = {}) {
  const stdout = options.stdout ?? process.stdout;
  const stderr = options.stderr ?? process.stderr;
  const now = options.now ?? (() => new Date());
  const exit = options.exit ?? ((code) => process.exit(code));
  const exitOnFatal = options.exitOnFatal ?? true;
  const color =
    options.color ??
    (Boolean(stdout.isTTY) && !('NO_COLOR' in process.env) && process.env.NO_COLOR !== 'true');

  function write(level, message, meta) {
    const definition = LEVELS[level];
    const target = definition.stream === 'stderr' ? stderr : stdout;
    const label = color ? `${definition.color}[${definition.label}]${RESET}` : `[${definition.label}]`;
    const text = normalizeMessage(message);
    const line = `${label} ${now().toISOString()} ${text}${formatMeta(meta)}`;

    try {
      target.write(`${line}\n`);
    } catch {
      // La sortie peut-être fermee pendant l'arrêt du processus.
    }

    if (level === 'fatal' && exitOnFatal) {
      exit(1);
    }
  }

  return Object.freeze({
    info(message, meta) {
      write('info', message, meta);
    },
    alert(message, meta) {
      write('alert', message, meta);
    },
    error(message, meta) {
      write('error', message, meta);
    },
    fatal(message, meta) {
      write('fatal', message, meta);
    }
  });
}

export const logger = createLogger();
