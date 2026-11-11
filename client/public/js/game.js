import { io } from '/socket.io/socket.io.esm.min.js';
import { Chess } from '/vendor/chess.js';
import { Board } from './board.js';
import { pieceAsset } from './board-geometry.js';
import { api, loginUrlForCurrentPage } from './api.js';
import { confirmAction, showToast } from './ui.js';

const gameId = window.location.pathname.split('/').filter(Boolean).at(-1) ?? '';

const loadingElement = document.getElementById('game-loading');
const errorElement = document.getElementById('game-error');
const errorTextElement = document.getElementById('game-error-text');
const rootElement = document.getElementById('game-root');
const opponentStrip = document.getElementById('opponent-strip');
const selfStrip = document.getElementById('self-strip');
const modeElement = document.getElementById('game-mode');
const titleElement = document.getElementById('game-title');
const subtitleElement = document.getElementById('game-subtitle');
const statusElement = document.getElementById('game-status');
const clockElement = document.getElementById('clock-value');
const clockLabel = document.getElementById('clock-label');
const resignButton = document.getElementById('resign-button');
const moveListElement = document.getElementById('move-list');
const botInfoSection = document.getElementById('bot-info');
const botDescriptionElement = document.getElementById('bot-description');
const resultOverlay = document.getElementById('result-overlay');
const resultEyebrow = document.getElementById('result-eyebrow');
const resultTitle = document.getElementById('result-title');
const resultReason = document.getElementById('result-reason');
const resultElo = document.getElementById('result-elo');
const introElement = document.getElementById('game-intro');
const introMode = document.getElementById('intro-mode');
const introTitle = document.getElementById('intro-title');
const introMeta = document.getElementById('intro-meta');

const MODE_LABELS = {
  bot: 'Entraînement',
  training: 'Entraînement',
  ranked: 'Classé',
  custom: 'Personnalisée'
};

const STYLE_LABELS = {
  aggressive: 'Agressif',
  defensive: 'Défensif',
  positional: 'Positionnel',
  random: 'Débutant'
};

const REASON_LABELS = {
  checkmate: 'Échec et mat.',
  resignation: 'Abandon.',
  timeout: 'Temps écoulé.',
  stalemate: 'Pat.',
  insufficient_material: 'Matériel insuffisant.',
  threefold_repetition: 'Triple répétition.',
  fifty_moves: 'Règle des cinquante coups.',
  disconnect: 'Déconnexion prolongée.',
  both_disconnected: 'Les deux joueurs se sont déconnectés.',
  start_timeout: "Les joueurs ne se sont pas connectés à temps.",
  server_restart: 'Partie interrompue par un redémarrage du serveur.'
};

let game = null;
let viewer = { color: null, isPlayer: false };
let chess = null;
let board = null;
let socket = null;
let connected = false;
let resultShown = false;
let currentOrientation = 'w';
let clockSyncAt = 0;
let cursorAnimation = null;
let cursorState = {
  x: 0,
  y: 0,
  targetX: 0,
  targetY: 0,
  visible: false,
  label: '',
  color: null,
  initialized: false
};

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function detectClientPlatform() {
  const uaData = navigator.userAgentData;
  if (uaData && typeof uaData.mobile === 'boolean') {
    return uaData.mobile ? 'mobile' : 'desktop';
  }

  const userAgent = navigator.userAgent ?? '';
  if (/Android|iPhone|iPad|iPod|Mobile|Tablet|Silk|Kindle|Opera Mini/i.test(userAgent)) {
    return 'mobile';
  }

  const coarse = window.matchMedia?.('(pointer: coarse)')?.matches ?? false;
  const smallScreen = Math.min(window.screen.width, window.screen.height) <= 1024;
  if (coarse && smallScreen && navigator.maxTouchPoints > 1) return 'mobile';

  return 'desktop';
}

function platformIcon(platform) {
  if (platform !== 'mobile' && platform !== 'desktop') return null;

  const label = platform === 'mobile' ? 'Sur mobile' : 'Sur ordinateur';
  const icon = element('span', `platform-icon platform-icon--${platform}`);
  icon.setAttribute('role', 'img');
  icon.setAttribute('aria-label', label);
  icon.title = label;
  icon.innerHTML =
    platform === 'mobile'
      ? '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="7" y="2" width="10" height="20" rx="2"></rect><path d="M11 18h2"></path></svg>'
      : '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="12" rx="2"></rect><path d="M8 20h8M12 16v4"></path></svg>';

  return icon;
}

function showLoadError(message) {
  loadingElement.hidden = true;
  rootElement.hidden = true;
  errorElement.hidden = false;
  errorTextElement.textContent = message;
}

function hideLoading() {
  loadingElement.hidden = true;
  rootElement.hidden = false;
}

function initials(name) {
  return String(name ?? '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join('');
}

function playerStateLabel(seat, isSelf) {
  if (isSelf) return 'Vous';
  if (seat.kind === 'bot') return 'Bot';
  if (!seat.connected && seat.reconnectDeadline) return 'Reconnexion...';
  return seat.connected ? 'En ligne' : 'Hors ligne';
}

function renderPlayerStrip(container, seat, isSelf, color) {
  container.replaceChildren();

  const identity = element('div', 'player-strip__identity');
  const avatar = element('div', 'player-avatar');
  if (seat.kind === 'bot' && game.bot) {
    avatar.classList.add('player-avatar--bot');
    const image = element('img');
    image.src = pieceAsset('b', game.bot.symbolType);
    image.alt = '';
    avatar.append(image);
  } else {
    avatar.textContent = initials(seat.name);
  }

  const text = element('div', 'player-strip__text');
  const nameLine = element('span', 'player-name-line');
  nameLine.append(element('span', 'player-name', seat.name));
  const icon = platformIcon(seat.platform);
  if (icon) nameLine.append(icon);
  text.append(
    nameLine,
    element(
      'span',
      'player-elo',
      seat.elo === null || seat.elo === undefined ? 'Sans classement' : `${seat.elo} ELO`
    )
  );

  const right = element('div', 'player-strip__right');
  const state = element('div', 'player-state');
  if (!isSelf) {
    const dot = element('span', 'connection-dot');
    if (!seat.connected) dot.classList.add('connection-dot--offline');
    state.append(dot);
  }
  state.append(element('span', '', playerStateLabel(seat, isSelf)));
  right.append(state);

  const clock = element('span', 'player-clock');
  clock.dataset.clockColor = color;
  clock.hidden = !game.clocks;
  right.append(clock);

  identity.append(avatar, text);
  container.append(identity, right);
}

function formatClock(ms) {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

function clockMsKey(color) {
  return color === 'w' ? 'whiteMs' : 'blackMs';
}

function displayedClocks() {
  if (!game?.clocks) return null;
  if (!game.clocks.active || !game.playing) return game.clocks;

  const elapsed = Math.max(0, performance.now() - clockSyncAt);
  const key = clockMsKey(game.clocks.turn);
  return {
    ...game.clocks,
    [key]: Math.max(0, game.clocks[key] - elapsed)
  };
}

function updateClockDisplay() {
  if (!game) return;
  const clocks = displayedClocks();

  if (!clocks) {
    clockLabel.textContent = 'Pendule';
    clockElement.textContent = 'Sans pendule';
    clockElement.classList.remove('is-low');
    for (const node of document.querySelectorAll('.player-clock')) node.hidden = true;
    return;
  }

  const currentMs = clocks[clockMsKey(game.turn)];
  clockLabel.textContent =
    game.status === 'active' ? `Pendule · ${game.turn === 'w' ? 'Blancs' : 'Noirs'}` : 'Pendule';
  clockElement.textContent = formatClock(currentMs);
  clockElement.classList.toggle('is-low', currentMs <= 20000);

  for (const node of document.querySelectorAll('.player-clock')) {
    const color = node.dataset.clockColor;
    const value = clocks[clockMsKey(color)];
    node.hidden = false;
    node.textContent = formatClock(value);
    node.classList.toggle('is-low', value <= 20000);
    node.classList.toggle(
      'is-active',
      Boolean(game.playing) && game.status === 'active' && game.turn === color
    );
  }
}

function renderPlayers() {
  const opponentColor = viewer.color === 'b' ? 'w' : 'b';
  const selfColor = viewer.color === 'b' ? 'b' : 'w';
  const opponent = game.players[opponentColor];
  renderPlayerStrip(opponentStrip, opponent, false, opponentColor);
  renderPlayerStrip(selfStrip, game.players[selfColor], true, selfColor);
  updateClockDisplay();

  if (game.status !== 'active' || !opponent?.connected) {
    hideOpponentCursor();
  }
}

function hideOpponentCursor() {
  if (cursorAnimation) {
    cancelAnimationFrame(cursorAnimation);
    cursorAnimation = null;
  }
  cursorState.visible = false;
  cursorState.initialized = false;
  board?.setOpponentCursor({ visible: false });
}

function stepOpponentCursor() {
  if (!board) {
    cursorAnimation = null;
    return;
  }

  if (!cursorState.initialized) {
    cursorState.x = cursorState.targetX;
    cursorState.y = cursorState.targetY;
    cursorState.initialized = true;
  } else {
    cursorState.x += (cursorState.targetX - cursorState.x) * 0.24;
    cursorState.y += (cursorState.targetY - cursorState.y) * 0.24;
  }

  const distance =
    Math.abs(cursorState.targetX - cursorState.x) +
    Math.abs(cursorState.targetY - cursorState.y);

  board.setOpponentCursor({
    x: cursorState.x,
    y: cursorState.y,
    visible: cursorState.visible,
    label: cursorState.label,
    color: cursorState.color
  });

  if (cursorState.visible && distance > 0.002) {
    cursorAnimation = requestAnimationFrame(stepOpponentCursor);
  } else {
    cursorAnimation = null;
  }
}

function receiveCursor(payload) {
  if (!payload || payload.color === viewer.color) return;
  if (!payload.visible) {
    hideOpponentCursor();
    return;
  }
  if (!game || game.status !== 'active') return;

  const x = Math.min(1, Math.max(0, Number(payload.x)));
  const y = Math.min(1, Math.max(0, Number(payload.y)));
  if (!Number.isFinite(x) || !Number.isFinite(y)) return;

  const visualX = viewer.color === 'b' ? 1 - x : x;
  const visualY = viewer.color === 'b' ? 1 - y : y;

  if (!cursorState.visible) cursorState.initialized = false;
  cursorState.targetX = visualX;
  cursorState.targetY = visualY;
  cursorState.visible = true;
  cursorState.label = typeof payload.label === 'string' ? payload.label : '';
  cursorState.color = payload.color === 'b' ? 'b' : 'w';

  if (!cursorAnimation) cursorAnimation = requestAnimationFrame(stepOpponentCursor);
}

function attachCursorSending() {
  if (!board) return;
  const host = board.boardElement;
  let lastSent = 0;

  const send = (x, y, visible) => {
    if (!socket?.connected || !game || game.status !== 'active') return;
    socket.volatile.emit('game:cursor', { gameId, x, y, visible });
  };

  host.addEventListener('pointermove', (event) => {
    if (event.pointerType === 'touch') return;
    const rect = host.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const now = performance.now();
    if (now - lastSent < 33) return;
    lastSent = now;
    const visualX = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    const visualY = Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height));
    send(
      viewer.color === 'b' ? 1 - visualX : visualX,
      viewer.color === 'b' ? 1 - visualY : visualY,
      true
    );
  });

  host.addEventListener('pointerleave', () => {
    send(0, 0, false);
  });
}

function renderMeta() {
  modeElement.textContent = MODE_LABELS[game.mode] ?? 'Partie';
  titleElement.textContent = game.mode === 'bot' ? "Partie d'entraînement" : 'Partie';

  if (game.bot) {
    subtitleElement.textContent = `${game.bot.name} · ${STYLE_LABELS[game.bot.style] ?? game.bot.style} · Niveau ${game.bot.level}`;
    botInfoSection.hidden = false;
    botDescriptionElement.textContent = game.bot.description;
  } else {
    subtitleElement.textContent = game.roomCode
      ? `Partie privée ${game.roomCode}`
      : 'Partie en cours.';
    botInfoSection.hidden = true;
    botDescriptionElement.textContent = '';
  }

  const opponentColor = viewer.color === 'b' ? 'w' : 'b';
  const opponentName = game.players[opponentColor]?.name ?? 'Adversaire';
  document.title = `${opponentName} - Fast Chess`;
}

function resultHeadline(gameState) {
  if (gameState.result === '1/2-1/2') return 'Partie nulle';
  if (gameState.result === '1-0') return 'Victoire des Blancs';
  if (gameState.result === '0-1') return 'Victoire des Noirs';
  return 'Partie terminée';
}

function resultEyebrowText(gameState) {
  if (gameState.result === '1/2-1/2') return 'Nulle';
  if (gameState.winner && gameState.winner === viewer.color) return 'Victoire';
  if (gameState.winner) return 'Défaite';
  return 'Partie terminée';
}

function reasonLabel(gameState) {
  return REASON_LABELS[gameState.resultReason] ?? 'Partie terminée.';
}

function renderStatus() {
  statusElement.classList.remove('game-status--check');

  if (game.status === 'finished' || game.status === 'aborted') {
    statusElement.textContent = `${resultHeadline(game)} ${reasonLabel(game)}`;
    return;
  }

  if (game.status === 'paused' || game.status === 'waiting' || game.status === 'starting') {
    statusElement.textContent = 'Partie en pause. Reconnectez-vous pour reprendre.';
    return;
  }

  if (game.status === 'active' && !game.playing) {
    const missing = [];
    if (!game.players.w.connected) missing.push('les Blancs');
    if (!game.players.b.connected) missing.push('les Noirs');
    statusElement.textContent = missing.length
      ? `En attente de ${missing.join(' et ')}. La partie démarrera dès que les deux joueurs seront connectés.`
      : 'Démarrage de la partie...';
    return;
  }

  const myTurn = game.turn === viewer.color;
  const checkPrefix = game.inCheck ? 'Échec. ' : '';

  if (myTurn) {
    statusElement.textContent = `${checkPrefix}À vous de jouer.`;
  } else if (game.players[game.turn]?.kind === 'bot') {
    statusElement.textContent = `${checkPrefix}Le bot réfléchit...`;
  } else {
    statusElement.textContent = `${checkPrefix}En attente de l'adversaire.`;
  }

  if (game.inCheck) statusElement.classList.add('game-status--check');
}

function renderMoves() {
  moveListElement.replaceChildren();

  if (!game.history.length) {
    const empty = element('li', 'move-list__empty', 'Aucun coup joué.');
    moveListElement.append(empty);
    return;
  }

  for (let index = 0; index < game.history.length; index += 2) {
    const row = element('li', 'move-row');
    row.append(element('span', 'move-row__number', `${index / 2 + 1}.`));

    for (const offset of [0, 1]) {
      const move = game.history[index + offset];
      const san = element('span', 'move-row__san', move ? move.san : '');
      if (move && index + offset === game.history.length - 1) {
        san.classList.add('move-row__san--last');
      }
      row.append(san);
    }

    moveListElement.append(row);
  }

  moveListElement.scrollTop = moveListElement.scrollHeight;
}

function showIntro() {
  return new Promise((resolve) => {
    const white = game.players.w;
    const black = game.players.b;
    introMode.textContent = MODE_LABELS[game.mode] ?? 'Partie';
    introTitle.textContent = `${white?.name ?? 'Joueur'} vs ${black?.name ?? 'Joueur'}`;
    introMeta.textContent = `Blancs : ${
      white.elo === null || white.elo === undefined ? 'sans classement' : `${white.elo} ELO`
    }  |  Noirs : ${
      black.elo === null || black.elo === undefined ? 'sans classement' : `${black.elo} ELO`
    }`;

    const reduced =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const duration = reduced ? 800 : 2200;
    let finished = false;
    let timer = null;

    const cleanup = () => {
      if (timer) clearTimeout(timer);
      introElement.removeEventListener('click', skip);
      document.removeEventListener('keydown', skip);
    };

    const finish = () => {
      if (finished) return;
      finished = true;
      cleanup();
      introElement.classList.remove('is-visible');
      setTimeout(() => {
        introElement.hidden = true;
        resolve();
      }, reduced ? 0 : 260);
    };

    function skip() {
      finish();
    }

    introElement.hidden = false;
    requestAnimationFrame(() => introElement.classList.add('is-visible'));
    introElement.addEventListener('click', skip);
    document.addEventListener('keydown', skip);
    timer = setTimeout(finish, duration);
  });
}

async function maybeShowIntro() {
  const key = `fc-intro:${gameId}`;
  let alreadySeen = false;
  try {
    alreadySeen = sessionStorage.getItem(key) === '1';
    if (!alreadySeen) sessionStorage.setItem(key, '1');
  } catch {
    // Le stockage de session peut-être indisponible.
  }

  const shouldShow =
    !alreadySeen &&
    game.history.length === 0 &&
    game.status === 'active';

  if (shouldShow) {
    await showIntro();
  }
}

function showResult() {
  if (!game || (game.status !== 'finished' && game.status !== 'aborted')) return;
  if (resultShown) return;
  resultShown = true;

  hideOpponentCursor();
  resultEyebrow.textContent = resultEyebrowText(game);
  resultTitle.textContent = resultHeadline(game);
  resultReason.textContent = reasonLabel(game);

  if (game.elo?.applied && viewer.color) {
    const prefix = viewer.color === 'w' ? 'white' : 'black';
    const delta = game.elo[`${prefix}Delta`];
    const before = game.elo[`${prefix}Before`];
    const after = game.elo[`${prefix}After`];
    resultElo.textContent = `Classement : ${delta >= 0 ? '+' : ''}${delta} ELO (${before} à ${after})`;
    resultElo.classList.toggle('is-positive', delta > 0);
    resultElo.classList.toggle('is-negative', delta < 0);
    resultElo.hidden = false;
  } else {
    resultElo.hidden = true;
  }

  resultOverlay.hidden = false;
  resultOverlay.setAttribute('aria-label', `${resultHeadline(game)}. ${reasonLabel(game)}`);
}

function refreshBoardState() {
  if (!board || !game) return;
  const myTurn =
    game.status === 'active' &&
    game.playing &&
    viewer.color &&
    game.turn === viewer.color;
  board.setInteractive(Boolean(connected && myTurn && !resultShown));
  resignButton.disabled = game.status !== 'active';
}

function renderAll() {
  renderMeta();
  renderPlayers();
  renderStatus();
  renderMoves();
  refreshBoardState();
}

function applyGameState(nextGame, { animate = false, nextViewer = null } = {}) {
  if (!nextGame) return;

  if (nextViewer) viewer = nextViewer;

  const previous = game;
  game = nextGame;
  chess = new Chess(game.fen);
  if (game.clocks) clockSyncAt = performance.now();

  const sameFen = Boolean(previous && previous.fen === game.fen);
  const isNewMove =
    previous &&
    previous.fen !== game.fen &&
    game.history.length === previous.history.length + 1 &&
    Boolean(game.lastMove);

  renderAll();

  if (!board) return;

  if (previous && sameFen) {
    refreshBoardState();
    if (game.status === 'finished' || game.status === 'aborted') showResult();
    return;
  }

  if (previous && animate && isNewMove) {
    board.setBusy(true);
    board.applyMove(game.lastMove, game.fen, {
      turn: game.turn,
      checkSquare: game.checkSquare,
      onComplete: () => {
        board.setBusy(false);
        refreshBoardState();
        if (game.status === 'finished' || game.status === 'aborted') showResult();
      }
    });
    return;
  }

  board.setPosition(game.fen, {
    turn: game.turn,
    lastMove: game.lastMove,
    checkSquare: game.checkSquare
  });
  refreshBoardState();

  if (game.status === 'finished' || game.status === 'aborted') {
    showResult();
  }
}

function initBoard() {
  board = new Board(document.getElementById('board'), {
    orientation: currentOrientation,
    getLegalMoves: (square) => {
      if (!game || game.status !== 'active' || !connected) return [];
      if (!viewer.color || game.turn !== viewer.color) return [];
      return chess.moves({ square, verbose: true });
    },
    onMove: ({ from, to, promotion }) => {
      if (!socket || !socket.connected) {
        board.setBusy(false);
        showToast("Connexion interrompue. Le coup n'a pas été envoyé.", 'error');
        refreshBoardState();
        return;
      }

      socket.emit('game:move', { gameId, from, to, promotion }, (ack) => {
        if (!ack?.ok) {
          board.setBusy(false);
          refreshBoardState();
          showToast(ack?.message ?? 'Coup refusé.', 'error');
          return;
        }
        if (ack.game) applyGameState(ack.game, { animate: true });
      });
    },
    onError: (error) => {
      board.setBusy(false);
      refreshBoardState();
      showToast(error.message, 'error');
    }
  });
}

function joinGame() {
  socket.emit('game:join', { gameId }, (ack) => {
    if (!ack?.ok) {
      showToast(ack?.message ?? 'Impossible de rejoindre la partie.', 'error');
      return;
    }

    connected = true;
    if (ack.viewer) viewer = ack.viewer;
    if (ack.game) {
      if (!game) {
        game = ack.game;
        chess = new Chess(game.fen);
        renderAll();
        board.setPosition(game.fen, {
          turn: game.turn,
          lastMove: game.lastMove,
          checkSquare: game.checkSquare
        });
      } else {
        applyGameState(ack.game, { animate: false, nextViewer: ack.viewer });
      }
    }

    socket.emit('game:platform', {
      gameId,
      platform: detectClientPlatform()
    });
    refreshBoardState();
  });
}

function connectSocket() {
  socket = io({ withCredentials: true });

  socket.on('connect', () => {
    connected = true;
    joinGame();
  });

  socket.on('disconnect', () => {
    connected = false;
    hideOpponentCursor();
    refreshBoardState();
    showToast('Connexion interrompue. Tentative de reconnexion...', 'error', 6000);
  });

  socket.on('connect_error', () => {
    connected = false;
    refreshBoardState();
    showToast('Connexion au serveur impossible. Nouvelle tentative...', 'error', 6000);
  });

  socket.on('game:joined', (payload) => {
    if (!payload?.game) return;
    if (payload.viewer) viewer = payload.viewer;
    applyGameState(payload.game, { animate: false });
    connected = true;
    refreshBoardState();
  });

  socket.on('game:state', (state) => {
    applyGameState(state, { animate: true });
  });

  socket.on('game:error', (error) => {
    board?.setBusy(false);
    refreshBoardState();
    showToast(error.message ?? 'Action refusée.', 'error');
  });

  socket.on('session:expired', () => {
    window.location.assign(loginUrlForCurrentPage());
  });

  socket.on('game:cursor', receiveCursor);

  socket.on('game:clock', (payload) => {
    if (!game || !payload) return;
    game.clocks = payload;
    clockSyncAt = performance.now();
    updateClockDisplay();
  });
}

resignButton.addEventListener('click', async () => {
  if (!game || game.status !== 'active') return;

  const confirmed = await confirmAction({
    title: 'Abandonner la partie ?',
    message: 'La défaite sera enregistrée dans votre historique. Cette action est définitive.',
    confirmLabel: 'Abandonner',
    danger: true
  });

  if (!confirmed) return;

  resignButton.disabled = true;
  socket?.emit('game:resign', { gameId }, (ack) => {
    if (!ack?.ok) {
      resignButton.disabled = false;
      showToast(ack?.message ?? "L'abandon a échoué.", 'error');
    }
  });
});

async function boot() {
  if (!/^[A-Za-z0-9-]{8,64}$/.test(gameId)) {
    showLoadError('Identifiant de partie invalide.');
    return;
  }

  try {
    const data = await api(`/api/games/${gameId}`);
    viewer = data.viewer;
    game = null;

    if (!viewer?.isPlayer || !viewer.color) {
      showLoadError("Vous ne participez pas à cette partie.");
      return;
    }

    currentOrientation = viewer.color === 'b' ? 'b' : 'w';
    hideLoading();
    initBoard();
    attachCursorSending();
    applyGameState(data.game, { animate: false });
    await maybeShowIntro();
    connectSocket();
  } catch (error) {
    if (error.status === 401) {
      window.location.assign(loginUrlForCurrentPage());
      return;
    }
    showLoadError(error.message);
  }
}

void boot();

setInterval(() => {
  if (game) updateClockDisplay();
}, 250);