import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createApp } from '../server/app.js';
import { loadConfig } from '../server/config.js';
import { baseEnv, silentLogger } from './helpers/env.js';

async function withServer(run) {
  const config = loadConfig(baseEnv());
  const app = createApp({ config, logger: silentLogger() });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();

  try {
    await run(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('GET /health confirme que le serveur repond', async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/health`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'application/json; charset=utf-8');

    const payload = await response.json();
    assert.equal(payload.status, 'ok');
    assert.equal(payload.app, 'Fast Chess');
  });
});

test('GET / rend la page d accueil', async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /text\/html/);

    const html = await response.text();
    assert.match(html, /<title>Fast Chess/);
    assert.match(html, /Personnalisee/);
  });
});

test('GET /assets/w_Pawn.png sert une piece PNG', async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/assets/w_Pawn.png`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'image/png');

    const buffer = await response.arrayBuffer();
    assert.ok(buffer.byteLength > 100);
  });
});

test('le client chess.js est servi pour le navigateur', async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/vendor/chess.js`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /javascript/);

    const source = await response.text();
    assert.match(source, /class Chess/);
  });
});

test('les fichiers statiques CSS sont servis', async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/static/css/base.css`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /text\/css/);
  });
});

test('les en-tetes de securite sont presents', async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/`);
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.match(response.headers.get('content-security-policy'), /default-src 'self'/);
    assert.equal(response.headers.get('x-powered-by'), null);
  });
});

test('une API inconnue renvoie un JSON 404', async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/inconnue`);
    assert.equal(response.status, 404);
    assert.equal(response.headers.get('content-type'), 'application/json; charset=utf-8');
  });
});

test('une page inconnue renvoie la page 404', async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/page-inexistante`);
    assert.equal(response.status, 404);
    assert.match(response.headers.get('content-type'), /text\/html/);
  });
});
