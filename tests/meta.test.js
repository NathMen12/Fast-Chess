import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer } from './helpers/server.js';

test('expose la version et le changelog', async (t) => {
  const server = await startTestServer();
  t.after(() => server.close());

  const response = await fetch(`${server.baseUrl}/api/meta`);
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.version, '1.2.10');
  assert.ok(Array.isArray(data.changelog));
  assert.ok(data.changelog.some((entry) => entry.version === '1.2.10'));

  const page = await fetch(`${server.baseUrl}/changelog`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type'), /text\/html/);
  const html = await page.text();
  assert.match(html, /Changelog/);

  const stylesheet = await fetch(`${server.baseUrl}/static/css/base.css`);
  assert.equal(stylesheet.status, 200);
  assert.equal(stylesheet.headers.get('cache-control'), 'no-cache');

  const script = await fetch(`${server.baseUrl}/static/js/problems.js`);
  assert.equal(script.status, 200);
  assert.equal(script.headers.get('cache-control'), 'no-cache');
});