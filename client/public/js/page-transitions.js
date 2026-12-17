const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

let started = false;
let leaving = false;

function isInternalLink(anchor) {
  if (!anchor || anchor.hasAttribute('data-no-transition')) return null;
  if (anchor.target && anchor.target !== '_self') return null;
  if (anchor.hasAttribute('download')) return null;
  const href = anchor.getAttribute('href');
  if (!href || href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('tel:') || href.startsWith('javascript:')) {
    return null;
  }
  let url;
  try {
    url = new URL(anchor.href, window.location.href);
  } catch {
    return null;
  }
  if (url.origin !== window.location.origin) return null;
  if (url.pathname === window.location.pathname && url.search === window.location.search && url.hash) {
    return null;
  }
  return url;
}

function navigateWithTransition(url) {
  if (leaving) return;
  if (reducedMotion.matches) {
    window.location.assign(url.href);
    return;
  }
  leaving = true;
  document.body.classList.add('is-page-leaving');
  window.setTimeout(() => {
    window.location.assign(url.href);
  }, 160);
}

function startPageTransitions() {
  if (started) return;
  started = true;

  document.documentElement.classList.add('page-transitions-ready');

  document.addEventListener(
    'click',
    (event) => {
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = event.target instanceof Element ? event.target.closest('a[href]') : null;
      const url = isInternalLink(anchor);
      if (!url) return;
      event.preventDefault();
      navigateWithTransition(url);
    },
    true
  );

  window.addEventListener('pageshow', () => {
    leaving = false;
    document.body.classList.remove('is-page-leaving');
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', startPageTransitions, { once: true });
} else {
  startPageTransitions();
}

export { startPageTransitions };
