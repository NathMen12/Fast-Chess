import { api, loginUrlForCurrentPage } from './api.js';
import { createQueueClient } from './queue.js';
import { setFormMessage } from './ui.js';

const eloElement = document.getElementById('ranked-elo');
const startButton = document.getElementById('queue-start');
const cancelButton = document.getElementById('queue-cancel');
const panel = document.getElementById('queue-panel');
const textElement = document.getElementById('queue-text');
const metaElement = document.getElementById('queue-meta');
const messageElement = document.getElementById('queue-message');

let startedAt = 0;
let range = null;
let elapsedTimer = null;

function formatDuration(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

function showError(message, error) {
  if (error?.status === 401) {
    window.location.assign(loginUrlForCurrentPage());
    return;
  }
  setFormMessage(messageElement, message, 'error');
}

function clearError() {
  messageElement.textContent = '';
  messageElement.hidden = true;
}

function setSearching(searching) {
  startButton.hidden = searching;
  cancelButton.hidden = !searching;
  panel.hidden = !searching;
  startButton.disabled = searching;
  cancelButton.disabled = false;

  if (searching) {
    clearError();
    startedAt = Date.now();
    range = null;
    textElement.textContent = 'Recherche en cours...';
    metaElement.textContent = '';
    elapsedTimer = setInterval(updateElapsed, 250);
  } else if (elapsedTimer) {
    clearInterval(elapsedTimer);
    elapsedTimer = null;
  }
}

function updateElapsed() {
  if (!startedAt) return;
  const elapsed = Date.now() - startedAt;
  const rangeText = range === null ? 'tolérance en cours de calcul' : `tolérance ±${range} ELO`;
  metaElement.textContent = `${formatDuration(elapsed)} · ${rangeText}`;
}

const queue = createQueueClient({
  mode: 'ranked',
  onMatched(payload) {
    setSearching(false);
    textElement.textContent = 'Adversaire trouvé. Ouverture de la partie...';
    window.location.assign(payload.url ?? `/game/${payload.gameId}`);
  },
  onStatus(status) {
    if (typeof status.range === 'number') range = status.range;
    if (status.elapsedMs !== undefined) {
      const elapsed = status.elapsedMs;
      const rangeText = status.range === null ? '' : ` · tolérance ±${status.range} ELO`;
      metaElement.textContent = `${formatDuration(elapsed)}${rangeText}`;
    }
    textElement.textContent = 'Recherche en cours...';
  },
  onError(error) {
    setSearching(false);
    showError(error.message ?? 'La recherche a échoué.', error);
  },
  onDisconnect() {
    setSearching(false);
    showError('Connexion interrompue. Relancez la recherche.');
  }
});

startButton.addEventListener('click', () => {
  clearError();
  setSearching(true);
  queue.start();
});

cancelButton.addEventListener('click', () => {
  queue.leave();
  setSearching(false);
  clearError();
});

window.addEventListener('pagehide', () => {
  queue.close();
});

async function init() {
  try {
    const session = await api('/api/auth/me');
    if (!session.user) {
      window.location.assign(loginUrlForCurrentPage());
      return;
    }
    eloElement.textContent = String(session.user.elo);
    document.title = `Partie classée (${session.user.elo} ELO) - Fast Chess`;
  } catch (error) {
    showError(error.message, error);
  }
}

void init();