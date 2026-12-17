import { api } from './api.js';
import './page-transitions.js';

let started = false;

function ensureFooterLinks(footer) {
  let links = footer.querySelector('.site-footer__links');
  if (!links) {
    links = document.createElement('div');
    links.className = 'site-footer__links';
    footer.append(links);
  }
  if (!links.querySelector('.site-changelog')) {
    const changelog = document.createElement('a');
    changelog.className = 'site-changelog';
    changelog.href = '/changelog';
    changelog.textContent = 'Changelog';
    links.append(changelog);
  }
  return links;
}

function renderVersion(version) {
  document.querySelectorAll('.site-footer__inner').forEach((footer) => {
    const links = ensureFooterLinks(footer);
    if (!version) return;
    const label = `v${version}`;
    const existing = links.querySelector('.site-version');
    if (existing) {
      existing.textContent = label;
      existing.href = '/changelog';
      existing.setAttribute('aria-label', 'Voir le changelog');
      return;
    }

    const link = document.createElement('a');
    link.className = 'site-version';
    link.href = '/changelog';
    link.textContent = label;
    link.setAttribute('aria-label', 'Voir le changelog');
    links.append(link);
  });

  if (!version) return;

  let meta = document.querySelector('meta[name="app-version"]');
  if (!meta) {
    meta = document.createElement('meta');
    meta.name = 'app-version';
    document.head.append(meta);
  }
  meta.content = version;
}

async function initVersion() {
  if (started) return;
  started = true;

  document.querySelectorAll('.site-footer__inner').forEach((footer) => {
    ensureFooterLinks(footer);
  });

  try {
    const data = await api(`/api/meta?t=${Date.now()}`);
    renderVersion(data.version);
  } catch {
    // La version reste masquee si le serveur ne repond pas.
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initVersion, { once: true });
} else {
  void initVersion();
}