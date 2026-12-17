import { api } from './api.js';

let started = false;

function renderVersion(version) {
  if (!version) return;

  const label = `v${version}`;
  document.querySelectorAll('.site-footer__inner').forEach((footer) => {
    const existing = footer.querySelector('.site-version');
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
    footer.append(link);
  });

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