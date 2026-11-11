import { api, loginUrlForCurrentPage } from './api.js';
import {
  clearFormMessage,
  formatDate,
  setButtonBusy,
  setFormMessage,
  showToast
} from './ui.js';

const handleElement = document.getElementById('settings-handle');
const form = document.getElementById('display-name-form');
const displayNameInput = document.getElementById('settings-display-name');
const hint = document.getElementById('settings-display-name-hint');
const message = document.getElementById('settings-display-name-message');
const submit = document.getElementById('settings-display-name-submit');

let currentAccount = null;

function applyAccount(account) {
  currentAccount = account;
  handleElement.textContent = `Identifiant : @${account.handle}`;
  displayNameInput.value = account.displayName;

  const nextChangeAt = account.nextDisplayNameChangeAt;
  const locked = Boolean(nextChangeAt);

  displayNameInput.disabled = locked;
  submit.disabled = locked;

  if (locked) {
    hint.textContent = `Prochain changement possible le ${formatDate(nextChangeAt)}.`;
  } else {
    hint.textContent = 'Changement disponible.';
  }
}

async function loadAccount() {
  try {
    const data = await api('/api/account');
    applyAccount(data.user);
  } catch (error) {
    if (error.status === 401) {
      window.location.assign(loginUrlForCurrentPage());
      return;
    }
    setFormMessage(message, error.message, 'error');
  }
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  clearFormMessage(message);

  if (!form.reportValidity()) return;

  setButtonBusy(submit, true, 'Enregistrement...');

  try {
    const data = await api('/api/account/display-name', {
      method: 'PATCH',
      body: { displayName: displayNameInput.value.trim() }
    });
    applyAccount(data.user);
    showToast('Nom affiché enregistré.', 'success');
  } catch (error) {
    if (error.status === 409 && error.code === 'display_name_cooldown') {
      const nextChangeAt = error.details?.nextChangeAt;
      if (nextChangeAt) {
        applyAccount({ ...currentAccount, nextDisplayNameChangeAt: nextChangeAt });
      }
    }
    setFormMessage(message, error.message, 'error');
  } finally {
    setButtonBusy(submit, false);
  }
});

void loadAccount();