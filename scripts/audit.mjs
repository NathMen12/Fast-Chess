import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const IGNORED_DIRECTORIES = new Set(['node_modules', '.git', 'data', 'coverage', '.vscode', '.idea']);
const IGNORED_FILES = new Set(['package-lock.json']);

const TEXT_EXTENSIONS = new Set([
  '.js',
  '.mjs',
  '.cjs',
  '.json',
  '.html',
  '.css',
  '.md',
  '.sql',
  '.txt',
  '.yml',
  '.yaml',
  '.example'
]);

const EMOJI_PATTERN = /\p{Extended_Pictographic}|\p{Emoji_Presentation}|\p{Regional_Indicator}|\uFE0F|\u200D/u;
const DIRECT_CONSOLE_PATTERN = /\bconsole\s*\.\s*(?:log|info|warn|error|debug|trace|dir|table|group|groupEnd|time|timeEnd|assert|count)\s*\(/;

const EXPECTED_ASSETS = [
  'b_Bishop.png',
  'b_King.png',
  'b_Knight.png',
  'b_Pawn.png',
  'b_Queen.png',
  'b_Rook.png',
  'w_Bishop.png',
  'w_King.png',
  'w_Knight.png',
  'w_Pawn.png',
  'w_Queen.png',
  'w_Rook.png'
];

function isIgnoredFile(name) {
  if (IGNORED_FILES.has(name)) return true;
  if (name.startsWith('.env') && name !== '.env.example') return true;
  return false;
}

function isTextFile(name) {
  if (isIgnoredFile(name)) return false;
  const extension = path.extname(name).toLowerCase();
  return TEXT_EXTENSIONS.has(extension);
}

async function collectFiles(directory, accumulator) {
  const entries = await readdir(directory, { withFileTypes: true });

  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (IGNORED_DIRECTORIES.has(entry.name)) continue;
      await collectFiles(path.join(directory, entry.name), accumulator);
      continue;
    }

    if (entry.isFile() && isTextFile(entry.name)) {
      accumulator.push(path.join(directory, entry.name));
    }
  }

  return accumulator;
}

function scanContent(relative, content, problems) {
  const lines = content.split(/\r?\n/);

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const lineNumber = index + 1;

    if (EMOJI_PATTERN.test(line)) {
      problems.push(`${relative}:${lineNumber} emoji detecte`);
    }

    if (DIRECT_CONSOLE_PATTERN.test(line)) {
      problems.push(`${relative}:${lineNumber} ecriture console directe detectee`);
    }
  }

  if (relative.endsWith('.css')) {
    scanCss(relative, lines, problems);
  }
}

function scanCss(relative, lines, problems) {
  let depth = 0;
  let inComment = false;

  for (let index = 0; index < lines.length; index += 1) {
    let line = lines[index];
    const lineNumber = index + 1;

    while (line.includes('/*') || inComment) {
      if (inComment) {
        const end = line.indexOf('*/');
        if (end === -1) {
          line = '';
          break;
        }
        line = line.slice(end + 2);
        inComment = false;
        continue;
      }

      const start = line.indexOf('/*');
      const end = line.indexOf('*/', start + 2);
      if (end === -1) {
        line = line.slice(0, start);
        inComment = true;
        break;
      }
      line = line.slice(0, start) + line.slice(end + 2);
    }

    const trimmed = line.trim();
    if (depth === 0 && /^[a-z-]+\s*:[^;{}]+;$/i.test(trimmed)) {
      problems.push(`${relative}:${lineNumber} declaration CSS hors bloc`);
    }

    const opens = (line.match(/\{/g) ?? []).length;
    const closes = (line.match(/\}/g) ?? []).length;
    depth += opens - closes;

    if (depth < 0) {
      problems.push(`${relative}:${lineNumber} accolades CSS desequilibrees`);
      depth = 0;
    }
  }

  if (depth !== 0) {
    problems.push(`${relative} accolades CSS non fermees`);
  }
}

async function auditAssets(problems) {
  const assetsDirectory = path.join(projectRoot, 'assets');
  const present = new Set(await readdir(assetsDirectory));

  for (const asset of EXPECTED_ASSETS) {
    if (!present.has(asset)) {
      problems.push(`assets/${asset} manquant`);
    }
  }
}

async function main() {
  const problems = [];
  const files = await collectFiles(projectRoot, []);

  for (const file of files) {
    const relative = path.relative(projectRoot, file).split(path.sep).join('/');
    const content = await readFile(file, 'utf8');
    scanContent(relative, content, problems);
  }

  await auditAssets(problems);

  if (problems.length > 0) {
    process.stderr.write('Audit en echec:\n');
    for (const problem of problems) {
      process.stderr.write(`- ${problem}\n`);
    }
    process.exitCode = 1;
    return;
  }

  process.stdout.write(`Audit reussi: ${files.length} fichiers verifies, aucun emoji ni ecriture console directe.\n`);
}

await main();
