import { api } from './api.js';
import { setFormMessage, clearFormMessage } from './ui.js';

const REFRESH_MS = 5000;
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const list = document.getElementById('leaderboard-list');
const totalElement = document.getElementById('leaderboard-total');
const meElement = document.getElementById('leaderboard-me');
const form = document.getElementById('leaderboard-search');
const queryInput = document.getElementById('leaderboard-query');
const clearButton = document.getElementById('leaderboard-clear');
const message = document.getElementById('leaderboard-message');

let currentUser = null;
let currentTerm = '';
let lastRenderedTerm = null;
let lastSignature = '';
let lastPlayers = new Map();
let requestId = 0;

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function playerRow(player, myId) {
  const row = element('a', 'leaderboard-row');
  row.href = `/players/${encodeURIComponent(player.handle)}`;
  row.dataset.playerId = String(player.id);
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
    list.append(element('p', 'leaderboard-empty', 'Aucun joueur trouvé.'));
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
    const text = element('p', 'leaderboard-me__text');
    text.append(
      document.createTextNode('Vous avez choisi de ne pas apparaître dans le classement mondial. '),
    );
    const link = element('a', 'button button--ghost button--small', 'Modifier dans les paramètres');
    link.href = '/settings';
    text.append(link);
    meElement.append(text);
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

function signatureOf(data) {
  return JSON.stringify({
    total: data.total,
    query: data.query,
    players: data.players.map((player) => [
      player.id,
      player.rank,
      player.displayName,
      player.handle,
      player.elo,
      player.wins,
      player.draws,
      player.losses,
      player.winRate
    ]),
    me: data.me
      ? [
          data.me.id,
          data.me.rank,
          data.me.displayName,
          data.me.handle,
          data.me.elo,
          data.me.wins,
          data.me.draws,
          data.me.losses
        ]
      : null
  });
}

function snapshotRows() {
  const snapshot = new Map();

  for (const row of list.querySelectorAll('.leaderboard-row')) {
    const playerId = row.dataset.playerId;
    if (!playerId) continue;

    const rankText = row.querySelector('.leaderboard-rank')?.textContent ?? '';
    snapshot.set(playerId, {
      rect: row.getBoundingClientRect(),
      rank: Number(rankText.replace('#', ''))
    });
  }

  return snapshot;
}

function finishMove(row) {
  row.classList.remove('is-moving');
  row.style.removeProperty('transform');
  row.style.removeProperty('transition');
  row.style.removeProperty('z-index');
}

function animateReorder(snapshot) {
  for (const row of list.querySelectorAll('.leaderboard-row')) {
    const playerId = row.dataset.playerId;
    const before = playerId ? snapshot.get(playerId) : null;
    if (!before) continue;

    const after = row.getBoundingClientRect();
    const deltaX = before.rect.left - after.left;
    const deltaY = before.rect.top - after.top;
    if (Math.abs(deltaX) < 1 && Math.abs(deltaY) < 1) continue;

    const newRank = Number(
      (row.querySelector('.leaderboard-rank')?.textContent ?? '').replace('#', '')
    );
    const gained = before.rank - newRank;

    row.classList.add('is-moving');
    row.style.transition = 'none';
    row.style.transform = `translate(${deltaX}px, ${deltaY}px)`;
    row.style.zIndex = String(2 + Math.min(4, Math.max(0, gained)));

    void row.offsetHeight;

    row.style.transition = '';
    requestAnimationFrame(() => {
      row.style.transform = '';
    });

    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      row.removeEventListener('transitionend', onTransitionEnd);
      finishMove(row);
    };
    const onTransitionEnd = (event) => {
      if (event.target === row && event.propertyName === 'transform') finish();
    };

    row.addEventListener('transitionend', onTransitionEnd);
    setTimeout(finish, 900);
  }
}

function animateNumber(node, from, to) {
  const duration = 900;
  const start = performance.now();
  const difference = to - from;

  const tick = (now) => {
    const progress = Math.min(1, (now - start) / duration);
    const eased = 1 - (1 - progress) ** 3;
    node.textContent = String(Math.round(from + difference * eased));

    if (progress < 1) {
      requestAnimationFrame(tick);
    } else {
      node.textContent = String(to);
    }
  };

  requestAnimationFrame(tick);
}

function animateCounters(previousPlayers) {
  for (const row of list.querySelectorAll('.leaderboard-row')) {
    const playerId = row.dataset.playerId;
    const before = playerId ? previousPlayers.get(playerId) : null;
    if (!before) continue;

    const eloNode = row.querySelector('.leaderboard-elo');
    if (!eloNode) continue;

    const from = before.elo;
    const to = Number(eloNode.textContent);
    if (from === to) continue;

    eloNode.classList.add('leaderboard-elo--changing');
    eloNode.classList.add(to > from ? 'leaderboard-elo--up' : 'leaderboard-elo--down');
    eloNode.dataset.delta = `${to > from ? '+' : ''}${to - from}`;

    if (reduceMotion) {
      eloNode.textContent = String(to);
    } else {
      eloNode.textContent = String(from);
      animateNumber(eloNode, from, to);
    }

    setTimeout(() => {
      eloNode.classList.remove(
        'leaderboard-elo--changing',
        'leaderboard-elo--up',
        'leaderboard-elo--down'
      );
      delete eloNode.dataset.delta;
    }, 1600);
  }
}

async function load(term = currentTerm, { animate = false, background = false } = {}) {
  const id = ++requestId;

  if (!background) clearFormMessage(message);

  const params = new URLSearchParams();
  if (term) params.set('q', term);
  const suffix = params.toString() ? `?${params.toString()}` : '';

  try {
    const data = await api(`/api/leaderboard${suffix}`);
    if (id !== requestId) return false;

    const signature = signatureOf(data);
    if (signature === lastSignature && term === lastRenderedTerm) {
      return false;
    }

    const snapshot = animate && !reduceMotion ? snapshotRows() : null;
    const previousPlayers = animate ? lastPlayers : null;

    renderPlayers(data.players, currentUser?.id ?? null);
    if (snapshot) animateReorder(snapshot);
    if (previousPlayers) animateCounters(previousPlayers);

    renderMe(data.me, Boolean(currentUser));
    clearButton.hidden = !term;

    if (data.query) {
      totalElement.textContent = `${data.total} résultat${data.total > 1 ? 's' : ''}`;
    } else {
      totalElement.textContent = `${data.total} joueur${data.total > 1 ? 's' : ''}`;
    }

    lastSignature = signature;
    lastRenderedTerm = term;
    lastPlayers = new Map(data.players.map((player) => [String(player.id), player]));
    return true;
  } catch (error) {
    if (id === requestId && !background) {
      setFormMessage(message, error.message, 'error');
    }
    return false;
  }
}

function startPolling() {
  setInterval(() => {
    if (document.visibilityState !== 'visible') return;
    void load(currentTerm, { animate: true, background: true });
  }, REFRESH_MS);

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    void load(currentTerm, { animate: true, background: true });
  });
}

async function init() {
  try {
    const session = await api('/api/auth/me');
    currentUser = session?.user ?? null;
  } catch {
    currentUser = null;
  }

  await load('', { animate: false });
  startPolling();

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const term = queryInput.value.trim();

    if (term.length === 1) {
      setFormMessage(message, 'Saisissez au moins 2 caractères.', 'error');
      return;
    }

    currentTerm = term;
    void load(term, { animate: false });
  });

  clearButton.addEventListener('click', () => {
    queryInput.value = '';
    currentTerm = '';
    void load('', { animate: false });
  });
}

void init();