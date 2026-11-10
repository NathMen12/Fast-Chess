import { api, loginUrlForCurrentPage } from './api.js';
import { pieceAsset } from './board-geometry.js';
import { createQueueClient } from './queue.js';
import {
  confirmAction,
  formatDate,
  setButtonBusy,
  setFormMessage,
  showToast,
  textPrompt
} from './ui.js';

const botsGrid = document.getElementById('bots-grid');
const savedContainer = document.getElementById('saved-games');
const refreshButton = document.getElementById('refresh-saved');
const messageElement = document.getElementById('training-message');
const colorButtons = Array.from(document.querySelectorAll('.segmented button'));

const STYLE_LABELS = {
  aggressive: 'Agressif',
  defensive: 'Défensif',
  positional: 'Positionnel',
  random: 'Débutant'
};

let selectedColor = 'w';
let creatingGame = false;

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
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

colorButtons.forEach((button) => {
  button.addEventListener('click', () => {
    selectedColor = button.dataset.color;
    for (const candidate of colorButtons) {
      candidate.setAttribute('aria-pressed', String(candidate === button));
    }
  });
});

function renderBots(bots) {
  botsGrid.replaceChildren();

  for (const bot of bots) {
    const card = element('article', 'card bot-card');

    const icon = element('div', 'bot-card__icon');
    const image = element('img');
    image.src = pieceAsset('b', bot.symbolType);
    image.alt = '';
    image.loading = 'lazy';
    icon.append(image);

    const body = element('div', 'bot-card__body');
    body.append(
      element('h3', '', bot.name),
      element('p', 'bot-card__description', bot.description)
    );

    const meta = element('div', 'bot-card__meta');
    meta.append(
      element('span', 'badge', STYLE_LABELS[bot.style] ?? bot.style),
      element('span', 'badge', `Niveau ${bot.level}`)
    );
    body.append(meta);

    const footer = element('div', 'bot-card__footer');
    footer.append(element('span', 'bot-card__strength', `Environ ${bot.elo} ELO`));

    const playButton = element('button', 'button button--small', 'Jouer');
    playButton.type = 'button';
    playButton.addEventListener('click', () => playBot(bot, playButton));
    footer.append(playButton);

    card.append(icon, body, footer);
    botsGrid.append(card);
  }
}

async function loadBots() {
  try {
    const data = await api('/api/bots');
    renderBots(data.bots);
  } catch (error) {
    showError('Impossible de charger les bots.', error);
  }
}

async function playBot(bot, button) {
  if (creatingGame) return;
  creatingGame = true;
  clearError();
  setButtonBusy(button, true, 'Préparation...');

  try {
    const data = await api('/api/games/bot', {
      method: 'POST',
      body: { botId: bot.id, color: selectedColor }
    });
    window.location.assign(data.url ?? `/game/${data.game.id}`);
  } catch (error) {
    creatingGame = false;
    setButtonBusy(button, false);
    showError(error.message, error);
  }
}

function renderSavedGames(games) {
  if (games.length === 0) {
    savedContainer.replaceChildren(
      element(
        'p',
        'empty-state',
        "Aucune partie sauvegardée pour le moment. Lancez une partie contre un bot : elle sera conservée automatiquement."
      )
    );
    return;
  }

  const list = element('div', 'saved-list');

  for (const game of games) {
    const row = element('article', 'saved-game');
    const info = element('div', 'saved-game__info');
    const title = game.title || `Partie contre ${game.botName}`;
    info.append(element('h3', 'saved-game__title', title));

    const colorLabel = game.playerColor === 'w' ? 'Blancs' : 'Noirs';
    const moveLabel = game.moveCount === 1 ? '1 coup' : `${game.moveCount} coups`;
    info.append(
      element(
        'p',
        'saved-game__meta',
        `Vous avez les ${colorLabel} · ${moveLabel} · ${formatDate(game.updatedAt)}`
      )
    );

    const status = element(
      'span',
      'badge',
      game.status === 'active' ? 'En cours' : 'En pause'
    );
    info.append(status);

    const actions = element('div', 'saved-game__actions');
    const resume = element('button', 'button button--small', 'Reprendre');
    resume.type = 'button';
    resume.addEventListener('click', () => resumeGame(game, resume));

    const rename = element('button', 'button button--ghost button--small', 'Renommer');
    rename.type = 'button';
    rename.addEventListener('click', () => renameGame(game));

    const remove = element('button', 'button button--ghost button--small', 'Supprimer');
    remove.type = 'button';
    remove.addEventListener('click', () => deleteGame(game));

    actions.append(resume, rename, remove);
    row.append(info, actions);
    list.append(row);
  }

  savedContainer.replaceChildren(list);
}

async function loadSavedGames({ quiet = false } = {}) {
  if (!quiet) {
    savedContainer.replaceChildren(
      element('p', 'training-loading', 'Chargement des parties...')
    );
  }

  if (refreshButton) refreshButton.disabled = true;

  try {
    const data = await api('/api/saved-games');
    renderSavedGames(data.games);
  } catch (error) {
    showError('Impossible de charger les parties sauvegardées.', error);
    if (!quiet) {
      savedContainer.replaceChildren(
        element('p', 'empty-state', 'Les parties sauvegardées sont indisponibles.')
      );
    }
  } finally {
    if (refreshButton) refreshButton.disabled = false;
  }
}

async function resumeGame(game, button) {
  clearError();
  setButtonBusy(button, true, 'Reprise...');

  try {
    const data = await api(`/api/games/${game.id}/resume`, { method: 'POST' });
    window.location.assign(data.url ?? `/game/${game.id}`);
  } catch (error) {
    setButtonBusy(button, false);
    showError(error.message, error);
  }
}

async function renameGame(game) {
  const title = await textPrompt({
    title: 'Renommer la partie',
    label: 'Titre',
    value: game.title ?? '',
    maxLength: 60,
    confirmLabel: 'Enregistrer'
  });

  if (title === null) return;

  try {
    await api(`/api/saved-games/${game.id}`, {
      method: 'PATCH',
      body: { title }
    });
    showToast('Titre enregistré.', 'success');
    await loadSavedGames({ quiet: true });
  } catch (error) {
    showError(error.message, error);
  }
}

async function deleteGame(game) {
  const confirmed = await confirmAction({
    title: 'Supprimer cette partie ?',
    message: 'La partie sauvegardée et son historique seront définitivement supprimés.',
    confirmLabel: 'Supprimer',
    danger: true
  });

  if (!confirmed) return;

  try {
    await api(`/api/saved-games/${game.id}`, { method: 'DELETE' });
    showToast('Partie supprimée.', 'success');
    await loadSavedGames({ quiet: true });
  } catch (error) {
    showError(error.message, error);
  }
}

if (refreshButton) {
  refreshButton.addEventListener('click', () => loadSavedGames({ quiet: true }));
}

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
    setFormMessage(humanMessage, error.message ?? 'La recherche a échoué.', 'error');
  },
  onDisconnect() {
    setHumanSearching(false);
    setFormMessage(humanMessage, 'Connexion interrompue. Relancez la recherche.', 'error');
  }
});

if (humanStart) {
  humanStart.addEventListener('click', () => {
    setHumanSearching(true);
    humanQueue.start();
  });
}

if (humanCancel) {
  humanCancel.addEventListener('click', () => {
    humanQueue.leave();
    setHumanSearching(false);
  });
}

window.addEventListener('pagehide', () => {
  humanQueue.close();
});

void loadBots();
void loadSavedGames();