import { api } from './api.js';

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function renderGuest(slot) {
  const login = element('a', 'button button--ghost', 'Connexion');
  login.href = '/login';
  const register = element('a', 'button button--ghost', 'Inscription');
  register.href = '/register';
  slot.replaceChildren(login, register);
}

function renderUser(slot, user) {
  const profile = element('a', 'account-link');
  profile.href = '/profile';
  profile.append(
    element('span', 'account-name', user.username),
    element('span', 'account-elo', `${user.elo} ELO`)
  );

  const logout = element('button', 'button button--ghost button--small', 'Déconnexion');
  logout.type = 'button';
  logout.addEventListener('click', async () => {
    logout.disabled = true;
    try {
      await api('/api/auth/logout', { method: 'POST' });
      window.location.assign('/');
    } catch {
      logout.disabled = false;
      setFormMessage(messageFor(slot), 'La déconnexion a échoué. Réessayez.', 'error');
    }
  });

  slot.replaceChildren(profile, logout);
}

function messageFor(slot) {
  let message = slot.querySelector('.account-message');
  if (!message) {
    message = element('span', 'account-message form-message');
    message.setAttribute('role', 'alert');
    slot.append(message);
  }
  return message;
}

export async function initHeader() {
  const slot = document.getElementById('account-slot');
  if (!slot) return;

  try {
    const session = await api('/api/auth/me');
    if (session?.user) renderUser(slot, session.user);
    else renderGuest(slot);
  } catch {
    renderGuest(slot);
  }
}

export function setFormMessage(node, message, type = 'error') {
  if (!node) return;
  node.textContent = message;
  node.hidden = false;
  node.classList.toggle('form-message--error', type === 'error');
  node.classList.toggle('form-message--success', type === 'success');
}

export function clearFormMessage(node) {
  if (!node) return;
  node.textContent = '';
  node.hidden = true;
  node.classList.remove('form-message--error', 'form-message--success');
}

export function setButtonBusy(button, busy, label = 'Veuillez patienter...') {
  if (!button) return;
  if (busy) {
    if (!button.dataset.originalLabel) button.dataset.originalLabel = button.textContent;
    button.disabled = true;
    button.textContent = label;
  } else {
    button.disabled = false;
    if (button.dataset.originalLabel) {
      button.textContent = button.dataset.originalLabel;
      delete button.dataset.originalLabel;
    }
  }
}

export function formatDate(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('fr-FR', {
    day: 'numeric',
    month: 'long',
    year: 'numeric'
  }).format(date);
}

function closeAndResolve(dialog, resolve, value) {
  if (dialog.open) dialog.close();
  dialog.remove();
  resolve(value);
}

export function confirmAction({
  title = 'Confirmation',
  message = '',
  confirmLabel = 'Confirmer',
  cancelLabel = 'Annuler',
  danger = false
} = {}) {
  return new Promise((resolve) => {
    const dialog = element('dialog', 'modal');
    const panel = element('div', 'modal__panel');
    const heading = element('h2', 'modal__title', title);
    const text = element('p', 'modal__text', message);
    const actions = element('div', 'modal__actions');

    const cancel = element('button', 'button button--ghost', cancelLabel);
    cancel.type = 'button';

    const confirm = element(
      'button',
      `button${danger ? ' button--danger' : ''}`,
      confirmLabel
    );
    confirm.type = 'button';

    cancel.addEventListener('click', () => closeAndResolve(dialog, resolve, false));
    confirm.addEventListener('click', () => closeAndResolve(dialog, resolve, true));
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      closeAndResolve(dialog, resolve, false);
    });
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) closeAndResolve(dialog, resolve, false);
    });

    actions.append(cancel, confirm);
    panel.append(heading, text, actions);
    dialog.append(panel);
    document.body.append(dialog);
    dialog.showModal();
    confirm.focus();
  });
}

export function textPrompt({
  title = 'Modifier',
  label = 'Valeur',
  value = '',
  maxLength = 60,
  confirmLabel = 'Enregistrer'
} = {}) {
  return new Promise((resolve) => {
    const dialog = element('dialog', 'modal');
    const form = element('form', 'modal__panel');
    const heading = element('h2', 'modal__title', title);

    const field = element('div', 'field');
    const fieldId = `modal-input-${Date.now()}`;
    const inputLabel = element('label', '', label);
    inputLabel.htmlFor = fieldId;
    const input = element('input');
    input.id = fieldId;
    input.name = 'value';
    input.type = 'text';
    input.value = value;
    input.maxLength = maxLength;
    input.autocomplete = 'off';
    field.append(inputLabel, input);

    const actions = element('div', 'modal__actions');
    const cancel = element('button', 'button button--ghost', 'Annuler');
    cancel.type = 'button';
    const confirm = element('button', 'button', confirmLabel);
    confirm.type = 'submit';

    cancel.addEventListener('click', () => closeAndResolve(dialog, resolve, null));
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      if (!form.reportValidity()) return;
      closeAndResolve(dialog, resolve, input.value.trim());
    });
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      closeAndResolve(dialog, resolve, null);
    });
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) closeAndResolve(dialog, resolve, null);
    });

    actions.append(cancel, confirm);
    form.append(heading, field, actions);
    dialog.append(form);
    document.body.append(dialog);
    dialog.showModal();
    input.focus();
    input.select();
  });
}

export function showToast(message, type = 'info', duration = 4200) {
  let region = document.getElementById('toast-region');
  if (!region) {
    region = element('div', 'toast-region');
    region.id = 'toast-region';
    region.setAttribute('aria-live', 'polite');
    region.setAttribute('aria-atomic', 'false');
    document.body.append(region);
  }

  const toast = element('div', `toast toast--${type}`, message);
  toast.setAttribute('role', type === 'error' ? 'alert' : 'status');
  region.append(toast);

  requestAnimationFrame(() => toast.classList.add('is-visible'));

  setTimeout(() => {
    toast.classList.remove('is-visible');
    setTimeout(() => toast.remove(), 220);
  }, duration);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initHeader, { once: true });
} else {
  initHeader();
}