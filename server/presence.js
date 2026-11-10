export class Presence {
  constructor() {
    this.sockets = new Map();
  }

  add(userId, socketId) {
    const key = String(userId);
    let sockets = this.sockets.get(key);
    const wasOffline = !sockets || sockets.size === 0;
    if (!sockets) {
      sockets = new Set();
      this.sockets.set(key, sockets);
    }
    sockets.add(socketId);
    return wasOffline;
  }

  remove(userId, socketId) {
    const key = String(userId);
    const sockets = this.sockets.get(key);
    if (!sockets) return false;

    sockets.delete(socketId);
    if (sockets.size > 0) return false;

    this.sockets.delete(key);
    return true;
  }

  isOnline(userId) {
    return (this.sockets.get(String(userId))?.size ?? 0) > 0;
  }

  onlineUserIds() {
    return [...this.sockets.keys()].map((id) => Number(id));
  }
}