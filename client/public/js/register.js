import { api, safeNextPath } from './api.js';
import { clearFormMessage, setButtonBusy, setFormMessage } from './ui.js';

const form = document.getElementById('register-form');
const message = document.getElementById('form-message');
const submit = document.getElementById('register-submit');
const displayNameInput = document.getElementById('display-name');
const handleInput = document.getElementById('handle');
const passwordInput = document.getElementById('password');
const confirmationInput = document.getElementById('password-confirmation');
const loginLink = document.getElementById('login-link');

const next = safeNextPath('/');
if (loginLink) {
  loginLink.href = next === '/' ? '/login' : `/login?next=${encodeURIComponent(next)}`;
}

let handleTouched = false;

function deriveHandle(value) {
  return value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 20);
}

displayNameInput.addEventListener('input', () => {
  if (handleTouched) return;
  handleInput.value = deriveHandle(displayNameInput.value);
});

handleInput.addEventListener('input', () => {
  handleTouched = true;
  handleInput.value = handleInput.value
    .toLowerCase()
    .replace(/^@/, '')
    .replace(/[^a-z0-9_-]/g, '');
});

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
        displayName: displayNameInput.value.trim(),
        handle: handleInput.value.trim(),
        password: passwordInput.value
      }
    });
    window.location.assign(next);
  } catch (error) {
    setFormMessage(message, error.message, 'error');
    if (error.code === 'invalid_password') {
      passwordInput.focus();
    } else if (error.code === 'invalid_handle' || error.code === 'conflict') {
      handleInput.focus();
    } else {
      displayNameInput.focus();
    }
  } finally {
    setButtonBusy(submit, false);
  }
});