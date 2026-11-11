import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectPlatformFromUserAgent,
  resolvePlatform
} from '../server/utils/platform.js';
import { startTestServer } from './helpers/server.js';
import { createCookieJar, request } from './helpers/http.js';
import { connectSocket, emitAck, waitFor } from './helpers/socket.js';

const IPHONE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1';
const WINDOWS_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36';

test('detecte la plateforme depuis l User-Agent', () => {
  assert.equal(detectPlatformFromUserAgent(IPHONE_UA), 'mobile');
  assert.equal(detectPlatformFromUserAgent(WINDOWS_UA), 'desktop');
  assert.equal(detectPlatformFromUserAgent(''), 'unknown');
});

test('en mode strict, l User-Agent serveur prime sur le client', () => {
  assert.equal(
    resolvePlatform({ serverPlatform: 'desktop', hint: 'mobile', strict: true }),
    'desktop'
  );
  assert.equal(
    resolvePlatform({ serverPlatform: 'mobile', hint: 'desktop', strict: true }),
    'mobile'
  );
  assert.equal(
    resolvePlatform({ serverPlatform: 'unknown', hint: 'mobile', strict: true }),
    'mobile'
  );
  assert.equal(
    resolvePlatform({ serverPlatform: 'desktop', hint: 'mobile', strict: false }),
    'mobile'
  );
});

test('transmet et met a jour la plateforme dans une partie', async (t) => {
  const server = await startTestServer();
  t.after(() => server.close());

  const jar = createCookieJar();
  const registration = await request(server.baseUrl, '/api/auth/register', {
    method: 'POST',
    body: {
      displayName: 'Mobile',
      handle: 'mobile',
      password: 'motdepasse123'
    },
    jar
  });
  assert.equal(registration.status, 201);
  const user = registration.data.user;

  const gameResponse = await request(server.baseUrl, '/api/games/bot', {
    method: 'POST',
    body: { botId: 'apprenti', color: 'w' },
    jar
  });
  assert.equal(gameResponse.status, 201);
  const gameId = gameResponse.data.game.id;

  const socket = await connectSocket(server.baseUrl, jar, {
    extraHeaders: { 'User-Agent': IPHONE_UA }
  });
  t.after(() => socket.close());

  const joined = await emitAck(socket, 'game:join', { gameId });
  assert.equal(joined.ok, true);
  assert.equal(joined.game.players.w.platform, 'mobile');
  assert.equal(joined.game.players.b.platform, 'desktop');

  socket.emit('game:platform', { gameId, platform: 'desktop' });
  await waitFor(
    () => server.gameService.sessions.get(gameId).players.w.platform === 'desktop'
  );

  socket.close();
  const second = await connectSocket(server.baseUrl, jar, {
    extraHeaders: { 'User-Agent': WINDOWS_UA }
  });
  t.after(() => second.close());
  const rejoined = await emitAck(second, 'game:join', { gameId });
  assert.equal(rejoined.ok, true);
  assert.equal(rejoined.game.players.w.platform, 'desktop');
  assert.equal(server.users.findById(user.id).handle, 'mobile');
});