import { api, loginUrlForCurrentPage } from './api.js';
import { createGroupIcon } from './group-icon.js';

const list = document.getElementById('group-list');
const total = document.getElementById('group-total');
const actions = document.getElementById('group-actions');

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function groupCard(group) {
  const card = element('a', 'group-card');
  card.href = `/groups/${group.id}`;
  card.append(createGroupIcon(group, 'group-icon group-icon--large'));

  const body = element('div', 'group-card__body');
  body.append(element('strong', 'group-card__name', group.name));
  if (group.description) {
    body.append(element('span', 'group-card__description', group.description));
  }
  const meta = element('div', 'group-card__meta');
  meta.append(
    element('span', '', `${group.memberCount ?? 0} membre${(group.memberCount ?? 0) > 1 ? 's' : ''}`),
    element(
      'span',
      '',
      group.myRole === 'owner'
        ? 'Propriétaire'
        : group.myRole === 'admin'
          ? 'Admin'
          : 'Membre'
    )
  );
  body.append(meta);
  card.append(body, element('span', 'group-card__open', 'Ouvrir'));
  return card;
}

async function load() {
  try {
    const data = await api('/api/groups');
    list.replaceChildren();
    if (data.groups.length === 0) {
      list.append(element('p', 'hint', 'Vous ne faites partie d’aucun groupe.'));
    } else {
      for (const group of data.groups) list.append(groupCard(group));
    }
    total.textContent = `${data.groups.length}`;
  } catch (error) {
    if (error.status === 401) {
      window.location.assign(loginUrlForCurrentPage());
      return;
    }
    list.replaceChildren(element('p', 'hint', error.message));
  }
}

async function init() {
  try {
    const session = await api('/api/auth/me');
    if (!session?.user) {
      window.location.assign(loginUrlForCurrentPage());
      return;
    }
    if (session.user.isGroupOnly) {
      actions.hidden = true;
    }
  } catch {
    window.location.assign(loginUrlForCurrentPage());
    return;
  }
  await load();
}

void init();