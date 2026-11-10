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
const resignButton = document.getElementById('resign-button');
const moveListElement = document.getElementById('move-list');
const botInfoSection = document.getElementById('bot-info');
const botDescriptionElement = document.getElementById('bot-description');
const resultOverlay = document.getElementById('result-overlay');
const resultEyebrow = document.getElementById('result-eyebrow');
const resultTitle = document.getElementById('result-title');
const resultReason = document.getElementById('result-reason');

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

function renderPlayerStrip(container, seat, isSelf) {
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
  text.append(
    element('span', 'player-name', seat.name),
    element(
      'span',
      'player-elo',
      seat.elo === null || seat.elo === undefined ? 'Sans classement' : `${seat.elo} ELO`
    )
  );

  const state = element('div', 'player-state');
  if (!isSelf) {
    const dot = element('span', 'connection-dot');
    if (!seat.connected) dot.classList.add('connection-dot--offline');
    state.append(dot);
  }
  state.append(element('span', '', playerStateLabel(seat, isSelf)));

  identity.append(avatar, text);
  container.append(identity, state);
}

function renderPlayers() {
  const opponentColor = viewer.color === 'b' ? 'w' : 'b';
  const selfColor = viewer.color === 'b' ? 'b' : 'w';
  const opponent = game.players[opponentColor];
  renderPlayerStrip(opponentStrip, opponent, false);
  renderPlayerStrip(selfStrip, game.players[selfColor], true);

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

  clockElement.textContent = game.clocks ? '--:--' : 'Sans pendule';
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

function showResult() {
  if (!game || (game.status !== 'finished' && game.status !== 'aborted')) return;
  if (resultShown) return;
  resultShown = true;

  hideOpponentCursor();
  resultEyebrow.textContent = resultEyebrowText(game);
  resultTitle.textContent = resultHeadline(game);
  resultReason.textContent = reasonLabel(game);
  resultOverlay.hidden = false;
  resultOverlay.setAttribute('aria-label', `${resultHeadline(game)}. ${reasonLabel(game)}`);
}

function refreshBoardState() {
  if (!board || !game) return;
  const myTurn = game.status === 'active' && viewer.color && game.turn === viewer.color;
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
        showToast('Connexion interrompue. Le coup n a pas ete envoye.', 'error');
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

  socket.on('game:cursor', receiveCursor);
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