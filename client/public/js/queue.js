import { io } from '/socket.io/socket.io.esm.min.js';

export function createQueueClient({
  mode,
  onMatched,
  onStatus,
  onError,
  onDisconnect
}) {
  let socket = null;
  let searching = false;
  let closed = false;

  function ensureSocket() {
    if (socket) return;

    socket = io({ withCredentials: true });

    socket.on('connect', () => {
      if (closed) return;
      if (searching) emitJoin();
    });

    socket.on('disconnect', () => {
      if (closed) return;
      if (!searching) return;
      searching = false;
      onDisconnect?.();
    });

    socket.on('connect_error', () => {
      if (closed) return;
      if (!searching) return;
      searching = false;
      onDisconnect?.();
    });

    socket.on('queue:joined', (status) => {
      if (!searching) return;
      onStatus?.(status);
    });

    socket.on('queue:status', (status) => {
      if (!searching) return;
      onStatus?.(status);
    });

    socket.on('queue:error', (error) => {
      if (!searching) return;
      searching = false;
      onError?.(error);
    });

    socket.on('queue:matched', (payload) => {
      if (closed) return;
      if (!searching) return;
      searching = false;
      onMatched?.(payload);
    });

    socket.on('session:expired', () => {
      if (closed) return;
      searching = false;
      window.location.assign('/login');
    });
  }

  function emitJoin() {
    socket.emit('queue:join', { mode }, (ack) => {
      if (!ack?.ok) {
        searching = false;
        onError?.(ack ?? { message: 'Impossible de rejoindre la file.' });
        return;
      }
      onStatus?.(ack.status);
    });
  }

  function start() {
    if (searching || closed) return;
    searching = true;
    ensureSocket();
    if (socket.connected) emitJoin();
  }

  function leave() {
    if (!socket) return;
    searching = false;
    socket.emit('queue:leave', { mode });
  }

  function close() {
    closed = true;
    searching = false;
    if (!socket) return;
    socket.emit('queue:leave', { mode });
    socket.disconnect();
    socket = null;
  }

  return {
    start,
    leave,
    close,
    get searching() {
      return searching;
    }
  };
}