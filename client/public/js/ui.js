import { io } from '/socket.io/socket.io.esm.min.js';
import { api } from './api.js';
import './version.js';
import './page-transitions.js';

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
  const profile = element(user.isGroupOnly ? 'span' : 'a', 'account-link');
  if (!user.isGroupOnly) profile.href = '/profile';
  profile.append(element('span', 'account-name', user.displayName));
  profile.append(
    element(
      'span',
      'account-elo',
      user.isGroupOnly
        ? 'Compte de groupe'
        : `@${user.handle} · ${user.elo} ELO`
    )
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

  initMobileMenu();

  try {
    const session = await api('/api/auth/me');
    if (session?.user) {
      renderUser(slot, session.user);
      ensureNavLinks(
        true,
        Boolean(session.user.isAdmin),
        Boolean(session.user.isGroupOnly)
      );
      initSocial();
    } else {
      renderGuest(slot);
      ensureNavLinks(false, false, false);
    }
  } catch {
    renderGuest(slot);
    ensureNavLinks(false, false, false);
  }
}

function initMobileMenu() {
  const inner = document.querySelector('.site-header__inner');
  const nav = document.querySelector('.site-nav');
  if (!inner || !nav || inner.querySelector('.nav-toggle')) return;

  nav.id = 'site-navigation';

  const toggle = element('button', 'nav-toggle');
  toggle.type = 'button';
  toggle.setAttribute('aria-controls', 'site-navigation');
  toggle.setAttribute('aria-expanded', 'false');
  toggle.setAttribute('aria-label', 'Ouvrir le menu');

  for (let index = 0; index < 3; index += 1) {
    toggle.append(element('span', 'nav-toggle__bar'));
  }

  inner.append(toggle);

  const setOpen = (open) => {
    const value = Boolean(open);
    nav.classList.toggle('is-open', value);
    toggle.setAttribute('aria-expanded', String(value));
    toggle.setAttribute('aria-label', value ? 'Fermer le menu' : 'Ouvrir le menu');
  };

  toggle.addEventListener('click', () => {
    setOpen(toggle.getAttribute('aria-expanded') !== 'true');
  });

  nav.addEventListener('click', (event) => {
    if (event.target.closest('a')) setOpen(false);
  });

  document.addEventListener('click', (event) => {
    if (toggle.getAttribute('aria-expanded') !== 'true') return;
    if (nav.contains(event.target) || toggle.contains(event.target)) return;
    setOpen(false);
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') setOpen(false);
  });

  window.addEventListener('resize', () => {
    if (window.innerWidth > 900) setOpen(false);
  });
}

function ensureNavLinks(loggedIn, isAdmin = false, isGroupOnly = false) {
  const list = document.querySelector('.site-nav__list');
  if (!list) return;

  const links = [
    {
      className: 'nav-home',
      href: '/',
      label: 'Accueil',
      groupOnlyHidden: true
    },
    {
      className: 'nav-training',
      href: '/training',
      label: 'Entraînement',
      groupOnlyHidden: true
    },
    {
      className: 'nav-problems',
      href: '/problems',
      label: 'Problèmes',
      groupOnlyHidden: true
    },
    {
      className: 'nav-ranked',
      href: '/ranked',
      label: 'Classé',
      groupOnlyHidden: true
    },
    {
      className: 'nav-custom',
      href: '/custom',
      label: 'Personnalisée',
      groupOnlyHidden: true
    },
    {
      className: 'nav-groups',
      href: '/groups',
      label: 'Groupes',
      authOnly: true
    },
    {
      className: 'nav-leaderboard',
      href: '/leaderboard',
      label: 'Classement',
      globalOnly: true
    },
    {
      className: 'nav-friends',
      href: '/friends',
      label: 'Amis',
      globalOnly: true
    },
    {
      className: 'nav-settings',
      href: '/settings',
      label: 'Paramètres',
      globalOnly: true
    },
    {
      className: 'nav-admin',
      href: '/admin',
      label: 'Admin',
      adminOnly: true
    }
  ];

  for (const definition of links) {
    const byClass = list.querySelector(`.${definition.className}`);
    const byHref = [...list.querySelectorAll('a')].find(
      (link) => link.getAttribute('href') === definition.href
    );
    const existing = byClass ?? byHref?.closest('li') ?? null;
    let allowed = true;

    if (definition.adminOnly) {
      allowed = loggedIn && isAdmin;
    } else if (definition.globalOnly) {
      allowed = loggedIn && !isGroupOnly;
    } else if (definition.authOnly) {
      allowed = loggedIn;
    } else if (definition.groupOnlyHidden) {
      allowed = !isGroupOnly;
    }

    if (!allowed) {
      existing?.remove();
      continue;
    }

    let item = existing;
    if (!item) {
      item = document.createElement('li');
      const link = element('a', '', definition.label);
      link.href = definition.href;
      item.append(link);
    }
    item.className = definition.className;
    const link = item.querySelector('a');
    if (link) {
      if (link.getAttribute('href') !== definition.href) link.setAttribute('href', definition.href);
      if (window.location.pathname === definition.href) {
        link.setAttribute('aria-current', 'page');
      } else {
        link.removeAttribute('aria-current');
      }
    }
    list.append(item);
  }

  const knownHrefs = new Set(links.map((definition) => definition.href));
  for (const item of [...list.children]) {
    const link = item.querySelector('a');
    if (!link || !knownHrefs.has(link.getAttribute('href'))) item.remove();
  }
}

let socialSocket = null;
let socialStarted = false;
const inviteQueue = [];
let inviteDialogOpen = false;

function dispatchSocial(name, detail) {
  document.dispatchEvent(new CustomEvent(name, { detail }));
}

function initSocial() {
  if (socialStarted) return;
  socialStarted = true;

  socialSocket = io({ withCredentials: true });

  socialSocket.on('friend:request', (payload) => {
    showToast(`Nouvelle demande d'ami de ${payload.from?.displayName ?? 'un joueur'}.`);
    dispatchSocial('social:update');
  });

  socialSocket.on('friend:accepted', (payload) => {
    showToast(
      `Vous êtes maintenant ami avec ${payload.friend?.displayName ?? 'un joueur'}.`,
      'success'
    );
    dispatchSocial('social:update');
  });

  socialSocket.on('friend:refused', () => {
    showToast('Votre demande d’ami a été refusée.');
    dispatchSocial('social:update');
  });

  socialSocket.on('friend:removed', () => {
    showToast('Un joueur vous a retiré de ses amis.');
    dispatchSocial('social:update');
  });

  socialSocket.on('friend:presence', (payload) => {
    dispatchSocial('friend:presence', payload);
  });

  socialSocket.on('invite:received', (invite) => {
    inviteQueue.push(invite);
    void showNextInvite();
  });

  socialSocket.on('invite:expired', () => {
    showToast('Une invitation a expiré.');
  });

  socialSocket.on('session:expired', () => {
    showToast('Session expirée. Reconnectez-vous.', 'error');
    window.location.assign('/login');
  });

  socialSocket.on('account:deleted', () => {
    showToast('Compte supprimé.', 'success');
    window.location.assign('/');
  });

  socialSocket.on('account:suspended', () => {
    showToast('Ce compte a été suspendu.', 'error');
    window.location.assign('/login');
  });

  socialSocket.on('invite:resolved', (payload) => {
    if (payload.status === 'accepted' && payload.url) {
      window.location.assign(payload.url);
      return;
    }
    if (payload.status === 'declined') {
      showToast('Invitation refusée.');
    } else if (payload.status === 'expired') {
      showToast('Invitation expirée.');
    } else if (payload.status === 'failed') {
      showToast(payload.message ?? "L'invitation n'a pas pu aboutir.", 'error');
    }
    dispatchSocial('social:update');
  });
}

async function showNextInvite() {
  if (inviteDialogOpen) return;
  const invite = inviteQueue.shift();
  if (!invite) return;

  inviteDialogOpen = true;
  const modeLabel =
    invite.mode === 'custom' ? 'une partie personnalisée' : "une partie d'entraînement";

  const accepted = await confirmAction({
    title: `Invitation de ${invite.from?.displayName ?? 'un joueur'}`,
    message: `${invite.from?.displayName ?? 'Ce joueur'} vous invite à ${modeLabel}.`,
    confirmLabel: 'Accepter',
    cancelLabel: 'Refuser'
  });

  try {
    if (accepted) {
      const response = await api(`/api/invites/${encodeURIComponent(invite.id)}/accept`, {
        method: 'POST'
      });
      if (response?.url) {
        window.location.assign(response.url);
      }
    } else {
      await api(`/api/invites/${encodeURIComponent(invite.id)}/decline`, {
        method: 'POST'
      });
    }
  } catch (error) {
    showToast(error.message, 'error');
  } finally {
    inviteDialogOpen = false;
    void showNextInvite();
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

export function choiceAction({
  title = 'Choix',
  message = '',
  choices = [],
  cancelLabel = 'Annuler'
} = {}) {
  return new Promise((resolve) => {
    const dialog = element('dialog', 'modal');
    const panel = element('div', 'modal__panel');
    const heading = element('h2', 'modal__title', title);
    const text = element('p', 'modal__text', message);
    const actions = element('div', 'modal__actions');

    for (const choice of choices) {
      const variant = choice.variant === 'primary' ? 'button' : 'button button--ghost';
      const button = element('button', variant, choice.label);
      button.type = 'button';
      button.addEventListener('click', () => closeAndResolve(dialog, resolve, choice.value));
      actions.append(button);
    }

    const cancel = element('button', 'button button--ghost', cancelLabel);
    cancel.type = 'button';
    cancel.addEventListener('click', () => closeAndResolve(dialog, resolve, null));
    actions.append(cancel);

    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      closeAndResolve(dialog, resolve, null);
    });
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) closeAndResolve(dialog, resolve, null);
    });

    panel.append(heading, text, actions);
    dialog.append(panel);
    document.body.append(dialog);
    dialog.showModal();
    actions.querySelector('button')?.focus();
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