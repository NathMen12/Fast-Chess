import { api, loginUrlForCurrentPage } from './api.js';
import { setButtonBusy, setFormMessage, showToast } from './ui.js';

const code = (window.location.pathname.split('/').filter(Boolean).at(-1) ?? '').toUpperCase();
const params = new URLSearchParams(window.location.search);

const loadingElement = document.getElementById('room-loading');
const errorElement = document.getElementById('room-error');
const errorTextElement = document.getElementById('room-error-text');
const rootElement = document.getElementById('room-root');
const titleElement = document.getElementById('room-title');
const subtitleElement = document.getElementById('room-subtitle');
const statusBadge = document.getElementById('room-status-badge');
const playersElement = document.getElementById('room-players');
const actionsElement = document.getElementById('room-actions');
const settingsElement = document.getElementById('room-settings');
const codeElement = document.getElementById('room-code-display');
const inviteInput = document.getElementById('invite-link');
const copyButton = document.getElementById('copy-link');
const messageElement = document.getElementById('room-message');

let room = null;
let currentUser = null;
let timeControls = [];
let savedGames = [];
let settingsBuilt = false;
let pollTimer = null;
let joining = false;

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

function showError(message, error) {
  if (error?.status === 401) {
    window.location.assign(loginUrlForCurrentPage());
    return;
  }
  errorTextElement.textContent = message;
  loadingElement.hidden = true;
  rootElement.hidden = true;
  errorElement.hidden = false;
}

function clearMessage() {
  messageElement.textContent = '';
  messageElement.hidden = true;
}

function setMessage(message, type = 'error') {
  setFormMessage(messageElement, message, type);
}

function colorLabel(value) {
  if (value === 'w') return 'Blancs';
  if (value === 'b') return 'Noirs';
  return 'Aléatoire';
}

function statusLabel(status) {
  if (status === 'active') return 'En cours';
  if (status === 'finished') return 'Terminée';
  return 'En attente';
}

async function ensureIdentity() {
  const session = await api('/api/auth/me');
  if (!session.user && !session.guest) {
    await api('/api/auth/guest', { method: 'POST' });
  }
  return session.user;
}

function renderPlayers() {
  playersElement.replaceChildren();
  const creator = element('article', 'room-player');
  const avatar = element('div', 'player-avatar', initials(room.creator.name));
  const identity = element('div', 'player-strip__identity');
  const text = element('div', 'player-strip__text');
  text.append(
    element('span', 'player-name', room.creator.name),
    element(
      'span',
      'player-elo',
      room.creator.isGuest
        ? 'Invité'
        : `Créateur · ${colorLabel(room.settings.effectiveColor)}`
    )
  );
  identity.append(avatar, text);
  creator.append(identity, element('span', 'badge', 'Créateur'));
  playersElement.append(creator);

  if (room.players) {
    const creatorColor = room.creator.color ?? (room.players.w.name === room.creator.name ? 'w' : 'b');
    const creatorIsWhite = creatorColor === 'w';
    const opponent = creatorIsWhite ? room.players.b : room.players.w;
    const opponentColor = creatorIsWhite ? 'b' : 'w';
    const row = element('article', 'room-player');
    const oppAvatar = element('div', 'player-avatar', initials(opponent.name));
    const oppIdentity = element('div', 'player-strip__identity');
    const oppText = element('div', 'player-strip__text');
    oppText.append(
      element('span', 'player-name', opponent.name),
      element('span', 'player-elo', colorLabel(opponentColor))
    );
    oppIdentity.append(oppAvatar, oppText);
    row.append(oppIdentity);
    playersElement.append(row);
  } else {
    const waiting = element('article', 'room-player room-player--waiting');
    const avatar = element('div', 'player-avatar', '?');
    const identity = element('div', 'player-strip__identity');
    const text = element('div', 'player-strip__text');
    text.append(
      element('span', 'player-name', "En attente d'un adversaire"),
      element('span', 'player-elo', 'Le lien ouvre cette salle')
    );
    identity.append(avatar, text);
    waiting.append(identity);
    playersElement.append(waiting);
  }
}

function renderActions() {
  actionsElement.replaceChildren();

  if (room.status === 'waiting' && room.canJoin) {
    const join = element('button', 'button button--block', 'Rejoindre la partie');
    join.type = 'button';
    join.addEventListener('click', () => joinRoom(join));
    actionsElement.append(join);
    return;
  }

  if (room.status === 'waiting' && room.viewer.isCreator) {
    actionsElement.append(
      element(
        'p',
        'room-note',
        "En attente d'un adversaire. Les réglages peuvent encore être modifiés."
      )
    );
    return;
  }

  if (room.status === 'active') {
    actionsElement.append(
      element('p', 'room-note', room.viewer.isPlayer ? 'La partie a démarré.' : 'Cette partie est déjà en cours.')
    );
    return;
  }

  if (room.status === 'finished') {
    actionsElement.append(element('p', 'room-note', 'Cette partie est terminée.'));
  }
}

function settingsRow(label, value) {
  const row = element('div', 'settings-row');
  row.append(element('span', 'settings-row__label', label), element('span', '', value));
  return row;
}

function renderReadOnlySettings() {
  settingsElement.replaceChildren();
  settingsElement.append(
    settingsRow('Créateur', room.creator.name),
    settingsRow('Cadence', room.settings.timeControl.label),
    settingsRow('Couleur', colorLabel(room.settings.effectiveColor)),
    settingsRow(
      'Partie chargée',
      room.settings.seed ? room.settings.seed.label : 'Aucune'
    ),
    settingsRow('Classement', 'Aucun ELO en jeu')
  );
}

function buildTimeControlSelect(selectedId) {
  const select = element('select');
  select.id = 'room-time-control';
  for (const control of timeControls) {
    const option = element('option', '', control.label);
    option.value = control.id;
    if (control.id === selectedId) option.selected = true;
    select.append(option);
  }
  return select;
}

function buildSettingsForm() {
  if (settingsBuilt) return;
  settingsBuilt = true;
  settingsElement.replaceChildren();

  const form = element('form', 'room-settings-form');
  form.noValidate = true;

  const colorField = element('div', 'field');
  const colorLabelElement = element('label', '', 'Vos pièces');
  colorLabelElement.htmlFor = 'room-color';
  const colorSelect = element('select');
  colorSelect.id = 'room-color';
  for (const [value, label] of [
    ['w', 'Blancs'],
    ['b', 'Noirs'],
    ['random', 'Aléatoire']
  ]) {
    const option = element('option', '', label);
    option.value = value;
    if (room.settings.colorPreference === value) option.selected = true;
    colorSelect.append(option);
  }
  colorField.append(colorLabelElement, colorSelect);

  const timeField = element('div', 'field');
  const timeLabel = element('label', '', 'Cadence');
  timeLabel.htmlFor = 'room-time-control';
  const timeSelect = buildTimeControlSelect(room.settings.timeControl.id);
  timeField.append(timeLabel, timeSelect);

  const seedField = element('div', 'field');
  const seedLabel = element('label', '', 'Partie sauvegardée');
  seedLabel.htmlFor = 'room-seed';
  const seedSelect = element('select');
  seedSelect.id = 'room-seed';
  const none = element('option', '', 'Aucune');
  none.value = '';
  seedSelect.append(none);

  if (!currentUser) {
    seedSelect.disabled = true;
    const option = element('option', '', 'Connexion requise');
    option.value = '';
    seedSelect.append(option);
  } else if (savedGames.length === 0) {
    seedSelect.disabled = true;
    const option = element('option', '', 'Aucune partie sauvegardée');
    option.value = '';
    seedSelect.append(option);
  } else {
    for (const game of savedGames) {
      const option = element('option', '', game.title || `Partie contre ${game.botName}`);
      option.value = game.id;
      if (room.settings.seed?.id === game.id) option.selected = true;
      seedSelect.append(option);
    }
  }
  seedField.append(seedLabel, seedSelect);

  const note = element(
    'p',
    'hint',
    room.settings.seed
      ? `La couleur sera celle de la partie chargée (${colorLabel(room.settings.seed.playerColor)}).`
      : 'Charger une partie sauvegardée impose la couleur du créateur.'
  );

  const save = element('button', 'button button--block', 'Enregistrer les réglages');
  save.type = 'submit';

  form.append(colorField, timeField, seedField, note, save);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    clearMessage();
    setButtonBusy(save, true, 'Enregistrement...');

    try {
      const response = await api(`/api/custom-games/${code}`, {
        method: 'PATCH',
        body: {
          color: colorSelect.value,
          timeControl: timeSelect.value,
          seedGameId: seedSelect.disabled ? null : seedSelect.value || null
        }
      });
      room = response.room;
      settingsBuilt = false;
      renderRoom();
      showToast('Réglages enregistrés.', 'success');
    } catch (error) {
      setMessage(error.message);
    } finally {
      setButtonBusy(save, false);
    }
  });

  settingsElement.append(form);
}

function renderSettings() {
  if (room.status === 'waiting' && room.viewer.isCreator) {
    buildSettingsForm();
  } else {
    settingsBuilt = false;
    renderReadOnlySettings();
  }
}

function renderRoom() {
  titleElement.textContent = `Salle ${room.code}`;
  subtitleElement.textContent = `${room.creator.name} vous invite à jouer.`;
  statusBadge.textContent = statusLabel(room.status);
  codeElement.textContent = room.code;
  inviteInput.value = `${window.location.origin}${room.invitePath}`;

  renderPlayers();
  renderActions();
  renderSettings();
}

async function joinRoom(button) {
  if (joining) return;
  joining = true;
  clearMessage();
  setButtonBusy(button, true, 'Connexion à la partie...');

  try {
    const data = await api(`/api/custom-games/${code}/join`, { method: 'POST' });
    window.location.assign(data.url ?? `/game/${data.game.id}`);
  } catch (error) {
    joining = false;
    setButtonBusy(button, false);
    if (error.status === 401) {
      window.location.assign(loginUrlForCurrentPage());
      return;
    }
    setMessage(error.message);
  }
}

async function refreshRoom() {
  try {
    const data = await api(`/api/custom-games/${code}`);
    room = data.room;

    if (room.status === 'active') {
      if (room.viewer.isPlayer && room.gameId) {
        stopPolling();
        window.location.assign(`/game/${room.gameId}`);
        return;
      }
      stopPolling();
    } else if (room.status === 'finished') {
      stopPolling();
    }

    renderRoom();
  } catch (error) {
    stopPolling();
    if (error.status !== 404) setMessage(error.message);
  }
}

function startPolling() {
  if (pollTimer) return;
  pollTimer = setInterval(refreshRoom, 1500);
}

function stopPolling() {
  if (!pollTimer) return;
  clearInterval(pollTimer);
  pollTimer = null;
}

async function copyLink() {
  const link = inviteInput.value;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(link);
    } else {
      inviteInput.select();
      document.execCommand('copy');
    }
    showToast('Lien copié.', 'success');
  } catch {
    inviteInput.select();
    showToast('Sélectionnez le lien pour le copier.', 'error');
  }
}

if (!/^[A-HJ-NP-Z2-9]{6}$/.test(code)) {
  showError('Code de salle invalide.');
} else {
  copyButton.addEventListener('click', copyLink);

  (async () => {
    try {
      currentUser = await ensureIdentity();
      const [controlsResponse, roomResponse] = await Promise.all([
        api('/api/time-controls'),
        api(`/api/custom-games/${code}`)
      ]);
      timeControls = controlsResponse.controls;
      room = roomResponse.room;

      if (currentUser && room.viewer.isCreator) {
        const saved = await api('/api/saved-games');
        savedGames = saved.games;
      }

      loadingElement.hidden = true;
      rootElement.hidden = false;
      renderRoom();

      if (room.status === 'active' && room.viewer.isPlayer && room.gameId) {
        window.location.assign(`/game/${room.gameId}`);
        return;
      }

      if (room.status === 'waiting') {
        startPolling();
        if (room.canJoin && params.get('join') === '1') {
          const button = actionsElement.querySelector('button');
          await joinRoom(button);
        }
      }
    } catch (error) {
      if (error.status === 404) showError('Cette salle est introuvable ou a expiré.');
      else showError(error.message, error);
    }
  })();
}

window.addEventListener('pagehide', stopPolling);