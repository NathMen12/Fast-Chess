import { api, safeNextPath } from './api.js';
import { clearFormMessage, setButtonBusy, setFormMessage } from './ui.js';

const form = document.getElementById('login-form');
const message = document.getElementById('form-message');
const submit = document.getElementById('login-submit');
const usernameInput = document.getElementById('username');
const passwordInput = document.getElementById('password');
const registerLink = document.getElementById('register-link');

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
        username: usernameInput.value.trim(),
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