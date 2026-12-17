import { api, loginUrlForCurrentPage } from './api.js';
import {
  clearFormMessage,
  setButtonBusy,
  setFormMessage,
  showToast
} from './ui.js';

const mode = document.body.dataset.mode === 'join' ? 'join' : 'create';
const createForm = document.getElementById('group-create-form');
const createMessage = document.getElementById('group-create-message');
const createSubmit = document.getElementById('group-create-submit');
const joinForm = document.getElementById('group-join-form');
const joinMessage = document.getElementById('group-join-message');
const joinCode = document.getElementById('group-join-code');
const joinSubmit = document.getElementById('group-join-submit');

async function requireGlobalUser() {
  try {
    const session = await api('/api/auth/me');
    if (!session?.user) {
      window.location.assign(loginUrlForCurrentPage());
      return null;
    }
    if (session.user.isGroupOnly) {
      window.location.assign('/groups');
      return null;
    }
    return session.user;
  } catch {
    window.location.assign(loginUrlForCurrentPage());
    return null;
  }
}

async function init() {
  const user = await requireGlobalUser();
  if (!user) return;

  if (mode === 'create' && createForm) {
    createForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      clearFormMessage(createMessage);
      if (!createForm.reportValidity()) return;

      setButtonBusy(createSubmit, true, 'Création...');
      try {
        const data = await api('/api/groups', {
          method: 'POST',
          body: {
            name: document.getElementById('group-name').value.trim(),
            icon: document.getElementById('group-icon').value,
            description: document.getElementById('group-description').value.trim(),
            initialElo: Number(document.getElementById('group-initial-elo').value),
            kFactor: Number(document.getElementById('group-k').value)
          }
        });
        showToast('Groupe créé.', 'success');
        window.location.assign(`/groups/${data.group.id}`);
      } catch (error) {
        setFormMessage(createMessage, error.message, 'error');
        setButtonBusy(createSubmit, false);
      }
    });
  }

  if (mode === 'join' && joinForm) {
    joinCode.addEventListener('input', () => {
      joinCode.value = joinCode.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
    });

    joinForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      clearFormMessage(joinMessage);
      if (!joinForm.reportValidity()) return;

      setButtonBusy(joinSubmit, true, 'Connexion...');
      try {
        const data = await api('/api/groups/join', {
          method: 'POST',
          body: { code: joinCode.value.trim() }
        });
        showToast('Groupe rejoint.', 'success');
        window.location.assign(`/groups/${data.group.id}`);
      } catch (error) {
        setFormMessage(joinMessage, error.message, 'error');
        setButtonBusy(joinSubmit, false);
      }
    });
  }
}

void init();