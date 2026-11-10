import { api, safeNextPath } from './api.js';
import { clearFormMessage, setButtonBusy, setFormMessage } from './ui.js';

const form = document.getElementById('register-form');
const message = document.getElementById('form-message');
const submit = document.getElementById('register-submit');
const usernameInput = document.getElementById('username');
const passwordInput = document.getElementById('password');
const confirmationInput = document.getElementById('password-confirmation');
const loginLink = document.getElementById('login-link');

const next = safeNextPath('/');
if (loginLink) {
  loginLink.href = next === '/' ? '/login' : `/login?next=${encodeURIComponent(next)}`;
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  clearFormMessage(message);

  if (!form.reportValidity()) return;

  if (passwordInput.value !== confirmationInput.value) {
    setFormMessage(message, 'Les deux mots de passe ne correspondent pas.', 'error');
    confirmationInput.value = '';
    confirmationInput.focus();
    return;
  }

  setButtonBusy(submit, true, 'Création...');

  try {
    await api('/api/auth/register', {
      method: 'POST',
      body: {
        username: usernameInput.value.trim(),
        password: passwordInput.value
      }
    });
    window.location.assign(next);
  } catch (error) {
    setFormMessage(message, error.message, 'error');
    if (error.code === 'invalid_password') {
      passwordInput.focus();
    } else {
      usernameInput.focus();
    }
  } finally {
    setButtonBusy(submit, false);
  }
});