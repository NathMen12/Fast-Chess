import { Chess } from 'chess.js';
import { AppError, ChessMoveError } from '../utils/errors.js';

const PROMOTION_PIECES = new Set(['q', 'r', 'b', 'n']);
const SQUARE_PATTERN = /^[a-h][1-8]$/;
const VALID_RESULTS = new Set(['1-0', '0-1', '1/2-1/2', '*']);

function publicMove(move) {
  return {
    san: move.san,
    lan: move.lan,
    from: move.from,
    to: move.to,
    piece: move.piece,
    color: move.color,
    captured: move.captured ?? null,
    promotion: move.promotion ?? null,
    flags: move.flags
  };
}

export class ChessGame {
  constructor({ fen, pgn, headers } = {}) {
    this.chess = new Chess();

    if (pgn) {
      this.loadPgn(pgn);
    } else if (fen) {
      this.loadFen(fen);
    }

    if (headers) {
      this.setHeaders(headers);
    }
  }

  loadFen(fen) {
    try {
      this.chess.load(fen);
    } catch (error) {
      throw new AppError('Position FEN invalide.', {
        status: 422,
        code: 'invalid_fen',
        cause: error
      });
    }
    return this.fen();
  }

  loadPgn(pgn) {
    try {
      this.chess.loadPgn(pgn);
    } catch (error) {
      throw new AppError('Partie PGN invalide.', {
        status: 422,
        code: 'invalid_pgn',
        cause: error
      });
    }
    return this.fen();
  }

  setHeaders(headers) {
    for (const [key, value] of Object.entries(headers)) {
      if (value === undefined || value === null) continue;
      this.chess.setHeader(key, String(value));
    }
  }

  getHeaders() {
    return this.chess.getHeaders();
  }

  setResult(result) {
    if (!VALID_RESULTS.has(result)) {
      throw new AppError(`Resultat invalide: ${result}`, {
        status: 500,
        code: 'invalid_result'
      });
    }
    this.chess.setHeader('Result', result);
  }

  fen() {
    return this.chess.fen();
  }

  pgn() {
    return this.chess.pgn();
  }

  turn() {
    return this.chess.turn();
  }

  moveNumber() {
    return this.chess.moveNumber();
  }

  isGameOver() {
    return this.chess.isGameOver();
  }

  isCheck() {
    return this.chess.isCheck();
  }

  history() {
    return this.chess.history({ verbose: true }).map(publicMove);
  }

  legalMoves(square) {
    const moves = this.chess.moves({
      ...(square ? { square } : {}),
      verbose: true
    });
    return moves.map(publicMove);
  }

  getCheckSquare() {
    if (!this.chess.isCheck()) return null;

    const color = this.chess.turn();
    for (const row of this.chess.board()) {
      for (const piece of row) {
        if (piece && piece.type === 'k' && piece.color === color) {
          return piece.square;
        }
      }
    }
    return null;
  }

  getResult() {
    if (!this.chess.isGameOver()) {
      return { result: '*', winner: null, reason: null };
    }

    if (this.chess.isCheckmate()) {
      const winner = this.chess.turn() === 'w' ? 'b' : 'w';
      return {
        result: winner === 'w' ? '1-0' : '0-1',
        winner,
        reason: 'checkmate'
      };
    }

    if (this.chess.isStalemate()) {
      return { result: '1/2-1/2', winner: null, reason: 'stalemate' };
    }

    if (this.chess.isInsufficientMaterial()) {
      return { result: '1/2-1/2', winner: null, reason: 'insufficient_material' };
    }

    if (this.chess.isThreefoldRepetition()) {
      return { result: '1/2-1/2', winner: null, reason: 'threefold_repetition' };
    }

    if (this.chess.isDrawByFiftyMoves()) {
      return { result: '1/2-1/2', winner: null, reason: 'fifty_moves' };
    }

    if (this.chess.isDraw()) {
      return { result: '1/2-1/2', winner: null, reason: 'draw' };
    }

    return { result: '*', winner: null, reason: null };
  }

  validatePromotion(from, to, promotion) {
    const piece = this.chess.get(from);
    if (!piece || piece.type !== 'p') {
      if (promotion) {
        throw new ChessMoveError('Une promotion nest possible que pour un pion.', {
          code: 'unexpected_promotion'
        });
      }
      return;
    }

    const targetRank = Number(to[1]);
    const isPromotionRank =
      (piece.color === 'w' && targetRank === 8) || (piece.color === 'b' && targetRank === 1);

    if (isPromotionRank && !promotion) {
      throw new ChessMoveError('Une promotion est requise pour ce coup.', {
        code: 'promotion_required'
      });
    }

    if (promotion && !PROMOTION_PIECES.has(promotion)) {
      throw new ChessMoveError('Piece de promotion invalide.', {
        code: 'invalid_promotion'
      });
    }
  }

  applyMove({ from, to, promotion } = {}) {
    if (typeof from !== 'string' || typeof to !== 'string' || !SQUARE_PATTERN.test(from) || !SQUARE_PATTERN.test(to)) {
      throw new ChessMoveError('Coordonnees de coup invalides.', {
        code: 'invalid_move_format'
      });
    }

    if (from === to) {
      throw new ChessMoveError("La case de départ et la case d'arrivée sont identiques.", {
        code: 'invalid_move_format'
      });
    }

    if (this.chess.isGameOver()) {
      throw new ChessMoveError('La partie est terminée.', {
        status: 409,
        code: 'game_over'
      });
    }

    this.validatePromotion(from, to, promotion);

    let move;
    try {
      move = this.chess.move({
        from,
        to,
        ...(promotion ? { promotion } : {})
      });
    } catch (error) {
      throw new ChessMoveError('Coup illégal.', { cause: error });
    }

    if (!move) {
      throw new ChessMoveError('Coup illégal.');
    }

    return {
      ...publicMove(move),
      fen: this.fen(),
      turn: this.turn(),
      inCheck: this.isCheck(),
      checkSquare: this.getCheckSquare(),
      isGameOver: this.isGameOver(),
      result: this.getResult()
    };
  }

  snapshot() {
    return {
      fen: this.fen(),
      pgn: this.pgn(),
      turn: this.turn(),
      moveNumber: this.moveNumber(),
      headers: this.getHeaders(),
      lastMove: this.history().at(-1) ?? null,
      history: this.history(),
      inCheck: this.isCheck(),
      checkSquare: this.getCheckSquare(),
      isCheckmate: this.chess.isCheckmate(),
      isStalemate: this.chess.isStalemate(),
      isDraw: this.chess.isDraw(),
      isInsufficientMaterial: this.chess.isInsufficientMaterial(),
      isThreefoldRepetition: this.chess.isThreefoldRepetition(),
      isDrawByFiftyMoves: this.chess.isDrawByFiftyMoves(),
      isGameOver: this.isGameOver(),
      result: this.getResult()
    };
  }
}