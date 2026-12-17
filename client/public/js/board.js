import {
  FILES,
  coordsToSquare,
  isLightSquare,
  normalizeBoardPoint,
  parseFenPlacement,
  pieceAsset,
  pieceLabel,
  squareToCoords
} from './board-geometry.js';

const PROMOTION_OPTIONS = Object.freeze([
  { type: 'q', label: 'Dame' },
  { type: 'r', label: 'Tour' },
  { type: 'b', label: 'Fou' },
  { type: 'n', label: 'Cavalier' }
]);

const PRELOADED_PIECE_IMAGES = ['w', 'b'].flatMap((color) =>
  ['p', 'n', 'b', 'r', 'q', 'k'].map((type) => {
    const image = new Image();
    image.src = pieceAsset(color, type);
    const ready = image.decode?.();
    if (ready && typeof ready.catch === 'function') ready.catch(() => {});
    return image;
  })
);

function createElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function prefersReducedMotion() {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

export class Board {
  constructor(root, options = {}) {
    if (!root) throw new Error('Board: element racine manquant.');

    this.root = root;
    this.options = options;
    this.orientation = options.orientation === 'b' ? 'b' : 'w';
    this.interactive = options.interactive !== false;
    this.motionDuration = options.motionDuration ?? 190;

    this.state = {
      fen: options.fen ?? '8/8/8/8/8/8/8/8 w - - 0 1',
      turn: options.turn ?? this.turnFromFen(options.fen ?? '8/8/8/8/8/8/8/8 w - - 0 1'),
      lastMove: options.lastMove ?? null,
      checkSquare: options.checkSquare ?? null
    };

    this.squareElements = new Map();
    this.pieces = new Map();
    this.selected = null;
    this.targets = new Map();
    this.busy = false;
    this.animationToken = 0;
    this.animationTimer = null;
    this.pendingCommit = null;
    this.drag = null;
    this.promotionOpen = false;
    this.promotionResolve = null;
    this.cursorPosition = null;
    this.destroyed = false;

    this.bound = {
      pointerDown: (event) => this.handlePointerDown(event),
      pointerMove: (event) => this.handlePointerMove(event),
      pointerUp: (event) => this.handlePointerUp(event),
      pointerCancel: (event) => this.handlePointerCancel(event),
      keyDown: (event) => this.handleKeyDown(event)
    };

    this.build();
    this.renderSquares();
    this.bindEvents();
    this.setPosition(this.state.fen, {
      orientation: this.orientation,
      turn: this.state.turn,
      lastMove: this.state.lastMove,
      checkSquare: this.state.checkSquare
    });
  }

  turnFromFen(fen) {
    const parts = String(fen).trim().split(/\s+/);
    return parts[1] === 'b' ? 'b' : 'w';
  }

  build() {
    this.root.classList.add('board-shell');

    this.boardElement = createElement('div', 'board');
    this.boardElement.setAttribute('role', 'grid');
    this.boardElement.setAttribute('aria-label', 'Échiquier');
    this.boardElement.tabIndex = 0;
    this.boardElement.classList.toggle(
      'is-touch',
      navigator.maxTouchPoints > 0 ||
        window.matchMedia('(pointer: coarse)').matches
    );

    this.squaresElement = createElement('div', 'board__squares');
    this.piecesElement = createElement('div', 'board__pieces');
    this.piecesElement.setAttribute('aria-hidden', 'true');

    this.coordsElement = createElement('div', 'board__coords');
    this.coordsElement.setAttribute('aria-hidden', 'true');
    this.ranksElement = createElement('div', 'board__ranks');
    this.filesElement = createElement('div', 'board__files');
    this.coordsElement.append(this.ranksElement, this.filesElement);

    this.cursorElements = new Map();
    for (const color of ['w', 'b']) {
      const cursor = createElement('div', 'board__cursor');
      cursor.setAttribute('aria-hidden', 'true');
      cursor.dataset.color = color;
      const dot = createElement('span', 'board__cursor-dot');
      const label = createElement('span', 'board__cursor-label');
      cursor.append(dot, label);
      cursor.hidden = true;
      this.cursorElements.set(color, { element: cursor, label });
    }

    this.promotionElement = createElement('div', 'board__promotion');
    this.promotionElement.hidden = true;
    this.promotionElement.setAttribute('role', 'dialog');
    this.promotionElement.setAttribute('aria-modal', 'true');
    this.promotionElement.setAttribute('aria-label', 'Choix de la piece de promotion');

    this.promotionBackdrop = createElement('div', 'board__promotion-backdrop');
    this.promotionPanel = createElement('div', 'board__promotion-panel');
    const promotionTitle = createElement('h2', 'board__promotion-title', 'Promotion');
    this.promotionChoices = createElement('div', 'board__promotion-choices');

    for (const option of PROMOTION_OPTIONS) {
      const button = createElement('button', 'promotion-option');
      button.type = 'button';
      button.dataset.promotion = option.type;
      const image = createElement('img', 'promotion-option__image');
      image.alt = '';
      image.draggable = false;
      const label = createElement('span', 'promotion-option__label', option.label);
      button.append(image, label);
      button.addEventListener('click', () => this.closePromotion(option.type));
      this.promotionChoices.append(button);
    }

    this.promotionPanel.append(promotionTitle, this.promotionChoices);
    this.promotionElement.append(this.promotionBackdrop, this.promotionPanel);
    this.promotionBackdrop.addEventListener('click', () => this.closePromotion(null));

    this.boardElement.append(
      this.squaresElement,
      this.piecesElement,
      ...[...this.cursorElements.values()].map((cursor) => cursor.element),
      this.promotionElement
    );
    this.root.replaceChildren(this.boardElement, this.coordsElement);
  }

  bindEvents() {
    this.boardElement.addEventListener('pointerdown', this.bound.pointerDown);
    this.boardElement.addEventListener('pointermove', this.bound.pointerMove);
    this.boardElement.addEventListener('pointerup', this.bound.pointerUp);
    this.boardElement.addEventListener('pointercancel', this.bound.pointerCancel);
    this.boardElement.addEventListener('keydown', this.bound.keyDown);
  }

  renderSquares() {
    this.squaresElement.replaceChildren();
    this.squareElements.clear();
    this.boardElement.dataset.orientation = this.orientation;

    for (let y = 0; y < 8; y += 1) {
      for (let x = 0; x < 8; x += 1) {
        const square = coordsToSquare(x, y, this.orientation);
        const element = createElement(
          'div',
          `board__square ${isLightSquare(square) ? 'is-light' : 'is-dark'}`
        );
        element.dataset.square = square;
        element.setAttribute('role', 'gridcell');
        element.setAttribute('aria-label', square);

        this.squaresElement.append(element);
        this.squareElements.set(square, element);
      }
    }

    this.renderCoordinates();
  }

  renderCoordinates() {
    this.ranksElement.replaceChildren();
    this.filesElement.replaceChildren();

    for (let index = 0; index < 8; index += 1) {
      let rankLabel = null;
      let rankNode = null;
      let fileLabel = null;
      let fileNode = null;

      if (this.orientation === 'w') {
        rankLabel = String(8 - index);
        rankNode = createElement('span', 'board__coord board__coord--outside', rankLabel);
        rankNode.style.left = '0';
        rankNode.style.top = `${(index + 0.5) * 12.5}%`;

        fileLabel = FILES[index];
        fileNode = createElement('span', 'board__coord board__coord--outside', fileLabel);
        fileNode.style.left = `${(index + 0.5) * 12.5}%`;
        fileNode.style.top = '100%';
      } else if (this.orientation === 'b') {
        rankLabel = String(index + 1);
        rankNode = createElement('span', 'board__coord board__coord--outside', rankLabel);
        rankNode.style.left = '0';
        rankNode.style.top = `${(index + 0.5) * 12.5}%`;

        fileLabel = FILES[7 - index];
        fileNode = createElement('span', 'board__coord board__coord--outside', fileLabel);
        fileNode.style.left = `${(index + 0.5) * 12.5}%`;
        fileNode.style.top = '100%';
      } else {
        rankLabel = String(index + 1);
        rankNode = createElement('span', 'board__coord board__coord--outside', rankLabel);
        rankNode.style.left = `${(index + 0.5) * 12.5}%`;
        rankNode.style.top = '0';

        fileLabel = FILES[index];
        fileNode = createElement('span', 'board__coord board__coord--outside', fileLabel);
        fileNode.style.left = '0';
        fileNode.style.top = `${(index + 0.5) * 12.5}%`;
      }

      this.ranksElement.append(rankNode);
      this.filesElement.append(fileNode);
    }
  }

  transformForSquare(square) {
    const { x, y } = squareToCoords(square, this.orientation);
    return `translate(${x * 100}%, ${y * 100}%)`;
  }

  createPieceRecord(piece) {
    const wrapper = createElement('div', 'board__piece');
    wrapper.dataset.square = piece.square;
    wrapper.dataset.color = piece.color;
    wrapper.dataset.type = piece.type;
    wrapper.style.transform = this.transformForSquare(piece.square);

    const image = createElement('img', 'board__piece-img');
    image.src = pieceAsset(piece.color, piece.type);
    image.alt = pieceLabel(piece.color, piece.type);
    image.draggable = false;
    image.loading = 'eager';
    image.decoding = 'async';
    wrapper.append(image);

    return {
      element: wrapper,
      image,
      square: piece.square,
      color: piece.color,
      type: piece.type
    };
  }

  updatePieceRecord(record, piece) {
    record.color = piece.color;
    record.type = piece.type;
    record.square = piece.square;
    record.element.dataset.square = piece.square;
    record.element.dataset.color = piece.color;
    record.element.dataset.type = piece.type;
    record.image.src = pieceAsset(piece.color, piece.type);
    record.image.alt = pieceLabel(piece.color, piece.type);
  }

  renderPieces() {
    let pieces;
    try {
      pieces = parseFenPlacement(this.state.fen);
    } catch {
      for (const record of this.pieces.values()) record.element.remove();
      this.pieces.clear();
      return;
    }

    const target = new Map(pieces.map((piece) => [piece.square, piece]));

    for (const [square, record] of [...this.pieces.entries()]) {
      if (target.has(square)) continue;
      record.element.remove();
      this.pieces.delete(square);
    }

    for (const piece of pieces) {
      let record = this.pieces.get(piece.square);
      if (!record) {
        record = this.createPieceRecord(piece);
        this.piecesElement.append(record.element);
        this.pieces.set(piece.square, record);
        continue;
      }

      if (record.color !== piece.color || record.type !== piece.type) {
        this.updatePieceRecord(record, piece);
      } else {
        record.element.dataset.square = piece.square;
        record.element.style.transform = this.transformForSquare(piece.square);
      }
    }

    for (const record of this.pieces.values()) {
      record.element.style.transform = this.transformForSquare(record.square);
    }
  }

  movePieceRecord(from, to, promotion = null) {
    const record = this.pieces.get(from);
    if (!record) return null;

    this.pieces.delete(from);
    record.square = to;
    record.element.dataset.square = to;
    record.element.classList.remove('is-moving', 'is-dragging');
    record.element.style.transition = '';
    record.element.style.transform = this.transformForSquare(to);

    if (promotion) {
      record.type = promotion;
      record.element.dataset.type = promotion;
      record.image.src = pieceAsset(record.color, promotion);
      record.image.alt = pieceLabel(record.color, promotion);
    }

    this.pieces.set(to, record);
    return record;
  }

  removePieceRecord(square) {
    const record = this.pieces.get(square);
    if (!record) return;
    record.element.remove();
    this.pieces.delete(square);
  }

  castlingRookSquares(move) {
    if (!move.flags?.includes('k') && !move.flags?.includes('q')) return null;
    const rank = move.color === 'w' ? '1' : '8';
    return {
      from: move.flags.includes('k') ? `h${rank}` : `a${rank}`,
      to: move.flags.includes('k') ? `f${rank}` : `d${rank}`
    };
  }

  applyMoveToRecords(move) {
    if (move.captured) {
      const capturedSquare = move.flags?.includes('e')
        ? `${move.to[0]}${move.from[1]}`
        : move.to;
      this.removePieceRecord(capturedSquare);
    }

    this.movePieceRecord(move.from, move.to, move.promotion ?? null);

    const rook = this.castlingRookSquares(move);
    if (rook) this.movePieceRecord(rook.from, rook.to);
  }

  renderHighlights() {
    for (const element of this.squareElements.values()) {
      element.classList.remove(
        'is-selected',
        'is-target',
        'is-capture-target',
        'is-last-move',
        'is-check',
        'is-hover'
      );
    }

    if (this.state.lastMove) {
      this.squareElements.get(this.state.lastMove.from)?.classList.add('is-last-move');
      this.squareElements.get(this.state.lastMove.to)?.classList.add('is-last-move');
    }

    if (this.state.checkSquare) {
      this.squareElements.get(this.state.checkSquare)?.classList.add('is-check');
    }

    if (this.selected) {
      this.squareElements.get(this.selected)?.classList.add('is-selected');
    }

    for (const [target, moves] of this.targets.entries()) {
      const element = this.squareElements.get(target);
      if (!element) continue;
      element.classList.add('is-target');
      const isCapture = Boolean(moves[0]?.captured) || moves.some((move) => move.flags?.includes('e'));
      if (isCapture) element.classList.add('is-capture-target');
    }
  }

  setPosition(fen, options = {}) {
    if (typeof fen !== 'string') return;

    this.finalizeAnimation();
    this.clearSelection();

    if (options.orientation && options.orientation !== this.orientation) {
this.orientation = ['w', 'b', 'left'].includes(options.orientation)
      ? options.orientation
      : 'w';
      this.renderSquares();
    }

    this.state.fen = fen;
    this.state.turn = options.turn ?? this.turnFromFen(fen);
    this.state.lastMove = options.lastMove ?? null;
    this.state.checkSquare = options.checkSquare ?? null;
    this.setBusy(false);
    this.renderPieces();
    this.renderHighlights();
  }

  applyMove(move, fenAfter, options = {}) {
    if (!move || !move.from || !move.to || typeof fenAfter !== 'string') {
      this.setPosition(fenAfter, options);
      return;
    }

    this.finalizeAnimation();

    if (prefersReducedMotion() || this.motionDuration === 0) {
      this.setPosition(fenAfter, {
        ...options,
        lastMove: { from: move.from, to: move.to, color: move.color, san: move.san }
      });
      if (typeof options.onComplete === 'function') options.onComplete();
      return;
    }

    const movingPiece = this.pieces.get(move.from);
    if (!movingPiece) {
      this.setPosition(fenAfter, {
        ...options,
        lastMove: { from: move.from, to: move.to, color: move.color, san: move.san }
      });
      if (typeof options.onComplete === 'function') options.onComplete();
      return;
    }

    this.clearSelection();
    this.setBusy(true);

    const token = ++this.animationToken;
    const movingElement = movingPiece.element;
    const duration = this.motionDuration;

    movingElement.classList.add('is-moving');
    movingElement.style.transition = 'none';
    movingElement.style.transform = this.transformForSquare(move.from);
    void movingElement.offsetWidth;
    movingElement.style.transition = '';
    movingElement.style.transform = this.transformForSquare(move.to);

    this.animateCapturedPiece(move);
    this.animateCastlingRook(move);

    const commit = () => {
      if (this.destroyed || token !== this.animationToken) return;
      this.animationTimer = null;
      this.pendingCommit = null;
      this.state.fen = fenAfter;
      this.state.turn = options.turn ?? (move.color === 'w' ? 'b' : 'w');
      this.state.lastMove = { from: move.from, to: move.to, color: move.color, san: move.san };
      this.state.checkSquare = options.checkSquare ?? null;
      this.applyMoveToRecords(move);
      this.setBusy(false);
      this.renderPieces();
      this.renderHighlights();
      if (typeof options.onComplete === 'function') options.onComplete();
    };

    this.pendingCommit = commit;
    this.animationTimer = setTimeout(commit, duration + 20);
  }

  animateCapturedPiece(move) {
    if (!move.captured) return;
    const capturedSquare = move.flags?.includes('e')
      ? `${move.to[0]}${move.from[1]}`
      : move.to;
    const captured = this.pieces.get(capturedSquare);
    if (!captured) return;
    captured.element.classList.add('is-captured');
  }

  animateCastlingRook(move) {
    const squares = this.castlingRookSquares(move);
    if (!squares) return;

    const rook = this.pieces.get(squares.from);
    if (!rook) return;

    rook.element.classList.add('is-moving');
    rook.element.style.transition = 'none';
    rook.element.style.transform = this.transformForSquare(squares.from);
    void rook.element.offsetWidth;
    rook.element.style.transition = '';
    rook.element.style.transform = this.transformForSquare(squares.to);
  }

  finalizeAnimation() {
    if (this.animationTimer !== null) {
      clearTimeout(this.animationTimer);
      this.animationTimer = null;
    }
    if (this.pendingCommit) {
      const commit = this.pendingCommit;
      this.pendingCommit = null;
      commit();
    }
  }

  getPiece(square) {
    return this.pieces.get(square) ?? null;
  }

  selectSquare(square) {
    if (!this.interactive || this.busy) return;
    const piece = this.getPiece(square);
    if (!piece || piece.color !== this.state.turn) {
      this.clearSelection();
      return;
    }

    let moves;
    try {
      moves = this.options.getLegalMoves?.(square) ?? [];
    } catch (error) {
      this.setBusy(false);
      this.options.onError?.(error);
      return;
    }

    if (!Array.isArray(moves) || moves.length === 0) {
      this.clearSelection();
      return;
    }

    this.selected = square;
    this.targets = new Map();
    for (const move of moves) {
      const existing = this.targets.get(move.to);
      if (existing) existing.push(move);
      else this.targets.set(move.to, [move]);
    }
    this.renderHighlights();
  }

  clearSelection() {
    if (!this.selected && this.targets.size === 0) return;
    this.selected = null;
    this.targets = new Map();
    this.renderHighlights();
  }

  setInteractive(value) {
    this.interactive = Boolean(value);
    this.boardElement.classList.toggle('is-locked', !this.interactive);
    if (!this.interactive) this.clearSelection();
  }

  setBusy(value) {
    this.busy = Boolean(value);
    this.boardElement.classList.toggle('is-busy', this.busy);
    if (this.busy) this.clearSelection();
  }

  setOrientation(orientation) {
    const next = ['w', 'b', 'left'].includes(orientation) ? orientation : 'w';
    if (next === this.orientation) return;
    this.finalizeAnimation();
    this.clearSelection();
    this.orientation = next;
    this.renderSquares();
    this.renderPieces();
    this.renderHighlights();
    this.hideAllCursors();
  }

  handleKeyDown(event) {
    if (event.key === 'Escape') {
      if (this.promotionOpen) {
        this.closePromotion(null);
        return;
      }
      this.clearSelection();
    }
  }

  handlePointerDown(event) {
    if (!this.interactive || this.busy || this.promotionOpen) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;

    const square = this.squareFromPoint(event.clientX, event.clientY);
    if (!square) return;

    try {
      this.boardElement.setPointerCapture(event.pointerId);
    } catch {
      // Certains navigateurs refusent la capture après un événement synthetique.
    }

    const piece = this.getPiece(square);
    const ownPiece = Boolean(piece && piece.color === this.state.turn);
    const isTarget = Boolean(this.selected && this.targets.has(square));
    const wasSelected = this.selected === square;

    this.drag = {
      pointerId: event.pointerId,
      startSquare: square,
      startX: event.clientX,
      startY: event.clientY,
      moved: false,
      piece: ownPiece ? piece : null,
      isTarget,
      wasSelected
    };

    if (ownPiece && this.selected !== square) {
      this.selectSquare(square);
    } else if (!ownPiece && !isTarget) {
      this.clearSelection();
    }
  }

  handlePointerMove(event) {
    if (!this.drag || this.drag.pointerId !== event.pointerId) return;

    if (!this.drag.moved) {
      const distance = Math.hypot(event.clientX - this.drag.startX, event.clientY - this.drag.startY);
      if (distance < 5 || !this.drag.piece) return;
      this.drag.moved = true;
      this.boardElement.classList.add('is-dragging');
      this.drag.piece.element.classList.add('is-dragging');
      this.drag.piece.element.style.transition = 'none';
    }

    if (this.drag.moved) {
      event.preventDefault();
      this.updateDragPosition(event);
    }
  }

  updateDragPosition(event) {
    const rect = this.boardElement.getBoundingClientRect();
    if (rect.width <= 0) return;
    const squareSize = rect.width / 8;
    const x = event.clientX - rect.left - squareSize / 2;
    const y = event.clientY - rect.top - squareSize / 2;
    this.drag.piece.element.style.transform = `translate(${x}px, ${y}px) scale(1.04)`;
  }

  handlePointerUp(event) {
    if (!this.drag || this.drag.pointerId !== event.pointerId) return;
    const drag = this.drag;
    this.drag = null;

    try {
      this.boardElement.releasePointerCapture(event.pointerId);
    } catch {
      // La capture peut déjà être liberee.
    }

    this.boardElement.classList.remove('is-dragging');
    if (drag.piece) {
      drag.piece.element.classList.remove('is-dragging');
      drag.piece.element.style.transition = '';
      drag.piece.element.style.transform = this.transformForSquare(drag.startSquare);
    }

    if (drag.moved) {
      const dropSquare = this.squareFromPoint(event.clientX, event.clientY);
      if (dropSquare && this.selected === drag.startSquare && this.targets.has(dropSquare)) {
        this.attemptMove(drag.startSquare, dropSquare);
        return;
      }
      if (dropSquare !== drag.startSquare) this.clearSelection();
      return;
    }

    if (drag.isTarget && this.selected) {
      this.attemptMove(this.selected, drag.startSquare);
      return;
    }

    if (drag.wasSelected) {
      this.clearSelection();
      return;
    }

    if (!drag.piece) {
      this.clearSelection();
    }
  }

  handlePointerCancel(event) {
    if (!this.drag || this.drag.pointerId !== event.pointerId) return;
    const drag = this.drag;
    this.drag = null;
    this.boardElement.classList.remove('is-dragging');
    if (drag.piece) {
      drag.piece.element.classList.remove('is-dragging');
      drag.piece.element.style.transition = '';
      drag.piece.element.style.transform = this.transformForSquare(drag.startSquare);
    }
  }

  squareFromPoint(clientX, clientY) {
    const rect = this.boardElement.getBoundingClientRect();
    if (
      clientX < rect.left ||
      clientX > rect.right ||
      clientY < rect.top ||
      clientY > rect.bottom
    ) {
      return null;
    }

    const point = normalizeBoardPoint(clientX, clientY, rect);
    const x = Math.min(7, Math.floor(point.x * 8));
    const y = Math.min(7, Math.floor(point.y * 8));
    return coordsToSquare(x, y, this.orientation);
  }

  async attemptMove(from, to) {
    const moves = (this.options.getLegalMoves?.(from) ?? []).filter((move) => move.to === to);
    if (moves.length === 0) {
      this.clearSelection();
      return;
    }

    let promotion = null;
    const requiresPromotion = moves.some((move) => Boolean(move.promotion));
    if (requiresPromotion) {
      const piece = this.getPiece(from);
      promotion = await this.requestPromotion(piece?.color ?? this.state.turn);
      if (!promotion) {
        this.clearSelection();
        return;
      }
    }

    this.setBusy(true);

    try {
      const result = this.options.onMove?.({ from, to, ...(promotion ? { promotion } : {}) });
      if (result && typeof result.then === 'function') {
        result.catch((error) => {
          this.setBusy(false);
          this.options.onError?.(error);
        });
      }
    } catch (error) {
      this.setBusy(false);
      this.options.onError?.(error);
    }
  }

  requestPromotion(color) {
    if (this.promotionOpen) {
      this.closePromotion(null);
    }

    this.promotionOpen = true;
    this.promotionElement.hidden = false;
    this.promotionElement.dataset.color = color;

    for (const button of this.promotionChoices.querySelectorAll('.promotion-option')) {
      const image = button.querySelector('img');
      image.src = pieceAsset(color, button.dataset.promotion);
    }

    const first = this.promotionChoices.querySelector('.promotion-option');
    first?.focus();

    return new Promise((resolve) => {
      this.promotionResolve = resolve;
    });
  }

  closePromotion(type) {
    if (!this.promotionOpen) return;
    this.promotionOpen = false;
    this.promotionElement.hidden = true;
    this.boardElement.focus({ preventScroll: true });
    const resolve = this.promotionResolve;
    this.promotionResolve = null;
    if (resolve) resolve(type);
  }

  setOpponentCursor({ x, y, visible = true, label = '', color = 'w' } = {}) {
    const cursor = this.cursorElements.get(color);
    if (!cursor) return;

    if (!Number.isFinite(x) || !Number.isFinite(y) || !visible) {
      cursor.element.hidden = true;
      return;
    }

    cursor.element.hidden = false;
    cursor.element.style.left = `${Math.min(Math.max(x, 0), 1) * 100}%`;
    cursor.element.style.top = `${Math.min(Math.max(y, 0), 1) * 100}%`;
    if (label && cursor.label.textContent !== label) {
      cursor.label.textContent = label;
    }
    this.cursorPosition = { x, y };
  }

  hideAllCursors() {
    for (const cursor of this.cursorElements.values()) {
      cursor.element.hidden = true;
    }
    this.cursorPosition = null;
  }

  destroy() {
    this.destroyed = true;
    this.finalizeAnimation();
    this.closePromotion(null);
    this.boardElement.removeEventListener('pointerdown', this.bound.pointerDown);
    this.boardElement.removeEventListener('pointermove', this.bound.pointerMove);
    this.boardElement.removeEventListener('pointerup', this.bound.pointerUp);
    this.boardElement.removeEventListener('pointercancel', this.bound.pointerCancel);
    this.boardElement.removeEventListener('keydown', this.bound.keyDown);
    this.boardElement.remove();
    this.coordsElement.remove();
  }
}

export { PROMOTION_OPTIONS };