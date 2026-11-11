import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { loadConfig } from '../server/config.js';
import { signGuestToken, signUserToken, verifyGuestToken, verifyUserToken } from '../server/auth/tokens.js';
import { parseCookieHeader } from '../server/auth/cookies.js';
import { baseEnv } from './helpers/env.js';

test('signe et verifie un jeton utilisateur', () => {
  const config = loadConfig(baseEnv());
  const token = signUserToken({ id: 42 }, config);

  assert.deepEqual(verifyUserToken(token, config), { userId: 42, sessionVersion: 0 });
  assert.equal(verifyGuestToken(token, config), null);

  const versioned = signUserToken({ id: 42, sessionVersion: 3 }, config);
  assert.deepEqual(verifyUserToken(versioned, config), { userId: 42, sessionVersion: 3 });
});

test('signe et verifie un jeton invite', () => {
  const config = loadConfig(baseEnv());
  const guestId = randomUUID();
  const token = signGuestToken(guestId, config);

  assert.deepEqual(verifyGuestToken(token, config), { guestId });
  assert.equal(verifyUserToken(token, config), null);
});

test('refuse un jeton altere ou signe avec un autre secret', () => {
  const config = loadConfig(baseEnv());
  const other = loadConfig(baseEnv({ JWT_SECRET: 'b'.repeat(48) }));
  const token = signUserToken({ id: 7 }, config);

  assert.equal(verifyUserToken(`${token}x`, config), null);
  assert.equal(verifyUserToken(token, other), null);
  assert.equal(verifyUserToken('', config), null);
});

test('parse les cookies sans planter sur une valeur mal encodee', () => {
  const cookies = parseCookieHeader('fc_session=abc.def; fc_guest=%E0%A4%A; vide=');

  assert.equal(cookies.fc_session, 'abc.def');
  assert.equal(cookies.fc_guest, undefined);
  assert.equal(cookies.vide, '');
});