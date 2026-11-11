import { api, loginUrlForCurrentPage } from './api.js';
import { createQueueClient } from './queue.js';
import { setFormMessage } from './ui.js';

const humanStart = document.getElementById('human-queue-start');
const humanCancel = document.getElementById('human-queue-cancel');
const humanPanel = document.getElementById('human-queue-panel');
const humanText = document.getElementById('human-queue-text');
const humanMeta = document.getElementById('human-queue-meta');
const humanMessage = document.getElementById('human-queue-message');

let humanStartedAt = 0;
let humanTimer = null;

function formatQueueDuration(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

function setHumanSearching(searching) {
  humanStart.hidden = searching;
  humanCancel.hidden = !searching;
  humanPanel.hidden = !searching;
  humanMessage.hidden = true;

  if (searching) {
    humanStartedAt = Date.now();
    humanText.textContent = 'Recherche en cours...';
    humanMeta.textContent = '0:00';
    if (humanTimer) clearInterval(humanTimer);
    humanTimer = setInterval(() => {
      humanMeta.textContent = formatQueueDuration(Date.now() - humanStartedAt);
    }, 250);
  } else if (humanTimer) {
    clearInterval(humanTimer);
    humanTimer = null;
  }
}

const humanQueue = createQueueClient({
  mode: 'training',
  onMatched(payload) {
    setHumanSearching(false);
    window.location.assign(payload.url ?? `/game/${payload.gameId}`);
  },
  onStatus(status) {
    humanText.textContent = 'Recherche en cours...';
    if (status.elapsedMs !== undefined) {
      humanMeta.textContent = formatQueueDuration(status.elapsedMs);
    }
  },
  onError(error) {
    setHumanSearching(false);
    setFormMessage(
      humanMessage,
      error.message ?? 'La recherche a échoué.',
      'error'
    );
  },
  onDisconnect() {
    setHumanSearching(false);
    setFormMessage(
      humanMessage,
      'Connexion interrompue. Relancez la recherche.',
      'error'
    );
  }
});

humanStart.addEventListener('click', () => {
  setHumanSearching(true);
  humanQueue.start();
});

humanCancel.addEventListener('click', () => {
  humanQueue.leave();
  setHumanSearching(false);
});

window.addEventListener('pagehide', () => {
  humanQueue.close();
});

async function verifySession() {
  try {
    const session = await api('/api/auth/me');
    if (!session.user) {
      window.location.assign(loginUrlForCurrentPage());
    }
  } catch (error) {
    if (error.status === 401) {
      window.location.assign(loginUrlForCurrentPage());
    }
  }
}

void verifySession();