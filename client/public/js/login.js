import { api, safeNextPath } from './api.js';
import { clearFormMessage, setButtonBusy, setFormMessage } from './ui.js';

const form = document.getElementById('login-form');
const message = document.getElementById('form-message');
const submit = document.getElementById('login-submit');
const handleInput = document.getElementById('handle');
const passwordInput = document.getElementById('password');
const registerLink = document.getElementById('register-link');
const groupCodeForm = document.getElementById('group-code-form');
const groupCodeInput = document.getElementById('group-code');
const groupCodeMessage = document.getElementById('group-code-message');
const groupCodeSubmit = document.getElementById('group-code-submit');

const next = safeNextPath('/');
if (registerLink) {
  registerLink.href = next === '/' ? '/register' : `/register?next=${encodeURIComponent(next)}`;
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  clearFormMessage(message);

  if (!form.reportValidity()) return;

  setButtonBusy(submit, true, 'Connexion...');

  try {
    await api('/api/auth/login', {
      method: 'POST',
      body: {
        handle: handleInput.value.trim(),
        password: passwordInput.value
      }
    });
    window.location.assign(next);
  } catch (error) {
    setFormMessage(message, error.message, 'error');
    passwordInput.value = '';
    passwordInput.focus();
  } finally {
    setButtonBusy(submit, false);
  }
});

if (groupCodeForm) {
  groupCodeInput.addEventListener('input', () => {
    groupCodeInput.value = groupCodeInput.value
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, 8);
  });

  groupCodeForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    clearFormMessage(groupCodeMessage);

    if (!groupCodeForm.reportValidity()) return;

    setButtonBusy(groupCodeSubmit, true, 'Connexion...');

    try {
      const data = await api('/api/groups/access/login', {
        method: 'POST',
        body: { code: groupCodeInput.value.trim() }
      });
      window.location.assign(`/groups/${data.group.id}`);
    } catch (error) {
      setFormMessage(groupCodeMessage, error.message, 'error');
      groupCodeInput.value = '';
      groupCodeInput.focus();
    } finally {
      setButtonBusy(groupCodeSubmit, false);
    }
  });
}