import { api } from './api.js';

const container = document.getElementById('changelog');

const CATEGORIES = [
  { key: 'added', label: 'Ajouts' },
  { key: 'improved', label: 'Améliorations' },
  { key: 'fixed', label: 'Corrections' }
];

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function renderList(items) {
  const list = element('ul', 'changelog-list');
  for (const item of items) {
    list.append(element('li', '', item));
  }
  return list;
}

function renderVersion(entry) {
  const article = element('article', 'changelog-entry');
  const head = element('header', 'changelog-entry__head');
  const version = element('span', 'changelog-version', `v${entry.version}`);
  const date = element('time', 'changelog-date', entry.date ?? '');
  if (entry.date) date.dateTime = entry.date;
  head.append(version, element('h2', 'changelog-title', entry.title ?? ''), date);
  article.append(head);

  for (const category of CATEGORIES) {
    const items = entry[category.key];
    if (!Array.isArray(items) || items.length === 0) continue;

    const section = element('section', `changelog-section changelog-section--${category.key}`);
    section.append(element('h3', '', category.label));
    section.append(renderList(items));
    article.append(section);
  }

  return article;
}

async function load() {
  try {
    const data = await api('/api/meta');
    const entries = Array.isArray(data.changelog) ? data.changelog : [];
    container.replaceChildren();

    if (entries.length === 0) {
      container.append(element('p', 'hint', 'Aucune version publiée.'));
      return;
    }

    for (const entry of entries) {
      container.append(renderVersion(entry));
    }
  } catch (error) {
    container.replaceChildren(element('p', 'hint', error.message));
  }
}

void load();