import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateElo, expectedScore, scoreFromResult } from '../server/game/elo.js';

test('calcule l esperance et les scores', () => {
  assert.equal(expectedScore(1200, 1200), 0.5);
  assert.ok(expectedScore(1400, 1200) > 0.5);
  assert.equal(scoreFromResult('1-0', 'w'), 1);
  assert.equal(scoreFromResult('1-0', 'b'), 0);
  assert.equal(scoreFromResult('1/2-1/2', 'w'), 0.5);
  assert.equal(scoreFromResult('*', 'w'), null);
});

test('deux joueurs egaux echangent K/2 points', () => {
  const result = calculateElo({
    whiteElo: 1200,
    blackElo: 1200,
    result: '1-0',
    kFactor: 32
  });

  assert.equal(result.whiteDelta, 16);
  assert.equal(result.blackDelta, -16);
  assert.equal(result.expectedWhite, 0.5);
});

test('une nulle entre joueurs egaux ne change pas le classement', () => {
  const result = calculateElo({
    whiteElo: 1200,
    blackElo: 1200,
    result: '1/2-1/2',
    kFactor: 32
  });

  assert.equal(result.whiteDelta, 0);
  assert.equal(result.blackDelta, 0);
});

test('le favori gagne moins de points et perd davantage', () => {
  const win = calculateElo({
    whiteElo: 1600,
    blackElo: 1200,
    result: '1-0',
    kFactor: 32
  });
  const loss = calculateElo({
    whiteElo: 1600,
    blackElo: 1200,
    result: '0-1',
    kFactor: 32
  });

  assert.ok(win.whiteDelta > 0 && win.whiteDelta < 16);
  assert.ok(loss.whiteDelta < 0 && loss.whiteDelta < win.blackDelta * -1 + 1);
  assert.equal(win.blackDelta, -win.whiteDelta);
  assert.equal(loss.blackDelta, -loss.whiteDelta);
});

test('un resultat inconnu ne produit aucune variation', () => {
  const result = calculateElo({
    whiteElo: 1200,
    blackElo: 1200,
    result: '*',
    kFactor: 32
  });
  assert.equal(result.whiteDelta, 0);
  assert.equal(result.blackDelta, 0);
});