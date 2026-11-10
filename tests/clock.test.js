import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createClock,
  startClock,
  stopClock,
  remainingFor,
  snapshotClock,
  consumeMove,
  isExpired
} from '../server/game/clock.js';

test('une pendule demarre avec le temps initial et se decremente', () => {
  const clock = createClock(60000, 5000);
  assert.equal(clock.whiteMs, 60000);
  assert.equal(clock.blackMs, 60000);
  assert.equal(clock.active, false);

  startClock(clock, 1000);
  assert.equal(clock.active, true);
  assert.equal(remainingFor(clock, 'w', 11000), 50000);
  assert.equal(remainingFor(clock, 'b', 11000), 60000);

  const snapshot = snapshotClock(clock, 61000);
  assert.equal(snapshot.whiteMs, 0);
  assert.equal(snapshot.blackMs, 60000);
});

test('un coup consomme le temps du joueur et applique l increment', () => {
  const clock = createClock(60000, 5000);
  startClock(clock, 0);

  const result = consumeMove(clock, 'w', 4000);
  assert.equal(result.timedOut, false);
  assert.equal(clock.whiteMs, 61000);
  assert.equal(clock.blackMs, 60000);
  assert.equal(clock.turnStartedAt, 4000);

  consumeMove(clock, 'b', 7000);
  assert.equal(clock.whiteMs, 61000);
  assert.equal(clock.blackMs, 62000);
});

test('detecte un temps ecoule', () => {
  const clock = createClock(5000);
  startClock(clock, 0);

  assert.equal(isExpired(clock, 'w', 4999), false);
  assert.equal(isExpired(clock, 'w', 5000), true);
  const result = consumeMove(clock, 'w', 6000);
  assert.equal(result.timedOut, true);
  assert.equal(remainingFor(clock, 'w', 6000), 0);
});

test('une pendule sans temps initial est absente', () => {
  assert.equal(createClock(null), null);
  assert.equal(createClock(0), null);
  const clock = createClock(3000);
  startClock(clock, 0);
  stopClock(clock);
  assert.equal(clock.active, false);
  assert.equal(remainingFor(clock, 'w', 10000), 3000);
});