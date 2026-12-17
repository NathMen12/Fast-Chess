export function expectedScore(eloA, eloB) {
  return 1 / (1 + 10 ** ((eloB - eloA) / 400));
}

export function scoreFromResult(result, color) {
  if (result === '1/2-1/2') return 0.5;
  if (result === '1-0') return color === 'w' ? 1 : 0;
  if (result === '0-1') return color === 'b' ? 1 : 0;
  return null;
}

export function calculateElo({ whiteElo, blackElo, result, kFactor = 32 }) {
  const whiteScore = scoreFromResult(result, 'w');
  if (whiteScore === null) {
    return { whiteDelta: 0, blackDelta: 0, expectedWhite: 0.5, expectedBlack: 0.5 };
  }

  const expectedWhite = expectedScore(whiteElo, blackElo);
  let whiteDelta = Math.round(kFactor * (whiteScore - expectedWhite)) || 0;
  let blackDelta = whiteDelta === 0 ? 0 : -whiteDelta;
  if (whiteElo + whiteDelta < 0) whiteDelta = -whiteElo;
  if (blackElo + blackDelta < 0) blackDelta = -blackElo;

  return {
    whiteDelta,
    blackDelta,
    expectedWhite,
    expectedBlack: 1 - expectedWhite
  };
}