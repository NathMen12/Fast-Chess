import { Chess } from '/vendor/chess.js';
import { Board } from './board.js';
import { api, loginUrlForCurrentPage } from './api.js';
import {
  clearFormMessage,
  setButtonBusy,
  setFormMessage,
  showToast
} from './ui.js';

const loadingElement = document.getElementById('problem-loading');
const errorElement = document.getElementById('problem-error');
const errorText = document.getElementById('problem-error-text');
const rootElement = document.getElementById('problem-root');
const boardHost = document.getElementById('problem-board');
const levelElement = document.getElementById('problem-level');
const titleElement = document.getElementById('problem-title');
const objectiveElement = document.getElementById('problem-objective');
const themeElement = document.getElementById('problem-theme');
const turnElement = document.getElementById('problem-turn');
const statusElement = document.getElementById('problem-status-label');
const message = document.getElementById('problem-message');
const retryButton = document.getElementById('problem-retry');
const nextButton = document.getElementById('problem-next-button');
const nextNote = document.getElementById('problem-next-note');
const sessionBar = document.getElementById('problem-session-bar');
const sessionLabel = document.getElementById('problem-session-label');
const sessionStats = document.getElementById('problem-session-stats');
const quitSessionButton = document.getElementById('problem-quit-session');
const skipButton = document.getElementById('problem-skip-button');
const revealButton = document.getElementById('problem-reveal-button');
const abandonButton = document.getElementById('problem-abandon-button');
const copyButton = document.getElementById('problem-copy-button');
const moveList = document.getElementById('problem-move-list');
const summarySection = document.getElementById('problem-summary-section');
const summaryText = document.getElementById('problem-summary-text');
const summaryList = document.getElementById('problem-summary-list');

const LEVEL_LABELS = {
  very_easy: 'Très facile',
  easy: 'Facile',
  medium: 'Moyen',
  hard: 'Difficile',
  expert: 'Expert'
};

const parts = window.location.pathname.split('/').filter(Boolean);
const isTokenRoute = parts[0] === 'p';
const routeId = isTokenRoute ? parts[1] ?? '' : parts[1] ?? '';
const token = new URLSearchParams(window.location.search).get('token');

let puzzle = null;
let attempt = null;
let board = null;
let chess = null;
let playerColor = 'w';
let finished = false;
let boardGeneration = 0;
let nextTimer = null;
let currentUser = null;
let transitioning = false;
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fadeProblemOut() {
  if (reduceMotion) return;
  rootElement.classList.add('is-leaving');
  await wait(180);
}

async function fadeProblemIn() {
  if (reduceMotion) return;
  rootElement.classList.remove('is-leaving');
  rootElement.classList.add('is-entering');
  await wait(220);
  rootElement.classList.remove('is-entering');
}

function puzzleObjective(puzzleData) {
  if (puzzleData?.objective) return puzzleData.objective;
  const mateIn = Number(puzzleData?.mateIn);
  if (Number.isInteger(mateIn) && mateIn > 0) {
    return `Mat en ${mateIn} coup${mateIn > 1 ? 's' : ''}`;
  }
  const movesToPlay = Number(puzzleData?.movesToPlay);
  const count = Number.isInteger(movesToPlay) && movesToPlay > 0 ? ` en ${movesToPlay} coup${movesToPlay > 1 ? 's' : ''}` : '';
  if (puzzleData?.kind === 'material_gain') return `Gain de matériel${count}`;
  return `Tactique${count}`;
}

function moveDetailsFromFen(fenBefore, uci) {
  const local = new Chess(fenBefore);
  try {
    const played = local.move({
      from: uci.slice(0, 2),
      to: uci.slice(2, 4),
      ...(uci[4] ? { promotion: uci[4] } : {})
    });
    return { move: played, fen: local.fen(), turn: local.turn() };
  } catch {
    return null;
  }
}

const SESSION_STORAGE_KEY = 'fast-chess-puzzle-session';
const searchParams = new URLSearchParams(window.location.search);
const sessionParam = searchParams.get('session');
const sessionLevel = searchParams.get('level');
const sessionMode = searchParams.get('mode') === 'review_failed' ? 'review_failed' : 'chain';
const isDailySession = sessionParam === 'daily';
const isChainSession = sessionParam === '1' || Boolean(sessionLevel);
const sessionActive = isChainSession || isDailySession;

function readSessionState() {
  try {
    const raw = sessionStorage.getItem(SESSION_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      level: typeof parsed.level === 'string' ? parsed.level : null,
      mode: parsed.mode === 'review_failed' ? 'review_failed' : 'chain',
      seenIds: Array.isArray(parsed.seenIds) ? parsed.seenIds.filter((id) => typeof id === 'string') : [],
      solved: Number.isFinite(parsed.solved) ? parsed.solved : 0,
      failed: Number.isFinite(parsed.failed) ? parsed.failed : 0,
      dailyIds: Array.isArray(parsed.dailyIds) ? parsed.dailyIds.filter((id) => typeof id === 'string') : [],
      dailyIndex: Number.isFinite(parsed.dailyIndex) ? parsed.dailyIndex : 0
    };
  } catch {
    return null;
  }
}

function writeSessionState(state) {
  try {
    sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // sessionStorage peut etre indisponible; la session reste en memoire.
  }
}

function ensureSessionState() {
  const existing = readSessionState();
  if (isDailySession) {
    return existing?.dailyIds?.length
      ? existing
      : { level: null, mode: sessionMode, seenIds: [], solved: 0, failed: 0, dailyIds: [], dailyIndex: Number(searchParams.get('index') ?? 0) || 0 };
  }
  if (existing && existing.level === sessionLevel) return existing;
  return {
    level: sessionLevel,
    mode: sessionMode,
    seenIds: [],
    solved: 0,
    failed: 0,
    dailyIds: [],
    dailyIndex: 0
  };
}

let sessionState = sessionActive ? ensureSessionState() : null;

function persistSessionState() {
  if (!sessionState) return;
  writeSessionState(sessionState);
}

function clearSessionState() {
  sessionState = null;
  try {
    sessionStorage.removeItem(SESSION_STORAGE_KEY);
  } catch {
    // Ignore.
  }
}

function renderSessionBar() {
  if (!sessionActive || !sessionState) {
    sessionBar.hidden = true;
    return;
  }
  sessionBar.hidden = false;
  if (isDailySession) {
    const total = sessionState.dailyIds?.length ?? 0;
    const index = total ? Math.min(total, (sessionState.dailyIndex ?? 0) + 1) : 0;
    sessionLabel.textContent = total ? `Défi du jour · ${index}/${total}` : 'Défi du jour';
  } else {
    sessionLabel.textContent = `Série ${LEVEL_LABELS[sessionState.level] ?? sessionState.level ?? ''}`.trim();
  }
  sessionStats.textContent = `${sessionState.solved} réussite${sessionState.solved > 1 ? 's' : ''} · ${sessionState.failed} échec${sessionState.failed > 1 ? 's' : ''}`;
}

function rememberCurrentPuzzle() {
  if (!sessionState || !puzzle?.id) return;
  if (!sessionState.seenIds.includes(puzzle.id)) sessionState.seenIds.push(puzzle.id);
  persistSessionState();
  renderSessionBar();
}

function scheduleNextAfterSuccess() {
  if (!sessionActive) return;
  nextNote.hidden = false;
  if (nextTimer) clearTimeout(nextTimer);
  nextTimer = setTimeout(() => {
    nextNote.hidden = true;
    void loadNextPuzzle();
  }, 1300);
}

async function fetchNextPuzzleData() {
  if (isDailySession) {
    const daily = await api('/api/puzzles/daily');
    const ids = (daily.puzzles ?? []).map((item) => item.id);
    sessionState.dailyIds = ids;
    const currentIndex = ids.indexOf(puzzle.id);
    const nextId = ids[currentIndex + 1] ?? null;
    if (!nextId) return null;
    sessionState.dailyIndex = currentIndex + 1;
    persistSessionState();
    return api(`/api/puzzles/${encodeURIComponent(nextId)}`);
  }

  const level = sessionState.level ?? puzzle.level;
  return api('/api/puzzles/next', {
    method: 'POST',
    body: {
      level,
      excludeIds: sessionState.seenIds,
      mode: sessionState.mode
    }
  });
}

async function loadNextPuzzle() {
  if (!sessionActive || !puzzle || transitioning) return;
  if (nextTimer) {
    clearTimeout(nextTimer);
    nextTimer = null;
  }
  nextNote.hidden = true;
  transitioning = true;
  const generation = ++boardGeneration;

  try {
    await fadeProblemOut();
    if (generation !== boardGeneration) return;

    const data = await fetchNextPuzzleData();
    if (generation !== boardGeneration) return;

    if (!data?.puzzle) {
      setStatus(isDailySession ? 'Défi terminé' : 'Série terminée');
      showToast(isDailySession ? 'Défi du jour terminé.' : 'Plus de problème dans cette série pour le moment.', 'success');
      renderSessionBar();
      return;
    }

    board?.destroy();
    board = null;
    boardHost.replaceChildren();
    await initBoard(data, { animateEnter: true });
  } catch (error) {
    setFormMessage(message, error.message, 'error');
  } finally {
    transitioning = false;
    rootElement.classList.remove('is-leaving');
  }
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function showError(messageText) {
  loadingElement.hidden = true;
  rootElement.hidden = true;
  errorElement.hidden = false;
  errorText.textContent = messageText;
}

function uciOf(move) {
  return `${move.from}${move.to}${move.promotion ?? ''}`;
}

function sanOf(moves) {
  const local = new Chess(puzzle.fen);
  const labels = [];
  for (const move of moves ?? []) {
    const uci = typeof move === 'string' ? move : move.uci;
    try {
      const played = local.move({
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        ...(uci[4] ? { promotion: uci[4] } : {})
      });
      labels.push({ owner: move.owner ?? 'player', san: played.san, uci });
    } catch {
      labels.push({ owner: move.owner ?? 'player', san: uci, uci });
    }
  }
  return labels;
}

function renderMoves(moves) {
  moveList.replaceChildren();
  const labels = sanOf(moves);

  if (labels.length === 0) {
    moveList.append(element('li', 'problem-move-list__empty', 'Aucun coup pour le moment.'));
    return;
  }

  const fenParts = String(puzzle?.fen ?? '').trim().split(/\s+/);
  const startTurn = fenParts[1] === 'b' ? 'b' : 'w';
  let moveNumber = Number.parseInt(fenParts[5] ?? '1', 10) || 1;

  for (let index = 0; index < labels.length; index += 1) {
    const item = labels[index];
    const color = index % 2 === 0 ? startTurn : startTurn === 'w' ? 'b' : 'w';
    const prefix = color === 'w' ? `${moveNumber}.` : `${moveNumber}...`;
    moveList.append(element('li', '', `${prefix} ${item.san}`));
    if (color === 'b') moveNumber += 1;
  }
}

function setStatus(text) {
  statusElement.textContent = text;
}

function applyFen(fen, lastMove = null) {
  chess = new Chess(fen);
  const inCheck = chess.isCheck() ? chess.getCheckSquare?.() ?? null : null;
  board?.setPosition(fen, {
    orientation: playerColor,
    turn: chess.turn(),
    lastMove,
    checkSquare: inCheck
  });
}

function resetBoardFromAttempt() {
  finished = false;
  board?.setInteractive(true);
  board?.setBusy(false);
  clearFormMessage(message);

  if (attempt?.status === 'solved') {
    finished = true;
    board?.setInteractive(false);
    applyFen(puzzle.fen);
    for (const move of attempt.moves ?? []) {
      const uci = move.uci ?? move;
      const details = moveDetailsFromFen(chess.fen(), uci);
      if (!details) continue;
      chess = new Chess(details.fen);
      board?.applyMove(details.move, details.fen, {
        orientation: playerColor,
        turn: details.turn,
        checkSquare: chess.isCheck() ? chess.getCheckSquare?.() ?? null : null
      });
    }
    setStatus('Problème réussi');
    renderMoves(attempt.moves);
    return;
  }

  const storedMoves = attempt?.moves ?? [];
  if (storedMoves.length > 0) {
    const local = replayAttemptPosition(storedMoves);
    if (local) {
      chess = local.chess;
      board?.setPosition(chess.fen(), {
        orientation: playerColor,
        turn: chess.turn(),
        lastMove: local.lastMove,
        checkSquare: chess.isCheck() ? chess.getCheckSquare?.() ?? null : null
      });
      setStatus('À vous de jouer');
      renderMoves(storedMoves);
      updateActionButtons();
      return;
    }
  }

  applyFen(puzzle.fen);
  setStatus(puzzle.turn === 'b' ? 'Trait aux noirs' : 'Trait aux blancs');
  renderMoves(attempt?.moves ?? []);
  updateActionButtons();
}

function replayAttemptPosition(moves) {
  try {
    const local = new Chess(puzzle.fen);
    let lastMove = null;
    for (const move of moves ?? []) {
      const uci = move.uci ?? move;
      const details = moveDetailsFromFen(local.fen(), uci);
      if (!details) break;
      local.move({
        from: details.move.from,
        to: details.move.to,
        ...(details.move.promotion ? { promotion: details.move.promotion } : {})
      });
      lastMove = details.move;
    }
    return { chess: local, lastMove };
  } catch {
    return null;
  }
}

function animateUci(fenBefore, uciText, onComplete) {
  const details = moveDetailsFromFen(fenBefore, uciText);
  if (!details || !board) {
    if (fenBefore) applyFen(fenBefore);
    onComplete?.();
    return;
  }
  chess = new Chess(details.fen);
  board.applyMove(details.move, details.fen, {
    orientation: playerColor,
    turn: details.turn,
    checkSquare: chess.isCheck() ? chess.getCheckSquare?.() ?? null : null,
    onComplete
  });
}

function updateActionButtons() {
  const isBuiltin = puzzle?.source === 'builtin';
  revealButton.hidden = !isBuiltin || finished;
  abandonButton.hidden = finished;
  copyButton.hidden = !puzzle?.shareToken;
  nextButton.hidden = !(sessionActive && finished);
  if (finished && attempt?.status === 'solved') {
    nextButton.textContent = isDailySession ? 'Terminer le défi' : 'Problème suivant';
  } else if (finished) {
    nextButton.textContent = 'Problème suivant';
  }
}

function renderSummary(data) {
  if (!data) return;
  summarySection.hidden = false;
  const totals = data.totals ?? {};
  summaryText.textContent = `${totals.users ?? 0} joueur(s), ${totals.solved ?? 0} réussite(s), ${totals.failed ?? 0} échec(s), ${totals.abandoned ?? 0} abandon(s).`;
  summaryList.replaceChildren();

  for (const item of data.attempts ?? []) {
    const row = element('div', 'problem-summary-row');
    const name = element('span', '', item.displayName ?? item.handle ?? `Joueur ${item.userId}`);
    const status = element('span', 'problem-summary-row__status', item.status === 'solved' ? 'Réussi' : item.status === 'failed' ? 'Échoué' : item.status === 'abandoned' ? 'Abandonné' : 'En cours');
    const attempts = element('span', 'hint', `${item.attempts} essai(s)`);
    row.append(name, attempts, status);
    summaryList.append(row);
  }

  if ((data.attempts ?? []).length === 0) {
    summaryList.append(element('p', 'hint', 'Aucun essai enregistré pour le moment.'));
  }
}

async function loadSummary() {
  try {
    const data = await api(`/api/puzzles/${encodeURIComponent(puzzle.id)}/attempts-summary`);
    renderSummary(data);
  } catch {
    summarySection.hidden = true;
  }
}

async function startAttempt() {
  clearFormMessage(message);
  const data = await api(`/api/puzzles/${encodeURIComponent(puzzle.id)}/attempts`, {
    method: 'POST',
    body: {}
  });
  attempt = data.attempt;
  finished = attempt?.status === 'solved' || attempt?.status === 'failed' || attempt?.status === 'abandoned';
  resetBoardFromAttempt();
  if (finished) {
    setStatus(attempt.status === 'solved' ? 'Problème réussi' : 'Essai terminé');
    board?.setInteractive(false);
  }
  updateActionButtons();
}

async function submitMove(move) {
  const uci = uciOf(move);
  board.setBusy(true);

  try {
    const data = await api(`/api/puzzles/${encodeURIComponent(puzzle.id)}/move`, {
      method: 'POST',
      body: { move: { from: move.from, to: move.to, promotion: move.promotion ?? null } }
    });

    attempt = data.attempt;

    if (data.status === 'correct' && data.reply) {
      const beforeFen = chess.fen();
      const afterPlayer = moveDetailsFromFen(beforeFen, uci);
      if (afterPlayer) {
        chess = new Chess(afterPlayer.fen);
        board.applyMove(afterPlayer.move, data.fen && data.reply ? afterPlayer.fen : data.fen, {
          orientation: playerColor,
          turn: afterPlayer.turn,
          onComplete() {
            const afterReply = moveDetailsFromFen(afterPlayer.fen, data.reply);
            if (afterReply) {
              chess = new Chess(afterReply.fen);
              board.applyMove(afterReply.move, afterReply.fen, {
                orientation: playerColor,
                turn: afterReply.turn,
                checkSquare: chess.isCheck() ? chess.getCheckSquare?.() ?? null : null
              });
            } else if (data.fen) {
              applyFen(data.fen);
            }
            board.setBusy(false);
          }
        });
      } else {
        board.setBusy(false);
        if (data.fen) applyFen(data.fen, { from: move.from, to: move.to });
      }
      setStatus('Coup correct, continuez');
      renderMoves(attempt.moves);
      updateActionButtons();
      return;
    }

    if (data.status === 'solved') {
      const beforeFen = chess.fen();
      const details = moveDetailsFromFen(beforeFen, uci);
      if (details) {
        chess = new Chess(details.fen);
        board.applyMove(details.move, details.fen, {
          orientation: playerColor,
          turn: details.turn,
          onComplete() {
            if (data.reply) {
              const afterReply = moveDetailsFromFen(details.fen, data.reply);
              if (afterReply) {
                chess = new Chess(afterReply.fen);
                board.applyMove(afterReply.move, afterReply.fen, {
                  orientation: playerColor,
                  turn: afterReply.turn,
                  checkSquare: chess.isCheck() ? chess.getCheckSquare?.() ?? null : null,
                  onComplete() {
                    board.setBusy(false);
                  }
                });
                return;
              }
            }
            if (data.fen && !data.reply) applyFen(data.fen);
            board.setBusy(false);
          }
        });
      } else {
        board.setBusy(false);
        if (data.fen) applyFen(data.fen, { from: move.from, to: move.to });
      }
    } else {
      board.setBusy(false);
    }

    if (data.status === 'failed') {
      finished = true;
      board.setInteractive(false);
      setStatus('Mauvais coup');
      if (sessionState) {
        sessionState.failed += 1;
        persistSessionState();
        renderSessionBar();
      }
      setFormMessage(message, data.message ?? 'Ce coup ne mène pas à la solution.', 'error');
      renderMoves(attempt.moves);
      updateActionButtons();
      return;
    }

    if (data.status === 'solved') {
      finished = true;
      board.setInteractive(false);
      setStatus('Problème réussi');
      if (sessionState) {
        sessionState.solved += 1;
        persistSessionState();
        renderSessionBar();
      }
      showToast('Bravo, problème réussi.', 'success');
      if (data.puzzle?.solution) {
        renderMoves(attempt.moves);
      }
      updateActionButtons();
      scheduleNextAfterSuccess();
      return;
    }

    setStatus('Coup correct, continuez');
    renderMoves(attempt.moves);
    updateActionButtons();
  } catch (error) {
    board.setBusy(false);
    setFormMessage(message, error.message, 'error');
  }
}

async function initBoard(data, options = {}) {
  document.querySelectorAll('.problem-login-note').forEach((node) => node.remove());
  clearFormMessage(message);
  puzzle = data.puzzle;
  attempt = data.attempt;
  finished = attempt?.status === 'solved' || attempt?.status === 'failed' || attempt?.status === 'abandoned';
  playerColor = puzzle.turn === 'b' ? 'b' : 'w';
  chess = new Chess(puzzle.fen);

  levelElement.textContent = LEVEL_LABELS[puzzle.level] ?? puzzle.level;
  titleElement.textContent = puzzle.title;
  const objective = puzzleObjective(puzzle);
  objectiveElement.textContent = objective ? `Objectif : ${objective}` : '';
  objectiveElement.hidden = !objective;
  themeElement.textContent = puzzle.theme ? `Thème : ${puzzle.theme}` : '';
  turnElement.textContent = puzzle.turn === 'b' ? 'Trait aux noirs' : 'Trait aux blancs';
  document.title = `${puzzle.title} - Fast Chess`;

  board = new Board(boardHost, {
    orientation: playerColor,
    interactive: !finished,
    fen: puzzle.fen,
    turn: puzzle.turn,
    getLegalMoves: (square) => {
      if (finished || !chess || chess.turn() !== playerColor) return [];
      return chess.moves({ square, verbose: true });
    },
    onMove: (move) => {
      void submitMove(move);
    },
    onError: (error) => {
      setFormMessage(message, error.message, 'error');
    }
  });

  board.hideAllCursors();
  loadingElement.hidden = true;
  errorElement.hidden = true;
  rootElement.hidden = false;
  if (options.animateEnter) {
    await fadeProblemIn();
  }

  if (!attempt || attempt.status === 'failed' || attempt.status === 'abandoned') {
    renderMoves(attempt?.moves ?? []);
    setStatus('À vous de jouer');
  } else if (attempt.status === 'solved') {
    setStatus('Problème réussi');
    renderMoves(attempt.moves);
  } else {
    renderMoves(attempt.moves);
    setStatus('À vous de jouer');
  }

  if (attempt?.status === 'in_progress' && attempt.moves?.length) {
    const local = replayAttemptPosition(attempt.moves);
    if (local) {
      chess = local.chess;
      board.setPosition(chess.fen(), {
        orientation: playerColor,
        turn: chess.turn(),
        lastMove: local.lastMove,
        checkSquare: chess.isCheck() ? chess.getCheckSquare?.() ?? null : null
      });
    }
    renderMoves(attempt.moves);
    setStatus('À vous de jouer');
  } else if (attempt?.status === 'solved') {
    const local = new Chess(puzzle.fen);
    for (const move of attempt.moves ?? []) {
      const uci = move.uci ?? move;
      try {
        const played = local.move({
          from: uci.slice(0, 2),
          to: uci.slice(2, 4),
          ...(uci[4] ? { promotion: uci[4] } : {})
        });
        board.setPosition(local.fen(), {
          orientation: playerColor,
          turn: local.turn(),
          lastMove: { from: played.from, to: played.to }
        });
      } catch {}
    }
    finished = true;
    board.setInteractive(false);
  }

  updateActionButtons();
  rememberCurrentPuzzle();
  renderSessionBar();

  try {
    const me = await api('/api/auth/me');
    currentUser = me?.user ?? null;
    if (!me?.user && puzzle.source === 'builtin') {
      const note = element('p', 'hint problem-login-note', 'Connectez-vous pour enregistrer votre résultat.');
      note.style.marginTop = 'var(--space-3)';
      statusElement.after(note);
    }
  } catch {}

  if (puzzle.creatorUserId || puzzle.groupId) {
    await loadSummary();
  }
}

async function load() {
  try {
    let data;
    const puzzleParam = searchParams.get('puzzle');
    if (isTokenRoute || token) {
      const routeToken = isTokenRoute ? routeId : token;
      data = await api(`/api/puzzles/by-token/${encodeURIComponent(routeToken)}`);
    } else if (sessionActive && puzzleParam) {
      data = await api(`/api/puzzles/${encodeURIComponent(puzzleParam)}`);
    } else if (sessionActive && !routeId) {
      const next = await api('/api/puzzles/next', {
        method: 'POST',
        body: {
          level: sessionState?.level ?? sessionLevel,
          excludeIds: sessionState?.seenIds ?? [],
          mode: sessionState?.mode ?? sessionMode
        }
      });
      if (!next?.puzzle) {
        showError('Aucun problème disponible pour cette série pour le moment.');
        return;
      }
      window.location.replace(`/problems/play?level=${encodeURIComponent(next.puzzle.level)}&session=1&mode=${encodeURIComponent(sessionState?.mode ?? sessionMode)}&puzzle=${encodeURIComponent(next.puzzle.id)}`);
      return;
    } else if (!isTokenRoute && routeId === 'play' && !sessionActive && !puzzleParam) {
      window.location.assign('/problems');
      return;
    } else {
      data = await api(`/api/puzzles/${encodeURIComponent(routeId)}`);
    }
    await initBoard(data);
  } catch (error) {
    if (error.status === 401) {
      window.location.assign(loginUrlForCurrentPage());
      return;
    }
    showError(error.message);
  }
}

nextButton.addEventListener('click', async () => {
  if (!puzzle) return;
  if (nextTimer) {
    clearTimeout(nextTimer);
    nextTimer = null;
  }
  nextNote.hidden = true;
  setButtonBusy(nextButton, true, 'Suivant...');
  try {
    await loadNextPuzzle();
  } finally {
    setButtonBusy(nextButton, false);
  }
});

quitSessionButton.addEventListener('click', () => {
  if (nextTimer) clearTimeout(nextTimer);
  clearSessionState();
  window.location.assign('/problems');
});

retryButton.addEventListener('click', async () => {
  if (!puzzle) return;
  clearFormMessage(message);
  setButtonBusy(retryButton, true, 'Recommencer...');
  try {
    finished = false;
    board?.setBusy(false);
    const data = await api(`/api/puzzles/${encodeURIComponent(puzzle.id)}/attempts`, {
      method: 'POST',
      body: {}
    });
    attempt = data.attempt;
    finished = attempt?.status === 'solved';
    nextNote.hidden = true;
    if (nextTimer) {
      clearTimeout(nextTimer);
      nextTimer = null;
    }
    applyFen(puzzle.fen);
    board.setInteractive(!finished);
    setStatus(finished ? 'Problème réussi' : 'À vous de jouer');
    renderMoves(attempt?.moves ?? []);
    updateActionButtons();
  } catch (error) {
    setFormMessage(message, error.message, 'error');
  } finally {
    setButtonBusy(retryButton, false);
  }
});

async function animateSolution(solution) {
  if (!Array.isArray(solution) || solution.length === 0 || !board) return;
  const generation = boardGeneration;
  let local = new Chess(puzzle.fen);
  applyFen(puzzle.fen);
  board.setInteractive(false);
  board.setBusy(true);

  for (let index = 0; index < solution.length; index += 1) {
    if (generation !== boardGeneration || !board) break;
    const uci = solution[index];
    const details = moveDetailsFromFen(local.fen(), uci);
    if (!details) break;
    const nextLocal = new Chess(details.fen);
    local = nextLocal;
    chess = nextLocal;
    const checkSquare = nextLocal.isCheck() ? nextLocal.getCheckSquare?.() ?? null : null;
    renderMoves(solution.slice(0, index + 1).map((item, itemIndex) => ({
      owner: itemIndex % 2 === 0 ? 'player' : 'opponent',
      uci: item
    })));

    const completed = await new Promise((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        resolve(true);
      };
      if (generation !== boardGeneration || !board) {
        resolve(false);
        return;
      }
      board.applyMove(details.move, details.fen, {
        orientation: playerColor,
        turn: details.turn,
        checkSquare,
        onComplete: finish
      });
      if (reduceMotion) finish();
    });
    if (!completed || generation !== boardGeneration) break;
    if (index < solution.length - 1) await wait(220);
    if (nextLocal.isCheckmate()) break;
  }
  if (generation === boardGeneration && board) {
    board.setBusy(false);
    board.setInteractive(false);
  }
}

skipButton.addEventListener('click', async () => {
  if (!puzzle || transitioning) return;
  if (nextTimer) {
    clearTimeout(nextTimer);
    nextTimer = null;
  }
  nextNote.hidden = true;
  if (!sessionActive) {
    window.location.assign('/problems');
    return;
  }
  setButtonBusy(skipButton, true, 'Passage...');
  try {
    await loadNextPuzzle();
  } finally {
    setButtonBusy(skipButton, false);
  }
});

revealButton.addEventListener('click', async () => {
  if (!puzzle) return;
  setButtonBusy(revealButton, true, 'Solution...');
  try {
    const data = await api(`/api/puzzles/${encodeURIComponent(puzzle.id)}/reveal`, {
      method: 'POST',
      body: {}
    });
    attempt = data.attempt;
    finished = true;
    board?.setInteractive(false);
    if (sessionState && attempt?.status === 'failed') {
      sessionState.failed += 1;
      persistSessionState();
      renderSessionBar();
    }
    setStatus('Solution affichée');
    updateActionButtons();
    await animateSolution(data.solution);
  } catch (error) {
    setFormMessage(message, error.message, 'error');
  } finally {
    setButtonBusy(revealButton, false);
  }
});

abandonButton.addEventListener('click', async () => {
  if (!puzzle) return;
  setButtonBusy(abandonButton, true, 'Abandon...');
  try {
    const data = await api(`/api/puzzles/${encodeURIComponent(puzzle.id)}/abandon`, {
      method: 'POST',
      body: {}
    });
    attempt = data.attempt;
    finished = true;
    board?.setInteractive(false);
    if (sessionState) {
      sessionState.failed += 1;
      persistSessionState();
      renderSessionBar();
    }
    setStatus('Essai abandonné');
    updateActionButtons();
  } catch (error) {
    setFormMessage(message, error.message, 'error');
  } finally {
    setButtonBusy(abandonButton, false);
  }
});

copyButton.addEventListener('click', async () => {
  if (!puzzle?.shareToken) return;
  const url = `${window.location.origin}/p/${encodeURIComponent(puzzle.shareToken)}`;
  try {
    await navigator.clipboard.writeText(url);
    showToast('Lien copié.', 'success');
  } catch {
    showToast(url, 'info', 8000);
  }
});

void load();
