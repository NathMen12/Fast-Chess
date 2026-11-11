import { api, loginUrlForCurrentPage } from './api.js';
import {
  choiceAction,
  confirmAction,
  setFormMessage,
  showToast
} from './ui.js';

const messageElement = document.getElementById('friends-message');
const searchForm = document.getElementById('search-form');
const searchInput = document.getElementById('search-input');
const searchSubmit = document.getElementById('search-submit');
const searchResults = document.getElementById('search-results');
const requestsContainer = document.getElementById('friend-requests');
const friendsContainer = document.getElementById('friends-list');
const friendsCount = document.getElementById('friends-count');
const refreshButton = document.getElementById('refresh-friends');

let currentUser = null;
let friendsCache = [];

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function initials(name) {
  return String(name ?? '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join('');
}

function displayNameOf(user) {
  return user.displayName ?? user.username ?? 'Joueur';
}

function handleOf(user) {
  const value = user.handle ?? user.username ?? '';
  return String(value).replace(/^@/, '').toLowerCase();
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

function presenceDot(online) {
  const dot = element('span', `presence-dot${online ? ' is-online' : ''}`);
  dot.setAttribute('role', 'img');
  dot.setAttribute('aria-label', presenceLabel(online));
  dot.title = presenceLabel(online);
  return dot;
}

function presenceLabel(online) {
  return online ? 'En ligne' : 'Hors ligne';
}

function playerRow(user, actions) {
  const displayName = displayNameOf(user);
  const handle = handleOf(user);
  const row = element('article', 'friend-row');
  row.dataset.presenceUser = String(user.id);

  const main = element('div', 'friend-row__main');

  const avatarWrap = element('div', 'friend-row__avatar-wrap');
  const avatar = element('div', 'friend-row__avatar', initials(displayName));
  avatar.setAttribute('aria-hidden', 'true');
  avatarWrap.append(avatar, presenceDot(Boolean(user.online)));

  const identity = element('div', 'friend-row__identity');
  identity.append(
    element('span', 'friend-row__name', displayName),
    element('span', 'friend-row__handle', `@${handle}`)
  );

  const eloLabel =
    user.elo === null || user.elo === undefined ? 'Sans classement' : `${user.elo} ELO`;
  const elo = element('span', 'friend-row__elo', eloLabel);
  main.append(avatarWrap, identity, elo);
  row.append(main);

  if (actions) {
    const actionsNode = element('div', 'friend-row__actions');
    actionsNode.append(...actions);
    row.append(actionsNode);
  }

  return row;
}

function renderRequests(data) {
  requestsContainer.replaceChildren();

  if (data.incoming.length === 0 && data.outgoing.length === 0) {
    requestsContainer.append(
      element('p', 'friends-empty', 'Aucune demande en attente.')
    );
    return;
  }

  if (data.incoming.length > 0) {
    requestsContainer.append(element('h3', 'friends-subtitle', 'Demandes reçues'));
    for (const request of data.incoming) {
      const accept = element('button', 'button button--small', 'Accepter');
      accept.type = 'button';
      accept.addEventListener('click', () => acceptRequest(request, accept));

      const refuse = element('button', 'button button--ghost button--small', 'Refuser');
      refuse.type = 'button';
      refuse.addEventListener('click', () => refuseRequest(request, refuse));

      requestsContainer.append(playerRow(request.user, [accept, refuse]));
    }
  }

  if (data.outgoing.length > 0) {
    requestsContainer.append(element('h3', 'friends-subtitle', 'Demandes envoyées'));
    for (const request of data.outgoing) {
      const pending = element('span', 'badge', 'En attente');
      requestsContainer.append(playerRow(request.user, [pending]));
    }
  }
}

function updatePresenceDom(userId, online) {
  for (const row of document.querySelectorAll(`[data-presence-user="${userId}"]`)) {
    const dot = row.querySelector('.presence-dot');
    if (dot) {
      dot.classList.toggle('is-online', Boolean(online));
      dot.setAttribute('aria-label', presenceLabel(Boolean(online)));
      dot.title = presenceLabel(Boolean(online));
    }
    for (const button of row.querySelectorAll('[data-invite-button]')) {
      button.disabled = !online;
      button.title = online ? '' : 'Cet ami est hors ligne.';
    }
  }
}

function renderFriends(friends) {
  friendsCache = friends;
  friendsContainer.replaceChildren();
  friendsCount.textContent = String(friends.length);

  if (friends.length === 0) {
    friendsContainer.append(
      element(
        'p',
        'friends-empty',
        "Vous n'avez pas encore d'amis. Recherchez un joueur pour lui envoyer une demande."
      )
    );
    return;
  }

  for (const friend of friends) {
    const invite = element('button', 'button button--small', 'Inviter');
    invite.type = 'button';
    invite.dataset.inviteButton = 'true';
    invite.disabled = !friend.online;
    invite.title = friend.online ? '' : 'Cet ami est hors ligne.';
    invite.addEventListener('click', () => inviteFriend(friend));

    const remove = element('button', 'button button--ghost button--small', 'Retirer');
    remove.type = 'button';
    remove.addEventListener('click', () => removeFriend(friend));

    friendsContainer.append(playerRow(friend, [invite, remove]));
  }
}

function renderSearchResults(results) {
  searchResults.replaceChildren();

  if (results.length === 0) {
    searchResults.append(element('p', 'friends-empty', 'Aucun joueur trouvé.'));
    return;
  }

  for (const user of results) {
    const actions = [];
    if (user.relation === 'none') {
      const add = element('button', 'button button--small', 'Ajouter');
      add.type = 'button';
      add.addEventListener('click', () =>
        sendRequest(user.handle ?? user.username, add)
      );
      actions.push(add);
    } else if (user.relation === 'pending_out') {
      actions.push(element('span', 'badge', 'Demande envoyée'));
    } else if (user.relation === 'pending_in') {
      actions.push(element('span', 'badge', 'Demande reçue'));
    } else if (user.relation === 'friends') {
      actions.push(element('span', 'badge', 'Ami'));
    }
    searchResults.append(playerRow(user, actions));
  }
}

async function loadRequestsAndFriends() {
  try {
    const [friendsData, requestsData] = await Promise.all([
      api('/api/friends'),
      api('/api/friends/requests')
    ]);
    renderFriends(friendsData.friends);
    renderRequests(requestsData);
  } catch (error) {
    showError('Impossible de charger vos amis.', error);
  }
}

async function sendRequest(handle, button) {
  clearError();
  button.disabled = true;
  try {
    const data = await api('/api/friends/requests', {
      method: 'POST',
      body: { handle }
    });
    if (data.status === 'accepted') {
      showToast(`Vous êtes maintenant ami avec ${displayNameOf(data.friend)}.`, 'success');
    } else {
      showToast('Demande d’ami envoyée.');
    }
    await refreshAll();
    if (searchInput.value.trim()) await search(searchInput.value);
  } catch (error) {
    showError(error.message, error);
  } finally {
    button.disabled = false;
  }
}

async function acceptRequest(request, button) {
  clearError();
  button.disabled = true;
  try {
    await api(`/api/friends/requests/${request.id}/accept`, { method: 'POST' });
    showToast(`Vous êtes maintenant ami avec ${displayNameOf(request.user)}.`, 'success');
    await refreshAll();
  } catch (error) {
    showError(error.message, error);
  } finally {
    button.disabled = false;
  }
}

async function refuseRequest(request, button) {
  clearError();
  button.disabled = true;
  try {
    await api(`/api/friends/requests/${request.id}/decline`, { method: 'POST' });
    showToast('Demande refusée.');
    await refreshAll();
  } catch (error) {
    showError(error.message, error);
  } finally {
    button.disabled = false;
  }
}

async function inviteFriend(friend) {
  clearError();
  const mode = await choiceAction({
    title: `Inviter ${displayNameOf(friend)}`,
    message: 'Choisissez le type de partie à proposer.',
    choices: [
      { label: 'Partie personnalisée', value: 'custom', variant: 'primary' },
      { label: "Partie d'entraînement", value: 'training' }
    ]
  });

  if (!mode) return;

  try {
    await api('/api/invites', {
      method: 'POST',
      body: { friendId: friend.id, mode }
    });
    showToast(
      mode === 'custom'
        ? 'Invitation envoyée. La partie démarrera si elle est acceptée.'
        : "Invitation d'entraînement envoyée.",
      'success'
    );
  } catch (error) {
    showError(error.message, error);
  }
}

async function removeFriend(friend) {
  const confirmed = await confirmAction({
    title: 'Retirer cet ami ?',
    message: `${displayNameOf(friend)} sera retiré de votre liste d'amis.`,
    confirmLabel: 'Retirer',
    danger: true
  });
  if (!confirmed) return;

  try {
    await api(`/api/friends/${friend.id}`, { method: 'DELETE' });
    showToast('Ami retiré.');
    await refreshAll();
  } catch (error) {
    showError(error.message, error);
  }
}

async function search(query) {
  const value = String(query ?? '').trim();
  if (value.length < 2) {
    searchResults.replaceChildren(
      element('p', 'friends-empty', 'Deux caractères minimum.')
    );
    return;
  }

  searchSubmit.disabled = true;
  try {
    const data = await api(`/api/friends/search?q=${encodeURIComponent(value)}`);
    renderSearchResults(data.results);
  } catch (error) {
    showError(error.message, error);
  } finally {
    searchSubmit.disabled = false;
  }
}

async function refreshAll() {
  await loadRequestsAndFriends();
}

searchForm.addEventListener('submit', (event) => {
  event.preventDefault();
  clearError();
  void search(searchInput.value);
});

refreshButton.addEventListener('click', () => {
  refreshAll();
});

document.addEventListener('social:update', () => {
  refreshAll();
});

document.addEventListener('friend:presence', (event) => {
  const { userId, online } = event.detail ?? {};
  if (userId === undefined) return;
  updatePresenceDom(userId, online);
  const friend = friendsCache.find((entry) => entry.id === Number(userId));
  if (friend) friend.online = Boolean(online);
});

async function init() {
  try {
    const session = await api('/api/auth/me');
    if (!session.user) {
      window.location.assign(loginUrlForCurrentPage());
      return;
    }
    currentUser = session.user;
    document.title = 'Amis - Fast Chess';
    await loadRequestsAndFriends();
  } catch (error) {
    showError(error.message, error);
  }
}

void init();