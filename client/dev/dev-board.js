import { Chess } from '/vendor/chess.js';
import { Board } from '/static/js/board.js';

const chess = new Chess();
let orientation = 'w';

const statusElement = document.getElementById('status');
const movesElement = document.getElementById('moves');
const fenElement = document.getElementById('fen');
const flipButton = document.getElementById('flip');
const undoButton = document.getElementById('undo');
const resetButton = document.getElementById('reset');

function findCheckSquare() {
  if (!chess.isCheck()) return null;
  const color = chess.turn();
  for (const row of chess.board()) {
    for (const piece of row) {
      if (piece && piece.type === 'k' && piece.color === color) return piece.square;
    }
  }
  return null;
}

function statusText() {
  if (chess.isCheckmate()) {
    return chess.turn() === 'w' ? 'Échec et mat. Les Noirs gagnent.' : 'Échec et mat. Les Blancs gagnent.';
  }
  if (chess.isStalemate()) return 'Pat. La partie est nulle.';
  if (chess.isInsufficientMaterial()) return 'Materiel insuffisant. La partie est nulle.';
  if (chess.isThreefoldRepetition()) return 'Triple repetition. La partie est nulle.';
  if (chess.isDrawByFiftyMoves()) return 'Regle des cinquante coups. La partie est nulle.';
  if (chess.isDraw()) return 'Partie nulle.';
  if (chess.isCheck()) {
    return chess.turn() === 'w' ? 'Échec. Aux Blancs de jouer.' : 'Échec. Aux Noirs de jouer.';
  }
  if (chess.isGameOver()) return 'Partie terminée.';
  return chess.turn() === 'w' ? 'Aux Blancs de jouer.' : 'Aux Noirs de jouer.';
}

function render() {
  statusElement.textContent = statusText();
  fenElement.textContent = chess.fen();
  movesElement.replaceChildren();

  for (const san of chess.history()) {
    const item = document.createElement('li');
    item.textContent = san;
    movesElement.append(item);
  }

  undoButton.disabled = chess.history().length === 0;
}

const board = new Board(document.getElementById('board'), {
  orientation,
  getLegalMoves: (square) => chess.moves({ square, verbose: true }),
  onMove: ({ from, to, promotion }) => {
    let move;
    try {
      move = chess.move({ from, to, ...(promotion ? { promotion } : {}) });
    } catch (error) {
      statusElement.textContent = `Coup refusé : ${error.message}`;
      board.setBusy(false);
      return;
    }

    if (!move) {
      statusElement.textContent = 'Coup refusé.';
      board.setBusy(false);
      return;
    }

    board.applyMove(move, chess.fen(), {
      turn: chess.turn(),
      checkSquare: findCheckSquare()
    });
    render();
  },
  onError: (error) => {
    statusElement.textContent = `Erreur: ${error.message}`;
  }
});

board.setPosition(chess.fen(), {
  orientation,
  turn: chess.turn(),
  checkSquare: findCheckSquare()
});
render();

flipButton.addEventListener('click', () => {
  orientation = orientation === 'w' ? 'b' : 'w';
  board.setOrientation(orientation);
});

undoButton.addEventListener('click', () => {
  if (!chess.undo()) return;
  board.setPosition(chess.fen(), {
    turn: chess.turn(),
    checkSquare: findCheckSquare(),
    lastMove: chess.history({ verbose: true }).at(-1) ?? null
  });
  render();
});

resetButton.addEventListener('click', () => {
  chess.reset();
  board.setPosition(chess.fen(), {
    turn: chess.turn(),
    checkSquare: null,
    lastMove: null
  });
  render();
});