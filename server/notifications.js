export class NotificationHub {
  constructor() {
    this.emitter = () => {};
  }

  setEmitter(emitter) {
    this.emitter = typeof emitter === 'function' ? emitter : () => {};
  }

  toUser(userId, event, payload) {
    this.emitter(userId, event, payload);
  }
}