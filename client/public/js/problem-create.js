import { Chess } from '/vendor/chess.js';
import { Board } from './board.js';
import { api, loginUrlForCurrentPage } from './api.js';
import { FILES, isLightSquare, pieceAsset } from './board-geometry.js';
import {
  clearFormMessage,
  setButtonBusy,
  setFormMessage,
  showToast
} from './ui.js';

const editorHost = document.getElementById('problem-editor-board');
const solutionHost = document.getElementById('problem-solution-board');
const message = document.getElementById('problem-create-message');
const titleInput = document.getElementById('problem-title-input');
const levelInput = document.getElementById('problem-level-input');
const themeInput = document.getElementById('problem-theme-input');
const groupInput = document.getElementById('problem-group-input');
const fenInput = document.getElementById('problem-fen-input');
const castlingInput = document.getElementById('problem-castling-input');
const turnInput = document.getElementById('problem-turn-input');
const clearBoardButton = document.getElementById('problem-clear-board');
const startPositionButton = document.getElementById('problem-start-position');
const publishButton = document.getElementById('problem-publish');
const undoButton = document.getElementById('problem-undo-move');
const clearSolutionButton = document.getElementById('problem-clear-solution');
const solutionPrompt = document.getElementById('problem-solution-prompt');
const solutionTurn = document.getElementById('problem-solution-turn');
const solutionCount = document.getElementById('problem-solution-count');
const solutionObjective = document.getElementById('problem-solution-objective');
const solutionList = document.getElementById('problem-solution-list');
const createForm = document.getElementById('problem-create-form');
const shareBox = document.getElementById('problem-share-box');
const shareLink = document.getElementById('problem-share-link');
const nextSolutionButton = document.getElementById('problem-step-next-solution');
const nextInfoButton = document.getElementById('problem-step-next-info');
const backPositionButton = document.getElementById('problem-step-back-position');
const backSolutionButton = document.getElementById('problem-step-back-solution');
const publishSummary = document.getElementById('problem-publish-summary');
const stepSections = [...document.querySelectorAll('.editor-step')];
const stepIndicators = [...document.querySelectorAll('[data-step-indicator]')];
const toolButtons = [...document.querySelectorAll('[data-tool]')];
const pieceButtons = [...document.querySelectorAll('[data-piece]')];

let selectedTool = 'move';
let moveSource = null;
let editorPieces = new Map();
let solutionChess = null;
let solutionBoard = null;
let solutionMoves = [];
let currentStep = 'position';

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function initialPieces() {
  const rows = [
    ['r', 'n', 'b', 'q', 'k', 'b', 'n', 'r'],
    ['p', 'p', 'p', 'p', 'p', 'p', 'p', 'p'],
    [],
    [],
    [],
    [],
    ['P', 'P', 'P', 'P', 'P', 'P', 'P', 'P'],
    ['R', 'N', 'B', 'Q', 'K', 'B', 'N', 'R']
  ];
  const map = new Map();
  rows.forEach((row, rowIndex) => {
    const rank = 8 - rowIndex;
    row.forEach((piece, fileIndex) => {
      map.set(`${FILES[fileIndex]}${rank}`, piece);
    });
  });
  return map;
}

function placementFromPieces(pieces) {
  const rows = [];
  for (let rank = 8; rank >= 1; rank -= 1) {
    let row = '';
    let empty = 0;
    for (const file of FILES) {
      const piece = pieces.get(`${file}${rank}`);
      if (!piece) {
        empty += 1;
        continue;
      }
      if (empty > 0) {
        row += String(empty);
        empty = 0;
      }
      row += piece;
    }
    if (empty > 0) row += String(empty);
    rows.push(row);
  }
  return rows.join('/');
}

function normalizeCastling(value) {
  const raw = String(value ?? '-').trim().replace(/\s+/g, '');
  if (!raw || raw === '-') return '-';
  const allowed = ['K', 'Q', 'k', 'q'];
  const unique = [...new Set(raw.split('').filter((character) => allowed.includes(character)))];
  unique.sort((a, b) => allowed.indexOf(a) - allowed.indexOf(b));
  return unique.join('') || '-';
}

function fenTurn(fen) {
  return String(fen).trim().split(/\s+/)[1] === 'b' ? 'b' : 'w';
}

function currentFen() {
  const turn = turnInput.value === 'b' ? 'b' : 'w';
  const castling = normalizeCastling(castlingInput.value);
  return `${placementFromPieces(editorPieces)} ${turn} ${castling} - 0 1`;
}

function syncFen() {
  const fen = currentFen();
  fenInput.value = fen;
  return fen;
}

function updateToolButtons() {
  for (const button of toolButtons) {
    button.classList.toggle('is-active', button.dataset.tool === selectedTool);
  }
  for (const button of pieceButtons) {
    button.classList.toggle('is-active', button.dataset.piece === selectedTool);
  }
}

function setTool(tool) {
  selectedTool = tool;
  moveSource = null;
  updateToolButtons();
  renderEditor();
}

function renderEditor() {
  const fen = syncFen();
  editorHost.replaceChildren();
  const grid = element('div', 'editor-board');
  grid.setAttribute('role', 'grid');
  grid.setAttribute('aria-label', 'Plateau d’édition');

  for (let rank = 8; rank >= 1; rank -= 1) {
    for (const file of FILES) {
      const square = `${file}${rank}`;
      const classes = ['editor-square', isLightSquare(square) ? 'is-light' : 'is-dark'];
      if (moveSource === square) classes.push('is-selected');
      const button = element('button', classes.join(' '));
      button.type = 'button';
      button.dataset.square = square;
      button.setAttribute('aria-label', `Case ${square}`);

      const piece = editorPieces.get(square);
      if (piece) {
        const image = element('img');
        image.src = pieceAsset(piece === piece.toUpperCase() ? 'w' : 'b', piece.toLowerCase());
        image.alt = '';
        image.draggable = false;
        button.append(image);
      }

      const coord = element('span', 'editor-square__coord', square);
      button.append(coord);
      button.addEventListener('click', () => handleSquareClick(square));
      grid.append(button);
    }
  }

  editorHost.append(grid);
  fenInput.value = fen;
}

function updateAfterPositionChange() {
  syncFen();
  invalidateSolution();
  renderEditor();
}

function toolToFenPiece(tool) {
  if (!tool || tool === 'move' || tool === 'erase') return null;
  const color = tool[0] === 'w' ? 'w' : 'b';
  const type = tool.slice(1).toLowerCase();
  if (!['k', 'q', 'r', 'b', 'n', 'p'].includes(type)) return null;
  return color === 'w' ? type.toUpperCase() : type;
}

function handleSquareClick(square) {
  if (selectedTool === 'erase') {
    if (editorPieces.has(square)) {
      editorPieces.delete(square);
      moveSource = null;
      updateAfterPositionChange();
    }
    return;
  }

  if (selectedTool === 'move') {
    if (moveSource) {
      const source = moveSource;
      moveSource = null;
      if (source !== square) {
        const piece = editorPieces.get(source);
        if (piece) {
          editorPieces.delete(source);
          editorPieces.set(square, piece);
          updateAfterPositionChange();
          return;
        }
      }
      renderEditor();
      return;
    }
    if (editorPieces.has(square)) {
      moveSource = square;
      renderEditor();
    }
    return;
  }

  const piece = toolToFenPiece(selectedTool);
  if (!piece) return;
  editorPieces.set(square, piece);
  moveSource = null;
  updateAfterPositionChange();
}

function invalidateSolution() {
  solutionMoves = [];
  solutionChess = null;
  if (solutionBoard) {
    solutionBoard.destroy();
    solutionBoard = null;
  }
  solutionHost.replaceChildren();
  renderSolution();
}

function resetSolutionBoard() {
  const fen = syncFen();
  let chess;
  try {
    chess = new Chess(fen);
  } catch {
    setFormMessage(message, 'La position n’est pas valide. Vérifiez qu’il y a bien un roi blanc et un roi noir.', 'error');
    return false;
  }

  solutionChess = chess;
  solutionMoves = [];
  solutionBoard?.destroy();
  solutionBoard = null;
  solutionHost.replaceChildren();

  const turn = fenTurn(fen);
  solutionBoard = new Board(solutionHost, {
    orientation: turn === 'b' ? 'b' : 'w',
    interactive: true,
    fen,
    turn,
    getLegalMoves: (square) => solutionChess.moves({ square, verbose: true }),
    onMove: (move) => {
      try {
        const played = solutionChess.move({
          from: move.from,
          to: move.to,
          ...(move.promotion ? { promotion: move.promotion } : {})
        });
        solutionMoves.push({
          from: played.from,
          to: played.to,
          promotion: played.promotion ?? null,
          san: played.san,
          uci: `${played.from}${played.to}${played.promotion ?? ''}`
        });
        solutionBoard.setPosition(solutionChess.fen(), {
          orientation: turn === 'b' ? 'b' : 'w',
          turn: solutionChess.turn(),
          lastMove: { from: played.from, to: played.to },
          checkSquare: solutionChess.isCheck() ? solutionChess.getCheckSquare?.() ?? null : null
        });
        renderSolution();
      } catch (error) {
        setFormMessage(message, error.message, 'error');
        solutionBoard?.setBusy(false);
      }
    },
    onError: (error) => setFormMessage(message, error.message, 'error')
  });

  solutionBoard.hideAllCursors();
  renderSolution();
  return true;
}

function renderSolution() {
  if (!solutionChess) {
    solutionPrompt.textContent = 'Coup 1 : votre coup';
    solutionTurn.textContent = 'Position à valider';
    solutionCount.textContent = '0 coup';
    solutionObjective.hidden = true;
    solutionObjective.textContent = '';
    solutionList.replaceChildren(element('li', '', 'Aucun coup enregistré pour le moment.'));
    nextInfoButton.disabled = true;
    return;
  }

  const playerToMove = solutionMoves.length % 2 === 0;
  const moveNumber = Math.floor(solutionMoves.length / 2) + 1;
  solutionPrompt.textContent = playerToMove
    ? `Coup ${moveNumber} : votre coup`
    : `Coup ${moveNumber} : réponse de l’adversaire`;
  solutionTurn.textContent = solutionChess.turn() === 'b' ? 'Trait aux Noirs' : 'Trait aux Blancs';
  const playerMoves = Math.ceil(solutionMoves.length / 2);
  solutionCount.textContent = `${playerMoves} coup${playerMoves > 1 ? 's' : ''}`;

  solutionList.replaceChildren();
  if (solutionMoves.length === 0) {
    solutionList.append(element('li', '', 'Aucun coup enregistré pour le moment.'));
  } else {
    solutionMoves.forEach((move, index) => {
      const number = Math.floor(index / 2) + 1;
      const prefix = index % 2 === 0 ? `${number}.` : `${number}...`;
      const owner = index % 2 === 0 ? 'Votre coup' : 'Adversaire';
      solutionList.append(element('li', '', `${prefix} ${move.san} (${owner})`));
    });
  }

  const initialTurn = fenTurn(syncFen());
  const lastMover = solutionChess.turn() === 'w' ? 'b' : 'w';
  let objectiveText = '';
  let warning = false;
  let blocked = solutionMoves.length === 0;

  if (solutionMoves.length > 0) {
    if (solutionChess.isCheckmate()) {
      if (lastMover === initialTurn) {
        const mateIn = Math.ceil(solutionMoves.length / 2);
        objectiveText = `Objectif détecté : Mat en ${mateIn} coup${mateIn > 1 ? 's' : ''}.`;
      } else {
        objectiveText = 'Attention : l’adversaire donne mat. La solution doit se terminer par votre coup.';
        warning = true;
        blocked = true;
      }
    } else if (solutionChess.isStalemate?.() || solutionChess.isDraw?.()) {
      objectiveText = 'Position nulle : vérifiez la solution.';
      warning = true;
    } else {
      objectiveText = 'Continuez la suite jusqu’au mat ou au gain décisif.';
    }
  }

  solutionObjective.textContent = objectiveText;
  solutionObjective.hidden = !objectiveText;
  solutionObjective.classList.toggle('is-warning', warning);
  nextInfoButton.disabled = blocked;

  if (currentStep === 'info') renderPublishSummary();
}

function renderPublishSummary() {
  publishSummary.replaceChildren();
  publishSummary.append(element('h3', '', 'Récapitulatif'));
  const fen = syncFen();
  const turnLabel = fenTurn(fen) === 'b' ? 'Aux Noirs' : 'Aux Blancs';
  const playerMoves = Math.ceil(solutionMoves.length / 2);
  publishSummary.append(
    element('p', 'hint', `Trait : ${turnLabel} · ${playerMoves} coup${playerMoves > 1 ? 's' : ''} dans la solution.`)
  );
  const list = element('ol', 'problem-solution-list');
  solutionMoves.forEach((move, index) => {
    const number = Math.floor(index / 2) + 1;
    const prefix = index % 2 === 0 ? `${number}.` : `${number}...`;
    const owner = index % 2 === 0 ? 'Vous' : 'Adversaire';
    list.append(element('li', '', `${prefix} ${move.san} (${owner})`));
  });
  publishSummary.append(list);
}

function setStep(step) {
  currentStep = step;
  for (const section of stepSections) {
    section.hidden = section.dataset.step !== step;
  }
  const order = ['position', 'solution', 'info'];
  const currentIndex = order.indexOf(step);
  for (const indicator of stepIndicators) {
    const index = order.indexOf(indicator.dataset.stepIndicator);
    indicator.classList.toggle('is-current', index === currentIndex);
    indicator.classList.toggle('is-done', index < currentIndex);
  }
}

function goToSolution() {
  clearFormMessage(message);
  const needsBoard = !solutionBoard || !solutionChess;
  setStep('solution');
  if (needsBoard && !resetSolutionBoard()) {
    setStep('position');
    return;
  }
  renderSolution();
}

function goToInfo() {
  clearFormMessage(message);
  if (solutionMoves.length === 0) {
    setFormMessage(message, 'Jouez au moins le premier coup de la solution.', 'error');
    return;
  }
  setStep('info');
  renderPublishSummary();
}

createForm.addEventListener('submit', (event) => event.preventDefault());

for (const button of toolButtons) {
  button.addEventListener('click', () => setTool(button.dataset.tool ?? 'move'));
}

for (const button of pieceButtons) {
  button.addEventListener('click', () => setTool(button.dataset.piece ?? 'move'));
}

clearBoardButton.addEventListener('click', () => {
  editorPieces = new Map();
  castlingInput.value = '-';
  moveSource = null;
  updateAfterPositionChange();
});

startPositionButton.addEventListener('click', () => {
  editorPieces = initialPieces();
  castlingInput.value = 'KQkq';
  moveSource = null;
  updateAfterPositionChange();
});

turnInput.addEventListener('change', () => {
  syncFen();
  invalidateSolution();
});

castlingInput.addEventListener('input', () => {
  syncFen();
  invalidateSolution();
});

nextSolutionButton.addEventListener('click', goToSolution);
nextInfoButton.addEventListener('click', goToInfo);
backPositionButton.addEventListener('click', () => {
  clearFormMessage(message);
  setStep('position');
});
backSolutionButton.addEventListener('click', () => {
  clearFormMessage(message);
  setStep('solution');
  renderSolution();
});

undoButton.addEventListener('click', () => {
  if (!solutionChess || solutionMoves.length === 0) return;
  solutionChess.undo();
  solutionMoves.pop();
  const turn = fenTurn(syncFen());
  solutionBoard?.setPosition(solutionChess.fen(), {
    orientation: turn === 'b' ? 'b' : 'w',
    turn: solutionChess.turn()
  });
  renderSolution();
});

clearSolutionButton.addEventListener('click', () => {
  resetSolutionBoard();
});

publishButton.addEventListener('click', async () => {
  clearFormMessage(message);
  shareBox.hidden = true;

  const fen = syncFen();
  const title = titleInput.value.trim();
  const level = levelInput.value;
  const theme = themeInput.value.trim();
  const groupId = groupInput.value || null;

  const invalid = (text) => setFormMessage(message, text, 'error');
  if (title.length < 2) {
    invalid('Le titre doit contenir au moins 2 caractères.');
    titleInput.focus();
    return;
  }
  if (solutionMoves.length === 0) {
    invalid('Jouez au moins le coup gagnant sur le plateau de solution.');
    return;
  }

  setButtonBusy(publishButton, true, 'Publication...');

  try {
    const data = await api('/api/puzzles', {
      method: 'POST',
      body: {
        title,
        fen,
        level,
        theme: theme || null,
        groupId,
        solution: solutionMoves.map((move) => move.uci)
      }
    });

    const url = data.puzzle.shareToken
      ? `${window.location.origin}/p/${encodeURIComponent(data.puzzle.shareToken)}`
      : `${window.location.origin}/problems/${encodeURIComponent(data.puzzle.id)}`;
    shareLink.href = url;
    shareLink.textContent = url;
    shareBox.hidden = false;
    showToast('Problème publié.', 'success');
  } catch (error) {
    if (error.status === 401) {
      window.location.assign(loginUrlForCurrentPage());
      return;
    }
    setFormMessage(message, error.message, 'error');
  } finally {
    setButtonBusy(publishButton, false);
  }
});

async function loadGroups() {
  try {
    const me = await api('/api/auth/me');
    if (!me?.user) {
      window.location.assign(loginUrlForCurrentPage());
      return;
    }

    const data = await api('/api/groups');
    for (const group of data.groups ?? []) {
      const option = element('option', '', group.name);
      option.value = group.id;
      groupInput.append(option);
    }

    const requestedGroup = new URLSearchParams(window.location.search).get('groupId');
    if (requestedGroup) groupInput.value = requestedGroup;
  } catch (error) {
    if (error.status === 401) {
      window.location.assign(loginUrlForCurrentPage());
      return;
    }
    setFormMessage(message, error.message, 'error');
  }
}

editorPieces = initialPieces();
updateToolButtons();
renderEditor();
renderSolution();
setStep('position');
void loadGroups();
