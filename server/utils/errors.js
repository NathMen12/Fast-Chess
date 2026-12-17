export class AppError extends Error {
  constructor(message, { status = 400, code = 'bad_request', cause, details } = {}) {
    super(message, { cause });
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.exposé = status < 500;
  }
}

export class ChessMoveError extends AppError {
  constructor(message, { status = 422, code = 'illegal_move', cause } = {}) {
    super(message, { status, code, cause });
    this.name = 'ChessMoveError';
  }
}

export class NotFoundError extends AppError {
  constructor(message = 'Ressource introuvable.') {
    super(message, { status: 404, code: 'not_found' });
    this.name = 'NotFoundError';
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = 'Authentification requise.') {
    super(message, { status: 401, code: 'unauthorized' });
    this.name = 'UnauthorizedError';
  }
}

export class ForbiddenError extends AppError {
  constructor(message = 'Accès refusé.') {
    super(message, { status: 403, code: 'forbidden' });
    this.name = 'ForbiddenError';
  }
}

export class ConflictError extends AppError {
  constructor(message = "Conflit avec l'état actuel.", { code = 'conflict', details } = {}) {
    super(message, { status: 409, code, details });
    this.name = 'ConflictError';
  }
}