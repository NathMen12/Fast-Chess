import { api } from './api.js';
import {
  clearFormMessage,
  formatDate,
  setFormMessage,
  showToast
} from './ui.js';

const list = document.getElementById('admin-list');
const statsElement = document.getElementById('admin-stats');
const filters = document.getElementById('admin-filters');
const queryInput = document.getElementById('admin-search');
const statusInput = document.getElementById('admin-status');
const roleInput = document.getElementById('admin-role');
const clearButton = document.getElementById('admin-clear');
const refreshButton = document.getElementById('admin-refresh');
const message = document.getElementById('admin-message');
const prevButton = document.getElementById('admin-prev');
const nextButton = document.getElementById('admin-next');
const pageLabel = document.getElementById('admin-page');

const state = {
  query: '',
  status: 'all',
  role: 'all',
  page: 1,
  pageSize: 25,
  pages: 1,
  currentUserId: null
};

let usersById = new Map();
let loadToken = 0;

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function renderStats(stats) {
  const cards = [
    ['Inscrits', stats.users],
    ['Actifs', stats.active],
    ['Suspendus', stats.suspended],
    ['Admins', stats.admins],
    ['En ligne', stats.online],
    ['Parties', stats.finishedGames],
    ['Classées', stats.rankedGames]
  ];

  statsElement.replaceChildren();
  for (const [label, value] of cards) {
    const card = element('div', 'admin-stat');
    card.append(
      element('span', 'admin-stat__label', label),
      element('strong', 'admin-stat__value', String(value ?? 0))
    );
    statsElement.append(card);
  }
}

function actionButton(action, label, { danger = false, disabled = false } = {}) {
  const button = element(
    'button',
    `button button--small${danger ? ' button--danger' : ''}`,
    label
  );
  button.type = 'button';
  button.dataset.action = action;
  button.disabled = disabled;
  return button;
}

function userRow(user) {
  const row = element('div', 'admin-row');
  row.dataset.userId = String(user.id);

  const identity = element('div', 'admin-identity');
  const avatar = element(
    'span',
    `admin-avatar${user.online ? ' admin-avatar--online' : ''}`,
    user.displayName.charAt(0).toUpperCase()
  );

  const names = element('div', 'admin-names');
  names.append(
    element('span', 'admin-name', user.displayName),
    element('span', 'admin-handle', `@${user.handle}`)
  );

  const badges = element('div', 'admin-badges');
  if (user.isAdmin) badges.append(element('span', 'admin-badge admin-badge--admin', 'Admin'));
  if (user.status === 'suspended') {
    const badge = element('span', 'admin-badge admin-badge--suspended', 'Suspendu');
    if (user.suspendedReason) {
      badge.title = user.suspendedReason;
    }
    badges.append(badge);
  }
  if (badges.childNodes.length > 0) names.append(badges);

  identity.append(avatar, names);

  const elo = element('span', 'admin-elo', String(user.elo));
  const status = element(
    'span',
    'admin-status',
    user.status === 'active' ? 'Actif' : 'Suspendu'
  );
  const role = element(
    'span',
    `admin-role${user.isAdmin ? ' admin-role--admin' : ''}`,
    user.isAdmin ? 'Admin' : 'Joueur'
  );
  const date = element(
    'span',
    'admin-date',
    user.createdAt ? formatDate(user.createdAt) : '-'
  );

  const self = user.id === state.currentUserId;
  const menu = element('details', 'admin-menu');
  const summary = element('summary', 'button button--ghost button--small', 'Actions');
  const panel = element('div', 'admin-menu__panel');

  panel.append(
    actionButton('password', 'Réinitialiser le mot de passe', { disabled: self }),
    actionButton(
      user.status === 'suspended' ? 'reactivate' : 'suspend',
      user.status === 'suspended' ? 'Réactiver' : 'Suspendre',
      { disabled: self }
    ),
    actionButton(
      user.isAdmin ? 'demote' : 'promote',
      user.isAdmin ? 'Rétrograder' : 'Promouvoir',
      { disabled: self }
    ),
    actionButton('delete', 'Supprimer', { danger: true, disabled: self })
  );

  if (self) {
    panel.setAttribute('aria-label', 'Actions indisponibles sur votre propre compte');
    for (const button of panel.querySelectorAll('button')) {
      button.title = 'Utilisez les paramètres du compte.';
    }
  }

  menu.append(summary, panel);

  row.append(identity, elo, status, role, date, menu);
  return row;
}

function renderUsers(users) {
  list.replaceChildren();
  usersById = new Map(users.map((user) => [String(user.id), user]));

  if (users.length === 0) {
    list.append(element('p', 'admin-empty', 'Aucun utilisateur trouvé.'));
    return;
  }

  for (const user of users) {
    list.append(userRow(user));
  }
}

function renderPagination(total) {
  pageLabel.textContent = `Page ${state.page} / ${state.pages}`;
  prevButton.disabled = state.page <= 1;
  nextButton.disabled = state.page >= state.pages;
  prevButton.setAttribute('aria-label', `Page précédente, ${total} utilisateurs au total`);
  nextButton.setAttribute('aria-label', `Page suivante, ${total} utilisateurs au total`);
}

function redirectForError(error) {
  if (error.status === 401) {
    window.location.assign('/login?next=%2Fadmin');
    return true;
  }
  if (error.status === 403) {
    window.location.assign('/');
    return true;
  }
  return false;
}

async function load() {
  const token = ++loadToken;
  clearFormMessage(message);

  const params = new URLSearchParams({ page: String(state.page) });
  if (state.query) params.set('q', state.query);
  if (state.status !== 'all') params.set('status', state.status);
  if (state.role !== 'all') params.set('role', state.role);

  try {
    const [overview, data] = await Promise.all([
      api('/api/admin/overview'),
      api(`/api/admin/users?${params.toString()}`)
    ]);

    if (token !== loadToken) return;

    renderStats(overview.stats);
    state.pages = data.pages;
    state.page = data.page;
    renderUsers(data.users);
    renderPagination(data.total);
    refreshButton.disabled = false;
  } catch (error) {
    if (token !== loadToken) return;
    refreshButton.disabled = false;
    if (redirectForError(error)) return;
    setFormMessage(message, error.message, 'error');
  }
}

function applyFilters() {
  state.query = queryInput.value.trim();
  state.status = statusInput.value;
  state.role = roleInput.value;
  state.page = 1;
  void load();
}

function clearFilters() {
  queryInput.value = '';
  statusInput.value = 'all';
  roleInput.value = 'all';
  state.query = '';
  state.status = 'all';
  state.role = 'all';
  state.page = 1;
  void load();
}

function passwordField(label = 'Mot de passe administrateur') {
  return {
    name: 'password',
    label,
    type: 'password',
    autocomplete: 'current-password',
    required: true
  };
}

function openDialog({
  title,
  text = '',
  confirmLabel = 'Confirmer',
  danger = false,
  fields,
  validate
}) {
  return new Promise((resolve) => {
    const dialog = element('dialog', 'modal');
    const panel = element('div', 'modal__panel');
    panel.append(element('h2', 'modal__title', title));
    if (text) panel.append(element('p', 'modal__text', text));

    const form = element('form', 'modal__form');
    form.noValidate = true;
    const inputs = {};

    for (const field of fields) {
      const wrapper = element('div', 'field');
      const id = `admin-${field.name}`;
      const label = element('label', '', field.label);
      label.htmlFor = id;

      const input = element('input');
      input.id = id;
      input.name = field.name;
      input.type = field.type ?? 'password';
      input.required = field.required !== false;
      input.autocomplete = field.autocomplete ?? 'current-password';
      input.value = field.value ?? '';
      if (field.placeholder) input.placeholder = field.placeholder;
      if (field.minLength) input.minLength = field.minLength;
      if (field.maxLength) input.maxLength = field.maxLength;

      inputs[field.name] = input;
      wrapper.append(label, input);
      form.append(wrapper);
    }

    const formMessage = element('p', 'form-message');
    formMessage.hidden = true;
    formMessage.setAttribute('role', 'alert');
    form.append(formMessage);

    const actions = element('div', 'modal__actions');
    const cancel = element('button', 'button button--ghost', 'Annuler');
    cancel.type = 'button';
    const confirm = element(
      'button',
      `button${danger ? ' button--danger' : ''}`,
      confirmLabel
    );
    confirm.type = 'submit';
    actions.append(cancel, confirm);
    form.append(actions);
    panel.append(form);
    dialog.append(panel);
    document.body.append(dialog);

    let settled = false;
    const close = (value) => {
      if (settled) return;
      settled = true;
      dialog.close();
      dialog.remove();
      resolve(value);
    };

    cancel.addEventListener('click', () => close(null));
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      close(null);
    });
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) close(null);
    });

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      clearFormMessage(formMessage);
      if (!form.reportValidity()) return;

      const values = {};
      for (const [name, input] of Object.entries(inputs)) {
        values[name] = input.value;
      }

      const error = validate?.(values);
      if (error) {
        setFormMessage(formMessage, error, 'error');
        return;
      }

      close(values);
    });

    dialog.showModal();
    Object.values(inputs)[0]?.focus();
  });
}

async function perform(action, id) {
  const user = usersById.get(String(id));
  if (!user) return;

  try {
    if (action === 'delete') {
      const values = await openDialog({
        title: 'Supprimer cet utilisateur',
        text:
          `Le compte de ${user.displayName} (@${user.handle}) sera supprimé définitivement. ` +
          'Ses parties contre les bots seront effacées et ses autres parties anonymisées.',
        confirmLabel: 'Supprimer définitivement',
        danger: true,
        fields: [
          passwordField(),
          {
            name: 'confirmation',
            label: 'Saisissez SUPPRIMER pour confirmer',
            type: 'text',
            autocomplete: 'off',
            placeholder: 'SUPPRIMER',
            required: true
          }
        ],
        validate: (values) =>
          values.confirmation.trim() === 'SUPPRIMER'
            ? null
            : 'Saisissez SUPPRIMER pour confirmer la suppression.'
      });
      if (!values) return;

      await api(`/api/admin/users/${id}`, {
        method: 'DELETE',
        body: {
          password: values.password,
          confirmation: 'SUPPRIMER'
        }
      });
      showToast('Utilisateur supprimé.', 'success');
    } else if (action === 'password') {
      const values = await openDialog({
        title: 'Réinitialiser le mot de passe',
        text: `Définissez un nouveau mot de passe pour ${user.displayName} (@${user.handle}).`,
        confirmLabel: 'Réinitialiser',
        fields: [
          passwordField(),
          {
            name: 'newPassword',
            label: 'Nouveau mot de passe',
            type: 'password',
            autocomplete: 'new-password',
            minLength: 8,
            maxLength: 72,
            required: true
          },
          {
            name: 'confirmation',
            label: 'Confirmer le nouveau mot de passe',
            type: 'password',
            autocomplete: 'new-password',
            minLength: 8,
            maxLength: 72,
            required: true
          }
        ],
        validate: (values) => {
          if (values.newPassword !== values.confirmation) {
            return 'Les deux nouveaux mots de passe ne correspondent pas.';
          }
          return null;
        }
      });
      if (!values) return;

      await api(`/api/admin/users/${id}/password`, {
        method: 'POST',
        body: {
          password: values.password,
          newPassword: values.newPassword
        }
      });
      showToast('Mot de passe réinitialisé.', 'success');
    } else if (action === 'suspend' || action === 'reactivate') {
      const suspending = action === 'suspend';
      const values = await openDialog({
        title: suspending ? 'Suspendre cet utilisateur' : 'Réactiver cet utilisateur',
        text: suspending
          ? `${user.displayName} (@${user.handle}) ne pourra plus se connecter.`
          : `${user.displayName} (@${user.handle}) pourra de nouveau se connecter.`,
        confirmLabel: suspending ? 'Suspendre' : 'Réactiver',
        danger: suspending,
        fields: suspending
          ? [
              passwordField(),
              {
                name: 'reason',
                label: 'Motif (facultatif)',
                type: 'text',
                autocomplete: 'off',
                maxLength: 140,
                required: false
              }
            ]
          : [passwordField()]
      });
      if (!values) return;

      await api(`/api/admin/users/${id}/status`, {
        method: 'PATCH',
        body: {
          password: values.password,
          status: suspending ? 'suspended' : 'active',
          reason: values.reason ?? ''
        }
      });
      showToast(suspending ? 'Utilisateur suspendu.' : 'Utilisateur réactivé.', 'success');
    } else if (action === 'promote' || action === 'demote') {
      const promoting = action === 'promote';
      const values = await openDialog({
        title: promoting ? 'Promouvoir administrateur' : 'Rétrograder cet administrateur',
        text: promoting
          ? `${user.displayName} (@${user.handle}) pourra accéder au panneau d'administration.`
          : `${user.displayName} (@${user.handle}) perdra l'accès au panneau d'administration.`,
        confirmLabel: promoting ? 'Promouvoir' : 'Rétrograder',
        danger: !promoting,
        fields: [passwordField()]
      });
      if (!values) return;

      await api(`/api/admin/users/${id}/admin`, {
        method: 'PATCH',
        body: {
          password: values.password,
          isAdmin: promoting
        }
      });
      showToast(promoting ? 'Utilisateur promu.' : 'Administrateur rétrogradé.', 'success');
    }

    await load();
  } catch (error) {
    if (redirectForError(error)) return;
    setFormMessage(message, error.message, 'error');
    showToast(error.message, 'error');
  }
}

filters.addEventListener('submit', (event) => {
  event.preventDefault();
  applyFilters();
});

statusInput.addEventListener('change', applyFilters);
roleInput.addEventListener('change', applyFilters);

clearButton.addEventListener('click', clearFilters);

refreshButton.addEventListener('click', () => {
  refreshButton.disabled = true;
  void load();
});

prevButton.addEventListener('click', () => {
  if (state.page <= 1) return;
  state.page -= 1;
  void load();
});

nextButton.addEventListener('click', () => {
  if (state.page >= state.pages) return;
  state.page += 1;
  void load();
});

list.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-action]');
  if (!button) return;

  const row = button.closest('[data-user-id]');
  if (!row) return;

  void perform(button.dataset.action, row.dataset.userId);
});

async function init() {
  try {
    const session = await api('/api/auth/me');
    if (!session?.user?.isAdmin) {
      window.location.assign('/');
      return;
    }
    state.currentUserId = session.user.id;
  } catch {
    window.location.assign('/login?next=%2Fadmin');
    return;
  }

  await load();
}

void init();