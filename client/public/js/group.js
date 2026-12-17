import { api, loginUrlForCurrentPage } from './api.js';
import {
  clearFormMessage,
  confirmAction,
  formatDate,
  setButtonBusy,
  setFormMessage,
  showToast
} from './ui.js';
import { createGroupIcon } from './group-icon.js';

const pathParts = window.location.pathname.split('/').filter(Boolean);
const groupId = decodeURIComponent(
  pathParts[0] === 'groups' ? pathParts[1] ?? '' : pathParts.at(-1) ?? ''
);
const header = document.getElementById('group-header');
const content = document.getElementById('group-content');
const tabs = [...document.querySelectorAll('.group-tab')];
const settingsTab = document.getElementById('settings-tab');
const accessTab = document.getElementById('access-tab');

let group = null;
let members = [];
let puzzles = [];
let currentUser = null;
let currentTab = 'dashboard';
let renderedTab = null;
let sectionToken = 0;
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function sectionFromPath() {
  const parts = window.location.pathname.split('/').filter(Boolean);
  const queryTab = new URLSearchParams(window.location.search).get('tab');
  const section = parts[2] ?? queryTab ?? 'dashboard';
  if (section === 'games' && parts[3] === 'waiting') return 'waiting';
  if (['dashboard', 'games', 'waiting', 'leaderboard', 'members', 'history', 'settings', 'access', 'puzzles'].includes(section)) {
    return section;
  }
  return 'dashboard';
}

function sectionPath(section) {
  const base = `/groups/${groupId}`;
  if (section === 'dashboard') return base;
  if (section === 'waiting') return `${base}/games/waiting`;
  if (section === 'settings' || section === 'access') return `${base}/${section}`;
  return `${base}/${section}`;
}

function setupTabLinks() {
  for (const tab of tabs) {
    const section = tab.dataset.section;
    if (!section) continue;
    tab.href = sectionPath(section);
  }
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(label, className = 'button button--small', action = null) {
  const node = element('button', className, label);
  node.type = 'button';
  if (action) node.dataset.action = action;
  return node;
}

function card(title, node, className = '') {
  const section = element('section', `card group-panel ${className}`.trim());
  if (title) section.append(element('h2', '', title));
  section.append(node);
  return section;
}

function stat(label, value) {
  const node = element('div', 'group-stat');
  node.append(
    element('span', 'group-stat__label', label),
    element('strong', 'group-stat__value', String(value))
  );
  return node;
}

function empty(text) {
  return element('p', 'group-empty', text);
}

function memberIdentity(member) {
  const node = element('div', 'group-member');
  node.append(
    element('span', 'group-avatar', member.displayName.charAt(0).toUpperCase())
  );
  const names = element('span', 'group-member__name');
  names.append(
    element('strong', '', member.displayName),
    element('span', 'leaderboard-handle', member.isGroupOnly ? 'Accès groupe' : `@${member.handle}`)
  );
  node.append(names);
  return node;
}

function onlineLabel(member) {
  return element(
    'span',
    `group-online group-online--${member.online ? 'true' : 'false'}`,
    member.online ? 'En ligne' : 'Hors ligne'
  );
}

function roleLabel(member) {
  return member.role === 'owner'
    ? 'Propriétaire'
    : member.role === 'admin'
      ? 'Admin'
      : 'Membre';
}

function renderHeader() {
  header.replaceChildren();
  header.removeAttribute('aria-busy');
  const icon = createGroupIcon(group, 'group-icon group-icon--hero');
  const identity = element('div', 'group-header__identity');
  identity.append(
    element('span', 'hero__eyebrow', 'Groupe privé'),
    element('h1', 'group-header__name', group.name)
  );
  if (group.description) {
    identity.append(element('p', 'group-header__description', group.description));
  }
  identity.append(
    element(
      'span',
      'group-header__meta',
      `${group.memberCount ?? 0} membre${(group.memberCount ?? 0) > 1 ? 's' : ''} · créé le ${formatDate(group.createdAt)}`
    )
  );

  const actions = element('div', 'group-header__actions');
  if (!group.isOwner && !currentUser?.isGroupOnly) {
    const leave = button('Quitter le groupe', 'button button--ghost button--small', 'leave-group');
    actions.append(leave);
  }

  header.append(icon, identity, actions);

  if (group.canManage && group.joinCode) {
    const codeBox = element('div', 'group-code-box');
    const row = element('div', 'group-code-row');
    row.append(
      element('span', 'group-code-box__value', group.joinCode),
      button('Régénérer', 'button button--ghost button--small', 'regenerate-code')
    );
    codeBox.append(
      element('span', 'group-code-box__label', 'Code d’invitation'),
      row
    );
    header.append(codeBox);
  }
}

function renderTabs() {
  settingsTab.hidden = !group?.canManage;
  accessTab.hidden = !group?.canManage;
  for (const tab of tabs) {
    const active = tab.dataset.section === currentTab;
    if (active) tab.setAttribute('aria-current', 'page');
    else tab.removeAttribute('aria-current');
  }
}

function cardList(items) {
  const node = element('div', 'group-list-rows');
  for (const item of items) node.append(item);
  return node;
}

function renderGameRow(game, waiting = false) {
  const row = element('div', 'group-game');
  const main = element('div', 'group-game__main');
  const title = waiting
    ? `${game.players[game.creatorColor]?.name ?? 'Joueur'} vs En attente`
    : `${game.players.w.name} vs ${game.players.b.name}`;
  const meta = element('div', 'group-game__meta');
  const bits = [waiting ? 'En attente' : game.status === 'active' ? 'En cours' : game.status];
  if (game.groupRated) bits.push('Classée');
  if (game.clock?.label) bits.push(game.clock.label);
  meta.textContent = bits.join(' · ');
  main.append(element('strong', 'group-game__title', title), meta);

  const actions = element('div', 'group-game__actions');
  if (waiting) {
    if (game.canJoin) {
      actions.append(button('Rejoindre', 'button button--small', 'join-game'));
    }
    if (game.creatorUserId === currentUser?.id) {
      actions.append(button('Annuler', 'button button--ghost button--small', 'cancel-game'));
    }
  } else {
const participant =
    game.players?.w?.userId === currentUser?.id ||
    game.players?.b?.userId === currentUser?.id;
  const watch = element(
    'a',
    'button button--ghost button--small',
    participant ? 'Ouvrir' : 'Spectater'
  );
  watch.href = `/game/${game.id}`;
  actions.append(watch);
  }

  row.append(main, actions);
  row.dataset.gameId = game.id;
  return row;
}

function renderStatsOverview(overview) {
  const stats = element('div', 'group-stats');
  stats.append(
    stat('Membres', overview.memberCount),
    stat('En ligne', overview.onlineCount),
    stat('ELO moyen', overview.averageElo)
  );
  return stats;
}

function renderTopMembers(overview) {
  const node = element('div', 'group-podium');
  (overview.topMembers ?? []).forEach((member, index) => {
    const card = element('div', `group-member-card${index < 3 ? ' group-member-card--top' : ''}`);
    const rank = element('span', 'group-member-card__rank', `#${index + 1}`);
    const avatar = element(
      'span',
      'group-avatar',
      member.displayName.charAt(0).toUpperCase()
    );
    const identity = element('div', 'group-member-card__identity');
    identity.append(
      element('strong', 'group-member-card__name', member.displayName),
      element(
        'span',
        'leaderboard-handle',
        member.isGroupOnly ? 'Accès groupe' : `@${member.handle}`
      )
    );
    const elo = element('div', 'group-member-card__elo');
    elo.append(
      element('strong', '', String(member.groupElo)),
      element('span', 'hint', 'ELO groupe')
    );
    card.append(rank, avatar, identity, elo);
    node.append(card);
  });
  return card('Top membres', node);
}

async function renderDashboard(token = sectionToken) {
  const [overviewData, gamesData] = await Promise.all([
    api(`/api/groups/${groupId}/overview`),
    api(`/api/groups/${groupId}/games`)
  ]);
  if (token !== sectionToken) return;
  content.replaceChildren();
  const overview = overviewData.overview;
  const games = element('div', 'group-list-rows');
  const active = gamesData.active ?? [];
  const waiting = gamesData.waiting ?? [];

  if (active.length === 0 && waiting.length === 0) {
    games.append(empty('Aucune partie pour le moment.'));
  } else {
    for (const game of active) games.append(renderGameRow(game));
    for (const game of waiting) games.append(renderGameRow(game, true));
  }

  content.append(
    renderStatsOverview(overview),
    renderTopMembers(overview),
    card(
      'Dernières parties',
      games
    )
  );
}

async function renderGames(token = sectionToken) {
  const data = await api(`/api/groups/${groupId}/games`);
  if (token !== sectionToken) return;
  content.replaceChildren();
  const active = data.active ?? [];

  const toolbar = element('div', 'group-toolbar');
  const createLink = element('a', 'button', 'Créer une partie');
  createLink.href = `/groups/${groupId}/games/create`;
  toolbar.append(createLink);

  const activeNode = element('div', 'group-list-rows');
  if (active.length === 0) activeNode.append(empty('Aucune partie en cours.'));
  for (const game of active) activeNode.append(renderGameRow(game));

  content.append(card('Parties en cours', activeNode), toolbar);
}

async function renderWaiting(token = sectionToken) {
  const data = await api(`/api/groups/${groupId}/games`);
  if (token !== sectionToken) return;
  content.replaceChildren();
  const waiting = data.waiting ?? [];

  const toolbar = element('div', 'group-toolbar');
  const createLink = element('a', 'button', 'Créer une partie');
  createLink.href = `/groups/${groupId}/games/create`;
  toolbar.append(createLink);

  const waitingNode = element('div', 'group-list-rows');
  if (waiting.length === 0) waitingNode.append(empty('Aucune partie en attente.'));
  for (const game of waiting) waitingNode.append(renderGameRow(game, true));

  content.append(card('Parties en attente', waitingNode), toolbar);
}

function renderAccess() {
  content.replaceChildren();
  const cardNode = card('Créer un accès au groupe');
  const text = element(
    'p',
    'hint',
    'Créez un accès pour un membre sans compte global. Un code à 8 caractères sera fourni.'
  );
  const action = button('Créer un accès', 'button', 'create-access');
  cardNode.append(text, action);
  content.append(cardNode);
}

function renderLeaderboard() {
  content.replaceChildren();
  const sorted = members
    .slice()
    .sort((left, right) => right.groupElo - left.groupElo || left.displayName.localeCompare(right.displayName, 'fr'));
  const table = element('table', 'group-table');
  const head = element('thead');
  const headRow = element('tr');
  for (const label of ['Rang', 'Joueur', 'ELO', 'V / N / D', 'Victoires']) {
    headRow.append(element('th', '', label));
  }
  head.append(headRow);
  const body = element('tbody');
  sorted.forEach((member, index) => {
    const row = element('tr');
    const rank = element('td', '', `#${index + 1}`);
    const identity = element('td');
    identity.append(memberIdentity(member));
    const games = member.wins + member.draws + member.losses;
    const rate = games === 0 ? 0 : Math.round((member.wins / games) * 100);
    row.append(
      rank,
      identity,
      element('td', '', String(member.groupElo)),
      element('td', '', `${member.wins} / ${member.draws} / ${member.losses}`),
      element('td', '', `${rate} %`)
    );
    body.append(row);
  });
  table.append(head, body);
  content.append(card('Classement complet', table));
}

async function renderMembers(token = sectionToken) {
  const data = await api(`/api/groups/${groupId}/members`);
  if (token !== sectionToken) return;
  content.replaceChildren();
  members = data.members;

  const toolbar = element('div', 'group-toolbar');
  if (group.canManage) {
    toolbar.append(button('Créer un accès', 'button', 'create-access'));
  }

  const table = element('table', 'group-table');
  const head = element('thead');
  const headRow = element('tr');
  for (const label of ['Membre', 'Rôle', 'ELO', 'V / N / D', 'Présence', 'Actions']) {
    headRow.append(element('th', '', label));
  }
  head.append(headRow);

  const body = element('tbody');
  for (const member of members) {
    const row = element('tr');
    row.dataset.memberId = String(member.memberId);
    const identity = element('td');
    identity.append(memberIdentity(member));

    const actions = element('div', 'group-toolbar');
    if (group.isOwner && member.role !== 'owner') {
      actions.append(
        button(
          member.role === 'admin' ? 'Rétrograder' : 'Promouvoir',
          'button button--ghost button--small',
          'toggle-role'
        )
      );
    }
    if (group.isOwner) {
      actions.append(button('ELO', 'button button--ghost button--small', 'edit-elo'));
    }
    if (group.canManage && member.isGroupOnly) {
      actions.append(button('Code d’accès', 'button button--ghost button--small', 'regen-access'));
    }
    if (
      group.canManage &&
      member.role !== 'owner' &&
      (group.isOwner || member.role === 'member')
    ) {
      actions.append(button('Retirer', 'button button--danger button--small', 'remove-member'));
    }

    const actionCell = element('td');
    actionCell.append(actions);
    row.append(
      identity,
      element('td', '', roleLabel(member)),
      element('td', '', String(member.groupElo)),
      element('td', '', `${member.wins} / ${member.draws} / ${member.losses}`),
      (() => {
        const cell = element('td');
        cell.append(onlineLabel(member));
        return cell;
      })(),
      actionCell
    );
    body.append(row);
  }
  table.append(head, body);
  content.append(toolbar, card('Membres', table));
}

async function renderHistory(token = sectionToken) {
  const data = await api(`/api/groups/${groupId}/history?limit=20`);
  if (token !== sectionToken) return;
  content.replaceChildren();
  const games = data.games ?? [];
  const timeline = element('div', 'group-timeline');
  if (games.length === 0) {
    timeline.append(empty('Aucune partie terminée.'));
  } else {
    for (const game of games) {
      const item = element('article', 'group-timeline__item');
      const aborted = game.status === 'aborted' || game.result === '*';
      const outcome = aborted
        ? 'Annulée'
        : game.result === '1/2-1/2'
          ? 'Nulle'
          : (game.white.userId === currentUser?.id && game.result === '1-0') ||
              (game.black.userId === currentUser?.id && game.result === '0-1')
            ? 'Victoire'
            : 'Défaite';
      const badgeClass =
        outcome === 'Victoire'
          ? 'group-badge group-badge--rated'
          : 'group-badge';
      const head = element('div', 'group-timeline__head');
      head.append(
        element('span', badgeClass, outcome),
        element('time', 'group-timeline__date', formatDate(game.endedAt))
      );
      const body = element('div', 'group-timeline__body');
      body.append(
        element('strong', 'group-timeline__title', `${game.white.name} vs ${game.black.name}`),
        element(
          'span',
          'group-timeline__meta',
          aborted
            ? 'Partie annulée'
            : `${game.result} · ${game.groupRated ? 'Classée' : 'Amicale'}`
        )
      );
      item.append(head, body);
      if (!aborted) {
        const replay = element('a', 'button button--ghost button--small', 'Rejouer');
        replay.href = game.replayUrl;
        item.append(replay);
      }
      timeline.append(item);
    }
  }
  content.append(card('Historique', timeline));
}

const PUZZLE_LEVEL_LABELS = {
  very_easy: 'Très facile',
  easy: 'Facile',
  medium: 'Moyen',
  hard: 'Difficile',
  expert: 'Expert'
};

const PUZZLE_STATUS_LABELS = {
  not_started: 'Non commencé',
  in_progress: 'En cours',
  solved: 'Réussi',
  failed: 'Échoué',
  abandoned: 'Abandonné'
};

async function renderPuzzles(token = sectionToken) {
  const toolbar = element('div', 'group-toolbar');
  if (!currentUser?.isGroupOnly) {
    const create = element('a', 'button', 'Créer un problème');
    create.href = `/problems/create?groupId=${encodeURIComponent(groupId)}`;
    toolbar.append(create);
  }
  if (group.allowPublicPuzzles) {
    const publicLink = element('a', 'button button--ghost', 'Problèmes publics');
    publicLink.href = '/problems';
    toolbar.append(publicLink);
  }

  const data = await api(`/api/groups/${groupId}/puzzles`);
  if (token !== sectionToken) return;
  content.replaceChildren(toolbar);

  const list = element('div', 'group-list-rows');
  puzzles = data.puzzles ?? [];

  if (puzzles.length === 0) {
    list.append(empty('Aucun problème pour ce groupe pour le moment.'));
  }

  for (const puzzle of puzzles) {
    const row = element('div', 'group-game');
    row.dataset.puzzleId = puzzle.id;
    const main = element('div', 'group-game__main');
    const meta = element('span', 'group-game__meta', [
      PUZZLE_LEVEL_LABELS[puzzle.level] ?? puzzle.level,
      puzzle.theme ?? 'Sans thème',
      PUZZLE_STATUS_LABELS[puzzle.myStatus] ?? puzzle.myStatus ?? 'Non commencé'
    ].join(' · '));
    main.append(element('strong', 'group-game__title', puzzle.title), meta);

    const badge = element('span', `group-badge${puzzle.myStatus === 'solved' ? ' group-badge--rated' : ''}`, PUZZLE_STATUS_LABELS[puzzle.myStatus] ?? 'Non commencé');
    const actions = element('div', 'group-game__actions group-puzzle-actions');
    const open = element('a', 'button button--ghost button--small', 'Résoudre');
    open.href = puzzle.shareToken ? `/p/${encodeURIComponent(puzzle.shareToken)}` : `/problems/${encodeURIComponent(puzzle.id)}`;
    actions.append(open);
    if (puzzle.canManage) {
      actions.append(
        button('Suivi', 'button button--ghost button--small', 'view-puzzle'),
        button('Modifier', 'button button--ghost button--small', 'edit-puzzle'),
        button('Réinit. essais', 'button button--ghost button--small', 'reset-puzzle-attempts'),
        button('Supprimer', 'button button--danger button--small', 'delete-puzzle')
      );
    }
    row.append(main, badge, actions);
    list.append(row);
  }

  content.append(card('Problèmes du groupe', list));
}

async function openPuzzleSummary(puzzle) {
  try {
    const data = await api(`/api/puzzles/${encodeURIComponent(puzzle.id)}/attempts-summary`);
    const dialog = element('dialog', 'modal');
    const panel = element('div', 'modal__panel');
    panel.append(
      element('h2', 'modal__title', `Suivi : ${puzzle.title}`),
      element(
        'p',
        'modal__text',
        `${data.totals?.users ?? 0} joueur(s) · ${data.totals?.solved ?? 0} réussite(s) · ${data.totals?.failed ?? 0} échec(s) · ${data.totals?.abandoned ?? 0} abandon(s)`
      )
    );
    const list = element('div', 'group-list-rows');
    const attempts = data.attempts ?? [];
    if (attempts.length === 0) {
      list.append(empty('Aucun essai enregistré pour ce problème.'));
    }
    for (const item of attempts) {
      const row = element('div', 'group-game');
      const main = element('div', 'group-game__main');
      main.append(
        element('strong', 'group-game__title', item.displayName ?? `Joueur ${item.userId}`),
        element(
          'span',
          'group-game__meta',
          `${item.attempts} essai(s) · ${PUZZLE_STATUS_LABELS[item.status] ?? item.status}`
        )
      );
      row.append(main);
      list.append(row);
    }
    const actions = element('div', 'modal__actions');
    const closeButton = element('button', 'button button--ghost', 'Fermer');
    closeButton.type = 'button';
    const close = () => {
      if (dialog.open) dialog.close();
      dialog.remove();
    };
    closeButton.addEventListener('click', close);
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      close();
    });
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) close();
    });
    actions.append(closeButton);
    panel.append(list, actions);
    dialog.append(panel);
    document.body.append(dialog);
    dialog.showModal();
  } catch (error) {
    showToast(error.message, 'error');
  }
}

async function openEditPuzzleDialog(puzzle) {
  const levelOptions = Object.entries(PUZZLE_LEVEL_LABELS).map(([value, label]) => ({
    value,
    label
  }));
  const values = await openDialog({
    title: `Modifier ${puzzle.title}`,
    confirmLabel: 'Enregistrer',
    fields: [
      {
        name: 'title',
        label: 'Titre',
        value: puzzle.title,
        minLength: 2,
        maxLength: 80
      },
      {
        name: 'theme',
        label: 'Thème',
        value: puzzle.theme ?? '',
        maxLength: 60,
        required: false
      },
      {
        name: 'level',
        label: 'Niveau',
        type: 'select',
        options: levelOptions,
        value: puzzle.level
      },
      {
        name: 'fen',
        label: 'Position FEN',
        type: 'textarea',
        value: puzzle.fen
      },
      {
        name: 'solution',
        label: 'Solution (coups UCI séparés par des espaces)',
        type: 'textarea',
        value: (puzzle.solution ?? []).join(' ')
      }
    ]
  });
  if (!values) return;
  const token = sectionToken;

  try {
    await api(`/api/puzzles/${encodeURIComponent(puzzle.id)}`, {
      method: 'PATCH',
      body: {
        title: values.title.trim(),
        theme: values.theme.trim(),
        level: values.level,
        fen: values.fen.trim(),
        solution: values.solution.trim().split(/\s+/).filter(Boolean)
      }
    });
    showToast('Problème modifié.', 'success');
    if (token === sectionToken) await renderPuzzles(token);
  } catch (error) {
    showToast(error.message, 'error');
  }
}

async function deletePuzzle(puzzle) {
  const confirmed = await confirmAction({
    title: 'Supprimer ce problème',
    message: `${puzzle.title} et tous ses essais seront supprimés définitivement.`,
    confirmLabel: 'Supprimer',
    danger: true
  });
  if (!confirmed) return;
  const token = sectionToken;

  try {
    await api(`/api/puzzles/${encodeURIComponent(puzzle.id)}`, { method: 'DELETE' });
    showToast('Problème supprimé.', 'success');
    if (token === sectionToken) await renderPuzzles(token);
  } catch (error) {
    showToast(error.message, 'error');
  }
}

async function resetPuzzleAttempts(puzzle) {
  const confirmed = await confirmAction({
    title: 'Réinitialiser les essais',
    message: `Tous les essais enregistrés pour ${puzzle.title} seront supprimés.`,
    confirmLabel: 'Réinitialiser',
    danger: true
  });
  if (!confirmed) return;
  const token = sectionToken;

  try {
    await api(`/api/puzzles/${encodeURIComponent(puzzle.id)}/attempts/reset`, {
      method: 'POST'
    });
    showToast('Essais réinitialisés.', 'success');
    if (token === sectionToken) await renderPuzzles(token);
  } catch (error) {
    showToast(error.message, 'error');
  }
}

function renderSettings() {
  content.replaceChildren();
  const form = element('form', 'group-settings-form');
  form.id = 'group-settings-form';

  const name = element('input');
  name.id = 'group-settings-name';
  name.name = 'name';
  name.type = 'text';
  name.minLength = 2;
  name.maxLength = 30;
  name.value = group.name;
  name.required = true;

  const description = element('textarea');
  description.id = 'group-settings-description';
  description.name = 'description';
  description.maxLength = 200;
  description.rows = 3;
  description.value = group.description ?? '';

  const icon = element('select');
  icon.id = 'group-settings-icon';
  icon.name = 'icon';
  const icons = [
    ['knight', 'Cavalier'],
    ['rook', 'Tour'],
    ['queen', 'Dame'],
    ['king', 'Roi'],
    ['bishop', 'Fou'],
    ['pawn', 'Pion']
  ];
  for (const [value, label] of icons) {
    const option = element('option', '', label);
    option.value = value;
    option.selected = group.icon === value;
    icon.append(option);
  }
  if (group.iconUrl) {
    const custom = element('option', '', 'Icône personnalisée');
    custom.value = 'custom';
    custom.selected = group.icon === 'custom';
    icon.append(custom);
  }

  const kFactor = element('input');
  kFactor.id = 'group-settings-k';
  kFactor.name = 'kFactor';
  kFactor.type = 'number';
  kFactor.min = 8;
  kFactor.max = 64;
  kFactor.value = String(group.kFactor);
  kFactor.required = true;

  const field = (labelText, input) => {
    const wrapper = element('div', 'field');
    const label = element('label', '', labelText);
    label.htmlFor = input.id;
    wrapper.append(label, input);
    if (labelText === 'Facteur K') {
      wrapper.append(element('span', 'hint', '8 à 64.'));
    }
    if (labelText === 'ELO initial') {
      input.disabled = true;
      wrapper.append(element('span', 'hint', 'Figé après la création.'));
    }
    return wrapper;
  };

  const initialElo = element('input');
  initialElo.id = 'group-settings-initial-elo';
  initialElo.type = 'number';
  initialElo.value = String(group.initialElo);

  const allowPublicPuzzles = element('input');
  allowPublicPuzzles.id = 'group-settings-public-puzzles';
  allowPublicPuzzles.name = 'allowPublicPuzzles';
  allowPublicPuzzles.type = 'checkbox';
  allowPublicPuzzles.checked = Boolean(group.allowPublicPuzzles);
  const allowPublicWrapper = element('div', 'field field--checkbox');
  const allowPublicRow = element('label', 'checkbox-row');
  allowPublicRow.htmlFor = allowPublicPuzzles.id;
  const allowPublicText = element('span', 'checkbox-row__text');
  allowPublicText.append(
    element('strong', '', 'Problèmes publics'),
    element(
      'span',
      'hint',
      'Les membres du groupe, y compris les accès groupe, peuvent ouvrir les problèmes publics depuis l’onglet Problèmes.'
    )
  );
  allowPublicRow.append(allowPublicPuzzles, allowPublicText);
  allowPublicWrapper.append(allowPublicRow);

  const message = element('p', 'form-message');
  message.id = 'group-settings-message';
  message.hidden = true;
  message.setAttribute('role', 'alert');

  const submit = button('Enregistrer', 'button', 'save-settings');
  submit.type = 'submit';

  form.append(
    field('Nom', name),
    field('Description', description),
    field('Icône', icon),
    field('Facteur K', kFactor),
    field('ELO initial', initialElo),
    allowPublicWrapper,
    message,
    submit
  );

  if (group.isOwner) {
    const uploadWrapper = element('div', 'group-upload');
    const fileInput = element('input');
    fileInput.type = 'file';
    fileInput.accept = 'image/png,image/jpeg,image/webp';
    fileInput.id = 'group-settings-icon-upload';
    const uploadButton = button('Uploader l’icône', 'button button--ghost button--small');
    const hint = element('span', 'hint', 'PNG, JPEG ou WebP, 256 Ko maximum.');
    uploadButton.addEventListener('click', async () => {
      const file = fileInput.files?.[0];
      if (!file) {
        hint.textContent = 'Choisissez une image.';
        return;
      }
      if (file.size > 256 * 1024) {
        hint.textContent = 'Image trop volumineuse (256 Ko maximum).';
        return;
      }
      if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
        hint.textContent = 'Format non supporté.';
        return;
      }
      uploadButton.disabled = true;
      try {
        const response = await fetch(`/api/groups/${groupId}/icon`, {
          method: 'POST',
          headers: { 'content-type': file.type },
          body: file
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error ?? 'Upload impossible.');
        group = data.group;
        renderHeader();
        showToast('Icône mise à jour.', 'success');
        await refreshCurrentSection();
      } catch (error) {
        hint.textContent = error.message;
      } finally {
        uploadButton.disabled = false;
      }
    });
    uploadWrapper.append(fileInput, uploadButton, hint);
    form.insertBefore(uploadWrapper, message);
  }

  const settingsCard = card('Général', form);

  const accessCard = element('section', 'card group-panel');
  accessCard.append(
    element('h2', '', 'Accès au groupe'),
    element(
      'p',
      'hint',
      'Créez un accès pour un membre sans compte global. Un code à 8 caractères sera fourni.'
    ),
    button('Créer un accès', 'button button--ghost', 'create-access')
  );

  const codeCard = element('section', 'card group-panel');
  const codeRow = element('div', 'group-code-row');
  if (group.canManage && group.joinCode) {
    codeRow.append(
      element('span', 'group-code-box__value', group.joinCode),
      button('Régénérer le code', 'button button--ghost button--small', 'regenerate-code')
    );
  } else {
    codeRow.append(element('span', 'hint', 'Seuls les admins voient le code.'));
  }
  codeCard.append(element('h2', '', 'Code d’invitation'), codeRow);

  const danger = element('section', 'card group-panel group-danger');
  danger.append(element('h2', '', 'Zone sensible'));
  if (group.isOwner) {
    const deleteButton = button('Supprimer le groupe', 'button button--danger', 'delete-group');
    danger.append(
      element('p', 'hint', 'La suppression est définitive. Les comptes de groupe seront supprimés et les parties anonymisées.'),
      deleteButton
    );
  } else if (!currentUser?.isGroupOnly) {
    const leaveButton = button('Quitter le groupe', 'button button--danger', 'leave-group');
    danger.append(
      element('p', 'hint', 'Vous quitterez ce groupe et perdrez l’accès à ses parties.'),
      leaveButton
    );
  }

  const settingsTitle = element('header', 'group-section-title');
  settingsTitle.append(
    element('h1', '', 'Paramètres du groupe'),
    element('p', 'hint', 'Gérez le profil, le code d’invitation, les accès et la zone sensible.')
  );
  const settingsGrid = element('div', 'group-settings-grid');
  settingsGrid.append(settingsCard, codeCard, accessCard, danger);
  content.append(settingsTitle, settingsGrid);

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    clearFormMessage(message);
    if (!form.reportValidity()) return;
    setButtonBusy(submit, true, 'Enregistrement...');
    try {
      const data = await api(`/api/groups/${groupId}`, {
        method: 'PATCH',
        body: {
          name: name.value.trim(),
          description: description.value.trim(),
          icon: icon.value,
          kFactor: Number(kFactor.value),
          allowPublicPuzzles: allowPublicPuzzles.checked
        }
      });
      group = data.group;
      renderHeader();
      showToast('Paramètres enregistrés.', 'success');
    } catch (error) {
      setFormMessage(message, error.message, 'error');
    } finally {
      setButtonBusy(submit, false);
    }
  });
}

function openDialog({ title, text = '', fields = [], confirmLabel = 'Confirmer', danger = false }) {
  return new Promise((resolve) => {
    const dialog = element('dialog', 'modal');
    const panel = element('div', 'modal__panel');
    panel.append(element('h2', 'modal__title', title));
    if (text) panel.append(element('p', 'modal__text', text));

    const form = element('form', 'modal__form');
    form.noValidate = true;
    const inputs = {};

    for (const field of fields) {
      const wrapper = element('div', 'field');
      const id = `group-${field.name}`;
      const label = element('label', '', field.label);
      label.htmlFor = id;
      let input;

      if (field.type === 'select') {
        input = element('select');
        input.id = id;
        input.name = field.name;
        for (const option of field.options ?? []) {
          const node = element('option', '', option.label);
          node.value = option.value;
          if (option.value === field.value) node.selected = true;
          input.append(node);
        }
      } else if (field.type === 'textarea') {
        input = element('textarea');
        input.id = id;
        input.name = field.name;
        input.rows = 3;
        input.value = field.value ?? '';
        if (field.maxLength) input.maxLength = field.maxLength;
        if (field.placeholder) input.placeholder = field.placeholder;
      } else {
        input = element('input');
        input.id = id;
        input.name = field.name;
        input.type = field.type ?? 'text';
        input.value = field.value ?? '';
        if (field.min !== undefined && field.min !== null) input.min = field.min;
        if (field.max !== undefined && field.max !== null) input.max = field.max;
        if (field.minLength !== undefined && field.minLength !== null) input.minLength = field.minLength;
        if (field.maxLength !== undefined && field.maxLength !== null) input.maxLength = field.maxLength;
        if (field.placeholder) input.placeholder = field.placeholder;
      }
      if (field.required !== false) input.required = true;
      inputs[field.name] = input;
      wrapper.append(label, input);
      if (field.hint) wrapper.append(element('span', 'hint', field.hint));
      form.append(wrapper);
    }

    const message = element('p', 'form-message');
    message.hidden = true;
    message.setAttribute('role', 'alert');
    form.append(message);

    const actions = element('div', 'modal__actions');
    const cancel = element('button', 'button button--ghost', 'Annuler');
    cancel.type = 'button';
    const confirm = element('button', `button${danger ? ' button--danger' : ''}`, confirmLabel);
    confirm.type = 'submit';
    actions.append(cancel, confirm);
    form.append(actions);
    panel.append(form);
    dialog.append(panel);
    document.body.append(dialog);

    let settled = false;
    const close = (value) => {
      if (settled) return;
      settled = true;
      dialog.close();
      dialog.remove();
      resolve(value);
    };

    cancel.addEventListener('click', () => close(null));
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      close(null);
    });
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) close(null);
    });

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      if (!form.reportValidity()) return;
      const values = {};
      for (const [name, input] of Object.entries(inputs)) {
        values[name] = input.type === 'checkbox' ? input.checked : input.value;
      }
      close(values);
    });

    dialog.showModal();
    Object.values(inputs)[0]?.focus();
  });
}

function showCodeDialog(code) {
  return new Promise((resolve) => {
    const dialog = element('dialog', 'modal');
    const panel = element('div', 'modal__panel');
    panel.append(
      element('h2', 'modal__title', 'Code d’accès créé'),
      element('p', 'modal__text', 'Ce code ne sera plus affiché. Notez-le et transmettez-le au membre.'),
      element('p', 'group-code-box__value', code)
    );
    const actions = element('div', 'modal__actions');
    const copy = element('button', 'button', 'Copier');
    copy.type = 'button';
    copy.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(code);
        showToast('Code copié.', 'success');
      } catch {
        showToast('Copie indisponible.', 'error');
      }
    });
    let settled = false;
    const close = () => {
      if (settled) return;
      settled = true;
      if (dialog.open) dialog.close();
      dialog.remove();
      resolve();
    };
    const closeButton = element('button', 'button button--ghost', 'Fermer');
    closeButton.type = 'button';
    closeButton.addEventListener('click', close);
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      close();
    });
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) close();
    });
    actions.append(copy, closeButton);
    panel.append(actions);
    dialog.append(panel);
    document.body.append(dialog);
    dialog.showModal();
  });
}

async function openCreateGameDialog() {
  const botsData = await api('/api/bots');
  const botOptions = [
    { value: '', label: 'Aucun' },
    ...(botsData.bots ?? []).map((bot) => ({ value: bot.id, label: bot.name }))
  ];
  const values = await openDialog({
    title: 'Créer une partie',
    confirmLabel: 'Créer',
    fields: [
      {
        name: 'opponent',
        label: 'Adversaire',
        type: 'select',
        value: 'human',
        options: [
          { value: 'human', label: 'Membre du groupe' },
          { value: 'bot', label: 'Bot' }
        ]
      },
      {
        name: 'rated',
        label: 'Type',
        type: 'select',
        value: 'true',
        options: [
          { value: 'true', label: 'Classée (ELO groupe)' },
          { value: 'false', label: 'Amicale' }
        ]
      },
      {
        name: 'timeControl',
        label: 'Cadence',
        type: 'select',
        value: '10+0',
        options: [
          { value: 'none', label: 'Sans pendule' },
          { value: '5+0', label: '5 min' },
          { value: '10+0', label: '10 min' },
          { value: '15+10', label: '15 min + 10 s' },
          { value: '30+0', label: '30 min' }
        ]
      },
      {
        name: 'color',
        label: 'Couleur',
        type: 'select',
        value: 'random',
        options: [
          { value: 'w', label: 'Blancs' },
          { value: 'b', label: 'Noirs' },
          { value: 'random', label: 'Aléatoire' }
        ]
      },
      {
        name: 'botId',
        label: 'Bot',
        type: 'select',
        value: 'apprenti',
        options: botOptions
      }
    ]
  });
  if (!values) return;

  try {
    const data = await api(`/api/groups/${groupId}/games`, {
      method: 'POST',
      body: {
        opponent: values.opponent,
        rated: values.rated === 'true' && values.opponent !== 'bot',
        timeControl: values.timeControl,
        color: values.color,
        botId: values.botId
      }
    });
    showToast(values.opponent === 'bot' ? 'Partie lancée.' : 'Partie en attente créée.', 'success');
    if (data.game.status === 'waiting') {
      await switchTab('waiting', { force: true });
    } else {
      window.location.assign(`/game/${data.game.id}`);
    }
  } catch (error) {
    showToast(error.message, 'error');
  }
}

async function openCreateAccessDialog() {
  const values = await openDialog({
    title: 'Créer un accès au groupe',
    text: 'Le membre pourra se connecter avec le code fourni, sans créer de compte global.',
    confirmLabel: 'Créer l’accès',
    fields: [
      {
        name: 'displayName',
        label: 'Nom du membre',
        minLength: 2,
        maxLength: 30,
        placeholder: 'Prénom ou pseudo'
      }
    ]
  });
  if (!values) return;

  try {
    const data = await api(`/api/groups/${groupId}/access`, {
      method: 'POST',
      body: { displayName: values.displayName.trim() }
    });
    await refreshCurrentSection();
    await showCodeDialog(data.code);
  } catch (error) {
    showToast(error.message, 'error');
  }
}

async function openEloDialog(member) {
  const values = await openDialog({
    title: `Modifier l’ELO de ${member.displayName}`,
    text: `ELO actuel : ${member.groupElo}.`,
    confirmLabel: 'Enregistrer',
    fields: [
      {
        name: 'elo',
        label: 'Nouvel ELO',
        type: 'number',
        value: String(member.groupElo),
        min: 0,
        max: 9999
      }
    ]
  });
  if (!values) return;
  const token = sectionToken;

  try {
    await api(`/api/groups/${groupId}/members/${member.memberId}/elo`, {
      method: 'PATCH',
      body: { elo: Number(values.elo) }
    });
    showToast('ELO modifié.', 'success');
    if (token === sectionToken) await renderMembers(token);
  } catch (error) {
    showToast(error.message, 'error');
  }
}

async function regenerateJoinCode() {
  const confirmed = await confirmAction({
    title: 'Régénérer le code',
    message: 'L’ancien code ne fonctionnera plus. Les membres devront utiliser le nouveau code.',
    confirmLabel: 'Régénérer',
    danger: true
  });
  if (!confirmed) return;

  try {
    const data = await api(`/api/groups/${groupId}/regenerate-code`, {
      method: 'POST'
    });
    group = data.group;
    renderHeader();
    showToast('Code régénéré.', 'success');
    if (currentTab === 'settings') await refreshCurrentSection();
  } catch (error) {
    showToast(error.message, 'error');
  }
}

async function regenerateAccessCode(member) {
  const confirmed = await confirmAction({
    title: 'Régénérer le code d’accès',
    message: `L’ancien code de ${member.displayName} ne fonctionnera plus.`,
    confirmLabel: 'Régénérer',
    danger: true
  });
  if (!confirmed) return;

  try {
    const data = await api(
      `/api/groups/${groupId}/access/${member.memberId}/regenerate`,
      { method: 'POST' }
    );
    await showCodeDialog(data.code);
    showToast('Code d’accès régénéré.', 'success');
  } catch (error) {
    showToast(error.message, 'error');
  }
}

async function removeMember(member) {
  const confirmed = await confirmAction({
    title: 'Retirer ce membre',
    message: `${member.displayName} perdra l’accès au groupe.`,
    confirmLabel: 'Retirer',
    danger: true
  });
  if (!confirmed) return;
  const token = sectionToken;

  try {
    await api(`/api/groups/${groupId}/members/${member.memberId}`, {
      method: 'DELETE'
    });
    showToast('Membre retiré.', 'success');
    if (token === sectionToken) await renderMembers(token);
  } catch (error) {
    showToast(error.message, 'error');
  }
}

async function toggleRole(member) {
  const promoting = member.role !== 'admin';
  const confirmed = await confirmAction({
    title: promoting ? 'Promouvoir admin' : 'Rétrograder',
    message: promoting
      ? `${member.displayName} pourra gérer les membres et les paramètres.`
      : `${member.displayName} perdra ses droits admin.`,
    confirmLabel: promoting ? 'Promouvoir' : 'Rétrograder'
  });
  if (!confirmed) return;
  const token = sectionToken;

  try {
    await api(`/api/groups/${groupId}/members/${member.memberId}/role`, {
      method: 'PATCH',
      body: { role: promoting ? 'admin' : 'member' }
    });
    showToast('Rôle modifié.', 'success');
    if (token === sectionToken) await renderMembers(token);
  } catch (error) {
    showToast(error.message, 'error');
  }
}

async function deleteGroup() {
  const confirmed = await confirmAction({
    title: 'Supprimer le groupe',
    message: 'Cette action est définitive. Les comptes de groupe seront supprimés et les parties anonymisées.',
    confirmLabel: 'Supprimer définitivement',
    danger: true
  });
  if (!confirmed) return;

  try {
    await api(`/api/groups/${groupId}`, { method: 'DELETE' });
    showToast('Groupe supprimé.', 'success');
    window.location.assign('/groups');
  } catch (error) {
    showToast(error.message, 'error');
  }
}

async function leaveGroup() {
  const confirmed = await confirmAction({
    title: 'Quitter le groupe',
    message: 'Vous perdrez l’accès au groupe et à ses parties.',
    confirmLabel: 'Quitter',
    danger: true
  });
  if (!confirmed) return;

  try {
    await api(`/api/groups/${groupId}/leave`, { method: 'POST' });
    showToast('Groupe quitté.', 'success');
    window.location.assign('/groups');
  } catch (error) {
    showToast(error.message, 'error');
  }
}

async function handleAction(action, row) {
  const memberId = Number(row?.dataset.memberId ?? 0);
  const member = members.find((item) => item.memberId === memberId);
  const gameId = row?.dataset.gameId ?? '';
  const puzzleId = row?.dataset.puzzleId ?? '';
  const puzzle = puzzles.find((item) => item.id === puzzleId);

  if (action === 'create-game') return openCreateGameDialog();
  if (action === 'create-access') return openCreateAccessDialog();
  if (action === 'join-game') {
    try {
      await api(`/api/groups/${groupId}/games/${gameId}/join`, { method: 'POST' });
      window.location.assign(`/game/${gameId}`);
    } catch (error) {
      showToast(error.message, 'error');
    }
    return;
  }
  if (action === 'cancel-game') {
    try {
      await api(`/api/groups/${groupId}/games/${gameId}/cancel`, { method: 'POST' });
      showToast('Partie annulée.', 'success');
      await refreshCurrentSection();
    } catch (error) {
      showToast(error.message, 'error');
    }
    return;
  }
  if (action === 'regenerate-code') return regenerateJoinCode();
  if (action === 'delete-group') return deleteGroup();
  if (action === 'leave-group') return leaveGroup();
  if (action === 'view-puzzle') {
    if (puzzle) await openPuzzleSummary(puzzle);
    return;
  }
  if (action === 'edit-puzzle') {
    if (puzzle) await openEditPuzzleDialog(puzzle);
    return;
  }
  if (action === 'delete-puzzle') {
    if (puzzle) await deletePuzzle(puzzle);
    return;
  }
  if (action === 'reset-puzzle-attempts') {
    if (puzzle) await resetPuzzleAttempts(puzzle);
    return;
  }
  if (!member) return;

  if (action === 'edit-elo') return openEloDialog(member);
  if (action === 'toggle-role') return toggleRole(member);
  if (action === 'remove-member') return removeMember(member);
  if (action === 'regen-access') return regenerateAccessCode(member);
}

async function renderSection(tab, token) {
  if (tab === 'dashboard') return renderDashboard(token);
  if (tab === 'games') return renderGames(token);
  if (tab === 'waiting') return renderWaiting(token);
  if (tab === 'leaderboard') {
    const data = await api(`/api/groups/${groupId}/members`);
    if (token !== sectionToken) return;
    members = data.members;
    renderLeaderboard();
    return;
  }
  if (tab === 'members') return renderMembers(token);
  if (tab === 'puzzles') return renderPuzzles(token);
  if (tab === 'history') return renderHistory(token);
  if (tab === 'settings') return renderSettings();
  if (tab === 'access') return renderAccess();
}

async function refreshCurrentSection() {
  if (content.classList.contains('is-switching')) return;
  const token = ++sectionToken;
  try {
    await renderSection(currentTab, token);
    if (token === sectionToken) renderedTab = currentTab;
  } catch {
    // Un rafraichissement silencieux conserve le contenu existant.
  }
}

async function switchTab(tab, { animate = false, force = false } = {}) {
  const allowed = ['dashboard', 'games', 'waiting', 'leaderboard', 'members', 'history', 'settings', 'access', 'puzzles'];
  if (!allowed.includes(tab)) tab = 'dashboard';
  if ((tab === 'settings' || tab === 'access') && !group?.canManage) tab = 'dashboard';

  if (!force && currentTab === tab && renderedTab === tab) {
    renderTabs();
    return;
  }

  currentTab = tab;
  renderTabs();
  history.replaceState(null, '', sectionPath(tab));

  const token = ++sectionToken;
  const shouldAnimate = animate && !reduceMotion;
  if (shouldAnimate) {
    content.classList.remove('is-entering');
    content.classList.add('is-switching');
  }

  try {
    await renderSection(tab, token);
    if (token !== sectionToken) return;
    renderedTab = tab;

    if (shouldAnimate) {
      content.classList.remove('is-switching');
      void content.offsetWidth;
      content.classList.add('is-entering');
      setTimeout(() => {
        if (token === sectionToken) content.classList.remove('is-entering');
      }, 260);
    }
  } catch (error) {
    if (token !== sectionToken) return;
    content.classList.remove('is-switching', 'is-entering');
    if (shouldAnimate || renderedTab !== tab) {
      content.replaceChildren(element('p', 'hint', error.message));
    }
  }
}

async function loadGroup() {
  try {
    const data = await api(`/api/groups/${groupId}`);
    group = data.group;
    renderHeader();
    renderTabs();
    await switchTab(sectionFromPath());
  } catch (error) {
    header.replaceChildren(element('p', 'hint', error.message));
    header.removeAttribute('aria-busy');
    content.replaceChildren();
  }
}

document.addEventListener('click', (event) => {
  const target = event.target.closest('[data-action]');
  if (!target) return;
  const row = target.closest('[data-member-id], [data-game-id], [data-puzzle-id]');
  void handleAction(target.dataset.action, row);
});

for (const tab of tabs) {
  tab.addEventListener('click', (event) => {
    if (!tab.dataset.section) return;
    event.preventDefault();
    void switchTab(tab.dataset.section, { animate: true });
  });
}

setInterval(() => {
  if (document.visibilityState !== 'visible') return;
  if (document.querySelector('dialog[open]')) return;
  if (currentTab === 'members' || currentTab === 'leaderboard') {
    void refreshCurrentSection();
  }
}, 15000);

async function pollGames() {
  if (!group || !currentUser) return;
  if (document.visibilityState !== 'visible') return;
  if (document.querySelector('dialog[open]')) return;
  if (window.location.pathname.startsWith('/game/')) return;

  try {
    const data = await api(`/api/groups/${groupId}/games`);
    const mine = (data.active ?? []).find(
      (game) =>
        game.players?.w?.userId === currentUser.id ||
        game.players?.b?.userId === currentUser.id
    );
    if (mine && mine.status === 'active') {
      window.location.assign(`/game/${mine.id}`);
      return;
    }
    if (currentTab === 'games' || currentTab === 'waiting') {
      await refreshCurrentSection();
    }
  } catch {
    // Le polling reste silencieux.
  }
}

setInterval(() => {
  void pollGames();
}, 5000);

setupTabLinks();

async function init() {
  try {
    const session = await api('/api/auth/me');
    if (!session?.user) {
      window.location.assign(loginUrlForCurrentPage());
      return;
    }
    currentUser = session.user;
  } catch {
    window.location.assign(loginUrlForCurrentPage());
    return;
  }

  await loadGroup();
}

void init();