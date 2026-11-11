import { api } from './api.js';
import { setFormMessage, clearFormMessage } from './ui.js';

const list = document.getElementById('leaderboard-list');
const totalElement = document.getElementById('leaderboard-total');
const meElement = document.getElementById('leaderboard-me');
const form = document.getElementById('leaderboard-search');
const queryInput = document.getElementById('leaderboard-query');
const clearButton = document.getElementById('leaderboard-clear');
const message = document.getElementById('leaderboard-message');

let currentUser = null;

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function playerRow(player, myId) {
  const row = element('a', 'leaderboard-row');
  row.href = `/players/${encodeURIComponent(player.handle)}`;
  if (player.id === myId) row.classList.add('is-me');

  const rank = element('span', 'leaderboard-rank', `#${player.rank}`);
  rank.dataset.rank = String(Math.min(player.rank, 4));

  const identity = element('span', 'leaderboard-identity');
  const avatar = element('span', 'leaderboard-avatar', player.displayName.charAt(0).toUpperCase());
  const names = element('span', 'leaderboard-names');
  names.append(
    element('span', 'leaderboard-name', player.displayName),
    element('span', 'leaderboard-handle', `@${player.handle}`)
  );
  identity.append(avatar, names);

  const elo = element('span', 'leaderboard-elo', String(player.elo));
  const record = element(
    'span',
    'leaderboard-record',
    `${player.wins} V · ${player.draws} N · ${player.losses} D`
  );
  const winRate = element('span', 'leaderboard-rate', `${player.winRate} %`);

  row.append(rank, identity, elo, record, winRate);
  return row;
}

function renderPlayers(players, myId) {
  list.replaceChildren();

  if (players.length === 0) {
    const empty = element('p', 'leaderboard-empty', 'Aucun joueur trouvé.');
    list.append(empty);
    return;
  }

  for (const player of players) {
    list.append(playerRow(player, myId));
  }
}

function renderMe(me, loggedIn) {
  meElement.replaceChildren();

  if (!loggedIn) {
    const text = element('p', 'leaderboard-me__text');
    text.append(
      document.createTextNode('Connectez-vous pour voir votre position dans le classement. ')
    );
    const link = element('a', 'button button--ghost button--small', 'Se connecter');
    link.href = '/login?next=%2Fleaderboard';
    text.append(link);
    meElement.append(text);
    return;
  }

  if (!me) {
    meElement.append(element('p', 'hint', 'Votre position est indisponible.'));
    return;
  }

  const label = element('span', 'leaderboard-me__label', 'Votre position');
  const rank = element('span', 'leaderboard-me__rank', `#${me.rank}`);
  const identity = element('span', 'leaderboard-me__identity');
  const name = element('strong', '', me.displayName);
  const handle = element('span', 'leaderboard-handle', `@${me.handle}`);
  identity.append(name, handle);

  const stats = element(
    'span',
    'leaderboard-me__stats',
    `${me.elo} ELO · ${me.wins} V · ${me.draws} N · ${me.losses} D`
  );

  const link = element('a', 'button button--ghost button--small', 'Mon profil');
  link.href = '/profile';

  meElement.append(label, rank, identity, stats, link);
}

async function load(term = '') {
  clearFormMessage(message);

  const params = new URLSearchParams();
  if (term) params.set('q', term);
  const suffix = params.toString() ? `?${params.toString()}` : '';

  try {
    const data = await api(`/api/leaderboard${suffix}`);
    renderPlayers(data.players, currentUser?.id ?? null);
    renderMe(data.me, Boolean(currentUser));
    clearButton.hidden = !term;

    if (data.query) {
      totalElement.textContent = `${data.total} résultat${data.total > 1 ? 's' : ''}`;
    } else {
      totalElement.textContent = `${data.total} joueur${data.total > 1 ? 's' : ''}`;
    }
  } catch (error) {
    setFormMessage(message, error.message, 'error');
  }
}

async function init() {
  try {
    const session = await api('/api/auth/me');
    currentUser = session?.user ?? null;
  } catch {
    currentUser = null;
  }

  await load();

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const term = queryInput.value.trim();

    if (term.length === 1) {
      setFormMessage(message, 'Saisissez au moins 2 caractères.', 'error');
      return;
    }

    void load(term);
  });

  clearButton.addEventListener('click', () => {
    queryInput.value = '';
    void load();
  });
}

void init();