import { api, loginUrlForCurrentPage } from './api.js';
import {
  clearFormMessage,
  confirmAction,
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
const leaderboardForm = document.getElementById('leaderboard-visibility-form');
const leaderboardSelect = document.getElementById('settings-leaderboard-hidden');
const leaderboardHint = document.getElementById('settings-leaderboard-hint');
const leaderboardMessage = document.getElementById('settings-leaderboard-message');
const leaderboardSubmit = document.getElementById('settings-leaderboard-submit');

let currentAccount = null;

function applyAccount(account) {
  currentAccount = account;
  handleElement.textContent = `Identifiant : @${account.handle}`;
  displayNameInput.value = account.displayName;
  leaderboardSelect.value = account.leaderboardHidden ? 'hidden' : 'visible';
  leaderboardHint.textContent = account.leaderboardHidden
    ? 'Votre compte est actuellement masqué dans le classement mondial.'
    : 'Votre compte apparaît actuellement dans le classement mondial.';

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

leaderboardForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  clearFormMessage(leaderboardMessage);

  if (!leaderboardForm.reportValidity()) return;

  setButtonBusy(leaderboardSubmit, true, 'Enregistrement...');

  try {
    const data = await api('/api/account/leaderboard-visibility', {
      method: 'PATCH',
      body: { hidden: leaderboardSelect.value === 'hidden' }
    });
    applyAccount(data.user);
    showToast('Visibilité du classement enregistrée.', 'success');
  } catch (error) {
    setFormMessage(leaderboardMessage, error.message, 'error');
  } finally {
    setButtonBusy(leaderboardSubmit, false);
  }
});

const passwordForm = document.getElementById('password-form');
const currentPasswordInput = document.getElementById('settings-current-password');
const newPasswordInput = document.getElementById('settings-new-password');
const passwordConfirmationInput = document.getElementById('settings-password-confirmation');
const passwordMessage = document.getElementById('settings-password-message');
const passwordSubmit = document.getElementById('settings-password-submit');

passwordForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  clearFormMessage(passwordMessage);

  if (!passwordForm.reportValidity()) return;

  if (newPasswordInput.value !== passwordConfirmationInput.value) {
    setFormMessage(
      passwordMessage,
      'Les deux nouveaux mots de passe ne correspondent pas.',
      'error'
    );
    passwordConfirmationInput.value = '';
    passwordConfirmationInput.focus();
    return;
  }

  setButtonBusy(passwordSubmit, true, 'Modification...');

  try {
    await api('/api/account/password', {
      method: 'POST',
      body: {
        currentPassword: currentPasswordInput.value,
        newPassword: newPasswordInput.value
      }
    });
    showToast('Mot de passe modifié. Reconnexion des sessions...', 'success');
    setTimeout(() => window.location.reload(), 600);
  } catch (error) {
    setFormMessage(passwordMessage, error.message, 'error');
    if (error.status === 401) {
      currentPasswordInput.value = '';
      currentPasswordInput.focus();
    } else {
      newPasswordInput.focus();
    }
    setButtonBusy(passwordSubmit, false);
  }
});

const deleteForm = document.getElementById('delete-account-form');
const deletePasswordInput = document.getElementById('settings-delete-password');
const deleteConfirmationInput = document.getElementById('settings-delete-confirmation');
const deleteMessage = document.getElementById('settings-delete-message');
const deleteSubmit = document.getElementById('settings-delete-submit');

deleteForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  clearFormMessage(deleteMessage);

  if (!deleteForm.reportValidity()) return;

  if (deleteConfirmationInput.value.trim() !== 'SUPPRIMER') {
    setFormMessage(deleteMessage, 'Saisissez SUPPRIMER pour confirmer la suppression.', 'error');
    deleteConfirmationInput.focus();
    return;
  }

  const confirmed = await confirmAction({
    title: 'Supprimer le compte',
    message:
      'Cette action est définitive. Vos parties de bot seront supprimées et vos autres ' +
      'parties anonymisées. Voulez-vous vraiment supprimer votre compte ?',
    confirmLabel: 'Supprimer définitivement',
    danger: true
  });
  if (!confirmed) return;

  setButtonBusy(deleteSubmit, true, 'Suppression...');

  try {
    await api('/api/account', {
      method: 'DELETE',
      body: {
        password: deletePasswordInput.value,
        confirmation: 'SUPPRIMER'
      }
    });
    showToast('Compte supprimé.', 'success');
    window.location.assign('/');
  } catch (error) {
    setFormMessage(deleteMessage, error.message, 'error');
    deletePasswordInput.value = '';
    deletePasswordInput.focus();
    setButtonBusy(deleteSubmit, false);
  }
});

void loadAccount();