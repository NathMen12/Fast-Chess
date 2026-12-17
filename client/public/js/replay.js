import { Chess } from '/vendor/chess.js';
import { Board } from './board.js';
import { api } from './api.js';
import { formatDate } from './ui.js';

const gameId = window.location.pathname.split('/').filter(Boolean).pop() ?? '';
const root = document.getElementById('replay-root');
const boardHost = document.getElementById('replay-board');
const errorBox = document.getElementById('replay-error');
const errorText = document.getElementById('replay-error-text');
const title = document.getElementById('replay-title');
const meta = document.getElementById('replay-meta');
const back = document.getElementById('replay-back');
const controls = document.getElementById('replay-controls');
const movesSection = document.getElementById('replay-moves');
const moveList = document.getElementById('replay-move-list');
const counter = document.getElementById('replay-counter');
const playButton = document.getElementById('replay-play');
const speedSelect = document.getElementById('replay-speed');
const whiteBox = document.getElementById('replay-white');
const blackBox = document.getElementById('replay-black');

let game = null;
let positions = [];
let index = 0;
let timer = null;
let board = null;
let lastShown = 0;

const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function stop() {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  playButton.textContent = 'Lecture';
}

function delay() {
  return 1200 / Number(speedSelect.value);
}

function renderPlayer(container, seat, color) {
  container.replaceChildren();
  container.append(
    element('span', 'replay-player__color', color === 'w' ? 'Blancs' : 'Noirs'),
    element('strong', 'replay-player__name', seat?.name ?? 'Joueur'),
    element(
      'span',
      'replay-player__elo',
      seat?.elo === null || seat?.elo === undefined ? 'Sans ELO' : `${seat.elo} ELO`
    )
  );
}

function buildMoveList() {
  moveList.replaceChildren();
  for (let indexPosition = 1; indexPosition < positions.length; indexPosition += 1) {
    const move = positions[indexPosition];
    const button = element(
      'button',
      'replay-move',
      `${Math.ceil(indexPosition / 2)}. ${move.san}`
    );
    button.type = 'button';
    button.dataset.index = String(indexPosition);
    button.addEventListener('click', () => {
      stop();
      show(indexPosition);
    });
    moveList.append(button);
  }
}

function highlightMove() {
  for (const button of moveList.querySelectorAll('.replay-move')) {
    button.classList.toggle('is-current', Number(button.dataset.index) === index);
  }
}

function show(nextIndex, animate = false) {
  if (positions.length === 0) return;
  index = Math.min(positions.length - 1, Math.max(0, nextIndex));
  const position = positions[index];
  const forward = index === lastShown + 1;
  lastShown = index;

  const options = {
    orientation: 'left',
    turn: position.turn,
    lastMove: position.lastMove
  };

  if (animate && forward && position.move && !reduceMotion) {
    board.applyMove(position.move, position.fen, options);
  } else {
    board.setPosition(position.fen, options);
    board.hideAllCursors();
  }

  counter.textContent = `Coup ${index} / ${positions.length - 1}`;
  highlightMove();
}

function step() {
  if (index >= positions.length - 1) {
    stop();
    return;
  }
  show(index + 1, true);
  timer = setTimeout(step, delay());
}

function play() {
  if (timer) {
    stop();
    return;
  }
  if (index >= positions.length - 1) show(0);
  playButton.textContent = 'Pause';
  timer = setTimeout(step, delay());
}

async function init() {
  try {
    const data = await api(`/api/games/${gameId}`);
    game = data.game;

    const chess = new Chess();
    positions = [
      {
        fen: chess.fen(),
        turn: chess.turn(),
        san: null,
        lastMove: null
      }
    ];
    for (const move of game.history) {
      const san = typeof move === 'string' ? move : move?.san;
      if (!san) continue;
      const played = chess.move(san);
      positions.push({
        fen: chess.fen(),
        turn: chess.turn(),
        san,
        move: played,
        lastMove: { from: played.from, to: played.to }
      });
    }

    title.textContent = `${game.players.w.name} vs ${game.players.b.name}`;
    meta.textContent = `${game.groupId ? 'Partie de groupe' : 'Partie'} · ${game.result ?? '*'} · ${game.endedAt ? formatDate(game.endedAt) : 'En cours'}`;
    if (game.groupId) {
      back.href = `/groups/${game.groupId}/history`;
    } else {
      back.href = '/leaderboard';
    }

    renderPlayer(whiteBox, game.players.w, 'w');
    renderPlayer(blackBox, game.players.b, 'b');

    board = new Board(boardHost, {
      interactive: false,
      orientation: 'left',
      fen: positions[0].fen
    });

    root.hidden = false;
    controls.hidden = false;
    movesSection.hidden = positions.length <= 1;
    buildMoveList();
    show(0);

    if (positions.length <= 1) {
      counter.textContent = 'Aucun coup';
      playButton.disabled = true;
    }
  } catch (error) {
    errorBox.hidden = false;
    errorText.textContent = error.message;
    root.hidden = true;
    controls.hidden = true;
  }
}

document.getElementById('replay-first').addEventListener('click', () => {
  stop();
  show(0);
});
document.getElementById('replay-prev').addEventListener('click', () => {
  stop();
  show(index - 1);
});
document.getElementById('replay-next').addEventListener('click', () => {
  stop();
  show(index + 1, true);
});
document.getElementById('replay-last').addEventListener('click', () => {
  stop();
  show(positions.length - 1);
});
playButton.addEventListener('click', play);
speedSelect.addEventListener('change', () => {
  if (timer) {
    stop();
    play();
  }
});

document.addEventListener('keydown', (event) => {
  if (event.target instanceof HTMLSelectElement) return;
  if (event.key === 'ArrowLeft') {
    event.preventDefault();
    stop();
    show(index - 1);
  } else if (event.key === 'ArrowRight') {
    event.preventDefault();
    stop();
    show(index + 1, true);
  } else if (event.key === ' ') {
    event.preventDefault();
    play();
  }
});

void init();