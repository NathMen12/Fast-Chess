export class NotificationHub {
  constructor() {
    this.emitter = () => {};
    this.sessionController = null;
  }

  setEmitter(emitter) {
    this.emitter = typeof emitter === 'function' ? emitter : () => {};
  }

  setSessionController(controller) {
    this.sessionController = controller ?? null;
  }

  toUser(userId, event, payload) {
    this.emitter(userId, event, payload);
  }

  disconnectUser(userId, event, payload) {
    this.sessionController?.disconnectUser?.(userId, event, payload);
  }

  evictUserFromGame(userId, gameId) {
    this.sessionController?.evictUserFromGame?.(userId, gameId);
  }

  evictGame(gameId) {
    this.sessionController?.evictGame?.(gameId);
  }
}