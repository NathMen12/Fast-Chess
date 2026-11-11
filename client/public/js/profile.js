import { api } from './api.js';
import { formatDate, setFormMessage } from './ui.js';

const usernameElement = document.getElementById('profile-username');
const metaElement = document.getElementById('profile-meta');
const eloElement = document.getElementById('profile-elo');
const sinceElement = document.getElementById('profile-since');
const gamesElement = document.getElementById('profile-games');
const message = document.getElementById('profile-message');
const historyEmpty = document.getElementById('history-empty');
const historyList = document.getElementById('history-list');

const MODE_LABELS = {
  bot: 'Entraînement',
  training: 'Entraînement',
  ranked: 'Classé',
  custom: 'Personnalisée'
};

const OUTCOME_LABELS = {
  win: 'Victoire',
  loss: 'Défaite',
  draw: 'Nulle',
  incomplete: 'Inachevée'
};

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function shortDate(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('fr-FR', {
    day: '2-digit',
    month: 'short',
    year: 'numeric'
  }).format(date);
}

function renderHistory(games) {
  historyList.replaceChildren();

  if (games.length === 0) {
    historyEmpty.hidden = false;
    historyList.hidden = true;
    return;
  }

  historyEmpty.hidden = true;
  historyList.hidden = false;

  for (const game of games) {
    const row = element('a', 'history-row');
    row.href = `/game/${game.id}`;

    row.append(
      element('span', 'history-row__date', shortDate(game.date)),
      element('span', 'history-row__mode', MODE_LABELS[game.mode] ?? game.mode),
      element('span', 'history-row__opponent', game.opponent ?? 'Adversaire')
    );

    const outcome = element(
      'span',
      `history-outcome history-outcome--${game.outcome}`,
      OUTCOME_LABELS[game.outcome] ?? 'Partie'
    );
    row.append(outcome);

    const delta = element('span', 'history-row__elo');
    if (typeof game.eloDelta === 'number' && game.eloDelta !== 0) {
      const sign = game.eloDelta > 0 ? '+' : '';
      delta.textContent = `${sign}${game.eloDelta}`;
      delta.classList.add(
        game.eloDelta > 0 ? 'history-row__elo--positive' : 'history-row__elo--negative'
      );
    } else {
      delta.textContent = '—';
    }
    row.append(delta);

    historyList.append(row);
  }
}

async function loadProfile() {
  try {
    const session = await api('/api/auth/me');
    if (!session?.user) {
      window.location.assign('/login?next=%2Fprofile');
      return;
    }

    const user = session.user;
    document.title = `${user.displayName} - Fast Chess`;
    usernameElement.textContent = user.displayName;
    metaElement.textContent = `@${user.handle} · Compte Fast Chess · ${user.elo} points ELO.`;
    eloElement.textContent = String(user.elo);
    sinceElement.textContent = formatDate(user.createdAt);

    const history = await api('/api/me/games?limit=30&offset=0');
    gamesElement.textContent = String(history.total);
    renderHistory(history.games);
  } catch (error) {
    setFormMessage(message, error.message, 'error');
  }
}

loadProfile();