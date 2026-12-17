import { api, loginUrlForCurrentPage } from './api.js';
import { setButtonBusy, setFormMessage } from './ui.js';

const createForm = document.getElementById('create-form');
const joinForm = document.getElementById('join-form');
const colorInputs = [...document.querySelectorAll('input[name="color"]')];
const timeControlsContainer = document.getElementById('time-controls');
const seedSelect = document.getElementById('seed-game');
const seedHelp = document.getElementById('seed-help');
const createSubmit = document.getElementById('create-submit');
const roomCodeInput = document.getElementById('room-code');
const messageElement = document.getElementById('custom-message');

let currentUser = null;
let creating = false;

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
  messageElement.classList.remove('form-message--error', 'form-message--success');
}

async function ensureIdentity() {
  const session = await api('/api/auth/me');
  if (!session.user && !session.guest) {
    await api('/api/auth/guest', { method: 'POST' });
  }
  return session.user;
}

function selectedValue(name, fallback) {
  const selected = document.querySelector(`input[name="${name}"]:checked`);
  return selected?.value ?? fallback;
}

function populateTimeControls(controls) {
  timeControlsContainer.replaceChildren();
  for (const control of controls) {
    const label = document.createElement('label');
    label.className = 'time-option';

    const input = document.createElement('input');
    input.type = 'radio';
    input.name = 'timeControl';
    input.value = control.id;
    input.checked = control.id === '10+0';

    const body = document.createElement('span');
    body.className = 'time-option__body';

    const title = document.createElement('strong');
    title.textContent = control.label;

    const meta = document.createElement('small');
    if (!control.initialMs) {
      meta.textContent = 'Sans horloge';
    } else if (control.incrementMs) {
      meta.textContent = `+${Math.round(control.incrementMs / 1000)} s par coup`;
    } else {
      meta.textContent = 'Sans incrément';
    }

    body.append(title, meta);
    label.append(input, body);
    timeControlsContainer.append(label);
  }
  if (!timeControlsContainer.querySelector('input:checked')) {
    timeControlsContainer.querySelector('input')?.click();
  }
}

function populateSeedGames(sessionUser, savedGames) {
  seedSelect.replaceChildren();

  const none = document.createElement('option');
  none.value = '';
  none.textContent = 'Aucune';
  seedSelect.append(none);

  if (!sessionUser) {
    seedSelect.disabled = true;
    seedHelp.replaceChildren(
      document.createTextNode('Connectez-vous pour charger une de vos parties sauvegardées. ')
    );
    const link = document.createElement('a');
    link.href = '/login?next=%2Fcustom';
    link.textContent = 'Se connecter';
    seedHelp.append(link);
    return;
  }

  seedSelect.disabled = false;
  seedHelp.textContent =
    'La couleur du créateur sera celle de la partie sauvegardée. La partie chargée doit être en pause.';

  if (savedGames.length === 0) {
    const option = document.createElement('option');
    option.value = '';
    option.textContent = 'Aucune partie sauvegardée disponible';
    seedSelect.append(option);
    seedSelect.disabled = true;
    return;
  }

  for (const game of savedGames) {
    const option = document.createElement('option');
    option.value = game.id;
    option.textContent = game.title || `Partie contre ${game.botName}`;
    seedSelect.append(option);
  }
}

async function init() {
  try {
    currentUser = await ensureIdentity();
    const [controlsResponse, savedResponse] = await Promise.all([
      api('/api/time-controls'),
      currentUser ? api('/api/saved-games') : Promise.resolve({ games: [] })
    ]);

    populateTimeControls(controlsResponse.controls ?? []);
    populateSeedGames(currentUser, savedResponse.games ?? []);
  } catch (error) {
    showError('Impossible de préparer la page.', error);
  }
}

createForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (creating) return;
  clearError();

  if (!createForm.reportValidity()) return;

  creating = true;
  setButtonBusy(createSubmit, true, 'Création...');

  try {
    const seedGameId = seedSelect.disabled ? null : seedSelect.value || null;
    const data = await api('/api/custom-games', {
      method: 'POST',
      body: {
        color: selectedValue('color', 'w'),
        timeControl: selectedValue('timeControl', '10+0'),
        seedGameId
      }
    });
    window.location.assign(data.url ?? data.room.invitePath);
  } catch (error) {
    creating = false;
    setButtonBusy(createSubmit, false);
    showError(error.message, error);
  }
});

joinForm.addEventListener('submit', (event) => {
  event.preventDefault();
  clearError();

  if (!joinForm.reportValidity()) return;

  const code = roomCodeInput.value.trim().toUpperCase();
  if (!/^[A-HJ-NP-Z2-9]{6}$/.test(code)) {
    showError('Le code doit contenir six caractères valides.');
    roomCodeInput.focus();
    return;
  }

  window.location.assign(`/room/${code}?join=1`);
});

roomCodeInput.addEventListener('input', () => {
  roomCodeInput.value = roomCodeInput.value.toUpperCase().replace(/[^A-HJ-NP-Z2-9]/g, '');
});

void init();
