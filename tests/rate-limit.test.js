import test from 'node:test';
import assert from 'node:assert/strict';
import { createRateLimiter } from '../server/utils/rate-limit.js';

function buildResponse() {
  return {
    statusCode: 200,
    body: null,
    headers: {},
    setHeader(name, value) {
      this.headers[name] = value;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    }
  };
}

test('bloque apres le quota puis libere apres la fenetre', () => {
  let currentTime = 1_000;
  const logger = { alert() {} };
  const limiter = createRateLimiter({
    windowMs: 1000,
    max: 2,
    now: () => currentTime,
    logger
  });

  const request = { ip: '127.0.0.1' };
  let passed = 0;
  const next = () => {
    passed += 1;
  };

  limiter(request, buildResponse(), next);
  limiter(request, buildResponse(), next);
  assert.equal(passed, 2);

  const blocked = buildResponse();
  limiter(request, blocked, next);
  assert.equal(passed, 2);
  assert.equal(blocked.statusCode, 429);
  assert.equal(blocked.body.code, 'rate_limited');
  assert.equal(blocked.headers['Retry-After'], '1');

  currentTime += 1001;
  limiter(request, buildResponse(), next);
  assert.equal(passed, 3);
});

test('isole les compteurs par identite', () => {
  const limiter = createRateLimiter({ windowMs: 1000, max: 1 });
  let passed = 0;
  const next = () => {
    passed += 1;
  };

  limiter({ ip: 'a' }, buildResponse(), next);
  limiter({ ip: 'b' }, buildResponse(), next);
  assert.equal(passed, 2);
  limiter({ ip: 'a' }, buildResponse(), next);
  assert.equal(passed, 2);
});