import { io as createClient } from 'socket.io-client';

export function connectSocket(baseUrl, jar, { reconnection = false, extraHeaders = {} } = {}) {
  return new Promise((resolve, reject) => {
    const socket = createClient(baseUrl, {
      transports: ['websocket'],
      extraHeaders: { ...(jar ? { Cookie: jar.header() } : {}), ...extraHeaders },
      reconnection,
      forceNew: true
    });

    const timer = setTimeout(() => {
      socket.close();
      reject(new Error('Delai de connexion socket depasse.'));
    }, 3000);

    socket.once('connect', () => {
      clearTimeout(timer);
      resolve(socket);
    });
    socket.once('connect_error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

export function emitAck(socket, event, payload, timeout = 5000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Ack attendu: ${event}`)), timeout);
    socket.emit(event, payload, (response) => {
      clearTimeout(timer);
      resolve(response);
    });
  });
}

export function waitForSocketEvent(socket, event, predicate = () => true, timeout = 6000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`Evenement attendu: ${event}`));
    }, timeout);

    function handler(payload) {
      if (!predicate(payload)) return;
      clearTimeout(timer);
      socket.off(event, handler);
      resolve(payload);
    }

    socket.on(event, handler);
  });
}

export function waitFor(predicate, timeout = 5000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    function tick() {
      if (predicate()) {
        resolve();
        return;
      }
      if (Date.now() - start > timeout) {
        reject(new Error('Condition non atteinte.'));
        return;
      }
      setTimeout(tick, 20);
    }
    tick();
  });
}
