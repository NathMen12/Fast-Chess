import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Router } from 'express';

const here = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(here, '..', '..');

function readJson(relativePath) {
  return JSON.parse(fs.readFileSync(path.join(projectRoot, relativePath), 'utf8'));
}

export function createMetaRouter() {
  const router = Router();

  router.get('/', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      version: readJson('package.json').version,
      changelog: readJson('server/data/changelog.json')
    });
  });

  return router;
}