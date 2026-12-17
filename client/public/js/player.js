import { api } from './api.js';
import { formatDate } from './ui.js';

const app = document.getElementById('player-app');
const handle = decodeURIComponent(
  window.location.pathname.split('/').filter(Boolean).pop() ?? ''
);

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function statCard(label, value, hint = '') {
  const card = element('div', 'player-stat');
  card.append(
    element('span', 'player-stat__label', label),
    element('strong', 'player-stat__value', value)
  );
  if (hint) card.append(element('span', 'player-stat__hint', hint));
  return card;
}

function gameRow(game) {
  const row = element('article', 'player-game');

  const outcome = element(
    'span',
    `player-game__outcome player-game__outcome--${game.outcome}`,
    game.outcome === 'win' ? 'Victoire' : game.outcome === 'loss' ? 'Défaite' : 'Nulle'
  );

  const opponent = element('div', 'player-game__opponent');
  const label = element('span', 'player-game__label', 'Adversaire');
  if (game.opponent.handle) {
    const link = element('a', 'player-game__link', game.opponent.name);
    link.href = `/players/${encodeURIComponent(game.opponent.handle)}`;
    opponent.append(label, link, element('span', 'leaderboard-handle', `@${game.opponent.handle}`));
  } else {
    opponent.append(label, element('span', 'player-game__link', game.opponent.name));
  }

  const side = element(
    'span',
    'player-game__side',
    game.color === 'w' ? 'Blancs' : 'Noirs'
  );
  const result = element('span', 'player-game__result', game.result);
  const date = element(
    'span',
    'player-game__date',
    game.endedAt ? formatDate(game.endedAt) : '-'
  );

  const deltaValue = game.eloDelta ?? 0;
  const delta = element(
    'span',
    `player-game__delta player-game__delta--${deltaValue > 0 ? 'up' : deltaValue < 0 ? 'down' : 'flat'}`,
    `${deltaValue > 0 ? '+' : ''}${deltaValue} ELO`
  );

  row.append(outcome, opponent, side, result, delta, date);
  return row;
}

function renderGames(games) {
  const section = element('section', 'card player-games');
  section.append(element('h2', '', 'Dernières parties classées'));

  if (games.length === 0) {
    section.append(element('p', 'hint', 'Aucune partie classée terminée.'));
    return section;
  }

  const head = element('div', 'player-game player-game--head');
  head.append(
    element('span', '', 'Résultat'),
    element('span', '', 'Adversaire'),
    element('span', '', 'Couleur'),
    element('span', '', 'Score'),
    element('span', '', 'ELO'),
    element('span', '', 'Date')
  );
  section.append(head);

  for (const game of games) {
    section.append(gameRow(game));
  }

  return section;
}

async function renderPlayer(data) {
  const player = data.player;

  const hero = element('section', 'card player-hero');
  const avatar = element('span', 'player-avatar', player.displayName.charAt(0).toUpperCase());

  const identity = element('div', 'player-identity');
  identity.append(
    element('span', 'hero__eyebrow', 'Profil public'),
    element('h1', 'player-name', player.displayName),
    element('p', 'player-handle', `@${player.handle} · Membre depuis le ${formatDate(player.createdAt)}`)
  );

  const actions = element('div', 'player-actions');
  try {
    const session = await api('/api/auth/me');
    if (session?.user?.handle === player.handle) {
      const profileLink = element('a', 'button button--ghost button--small', 'Mon profil');
      profileLink.href = '/profile';
      const settingsLink = element('a', 'button button--ghost button--small', 'Paramètres');
      settingsLink.href = '/settings';
      actions.append(profileLink, settingsLink);
    }
  } catch {
    // Profil public: la session est optionnelle.
  }

  const rank = element('div', 'player-rank');
  rank.append(
    element('span', 'player-rank__label', 'Rang mondial'),
    element('strong', 'player-rank__value', player.leaderboardHidden ? 'Masqué' : player.rank ? `#${player.rank}` : '-')
  );

  hero.append(avatar, identity, actions, rank);

  const stats = element('section', 'player-stats');
  stats.append(
    statCard('ELO', String(player.elo)),
    statCard('Parties classées', String(player.games)),
    statCard('Victoires / Nulles / Défaites', `${player.wins} / ${player.draws} / ${player.losses}`),
    statCard('Taux de victoire', `${player.winRate} %`)
  );

  app.replaceChildren(hero, stats, renderGames(data.recentGames));
  document.title = `${player.displayName} - Fast Chess`;
}

function renderError(message) {
  const card = element('section', 'card player-error');
  card.append(
    element('h1', '', 'Joueur introuvable'),
    element('p', 'hint', message)
  );
  const link = element('a', 'button', 'Voir le classement');
  link.href = '/leaderboard';
  card.append(link);
  app.replaceChildren(card);
}

async function load() {
  try {
    const data = await api(`/api/players/${encodeURIComponent(handle)}`);
    await renderPlayer(data);
  } catch (error) {
    renderError(error.message);
  }
}

void load();