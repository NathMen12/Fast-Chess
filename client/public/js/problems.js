import { api } from './api.js';
import {
  clearFormMessage,
  setButtonBusy,
  setFormMessage,
  showToast
} from './ui.js';

const listElement = document.getElementById('levels-list');
const dailyList = document.getElementById('daily-list');
const dailyDate = document.getElementById('daily-date');
const message = document.getElementById('problems-message');

const LEVEL_META = {
  very_easy: {
    label: 'Très facile',
    description: 'Mats en un coup et coups évidents pour prendre le pli.'
  },
  easy: {
    label: 'Facile',
    description: 'Mats simples et captures gagnantes en deux temps.'
  },
  medium: {
    label: 'Moyen',
    description: 'Fourchettes et attaques qui demandent un peu de calcul.'
  },
  hard: {
    label: 'Difficile',
    description: 'Sacrifices et mats forcés en deux coups.'
  },
  expert: {
    label: 'Expert',
    description: 'Combinaisons nettes, peu de marge d’erreur.'
  }
};

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function startSessionUrl(level, mode = 'chain') {
  const params = new URLSearchParams({ level });
  if (mode === 'review_failed') params.set('mode', 'review_failed');
  params.set('session', '1');
  return `/problems/play?${params.toString()}`;
}

function levelCard(summary) {
  const level = summary.level;
  const meta = LEVEL_META[level] ?? { label: level, description: '' };
  const card = element('article', 'level-card');

  const title = element('h3', 'level-card__title', meta.label);
  const text = element('p', 'level-card__text', meta.description);

  const actions = element('div', 'level-card__actions');
  const reviewFirst = summary.fresh === 0 && summary.failed > 0;
  const startLabel = reviewFirst ? 'Revoir les échecs' : summary.fresh > 0 ? 'Commencer' : 'Rejouer la série';
  const start = element('button', 'button', startLabel);
  start.type = 'button';
  start.addEventListener('click', async () => {
    setButtonBusy(start, true, 'Chargement...');
    try {
      const mode = reviewFirst ? 'review_failed' : 'chain';
      const data = await api('/api/puzzles/next', {
        method: 'POST',
        body: { level, excludeIds: [], mode }
      });
      if (!data?.puzzle) {
        showToast('Aucun problème disponible pour ce niveau pour le moment.', 'error');
        return;
      }
      window.location.assign(`${startSessionUrl(level, mode)}&puzzle=${encodeURIComponent(data.puzzle.id)}`);
    } catch (error) {
      setFormMessage(message, error.message, 'error');
    } finally {
      setButtonBusy(start, false);
    }
  });
  actions.append(start);

  if (summary.failed > 0 && !reviewFirst) {
    const review = element('button', 'button button--ghost', 'Revoir les échecs');
    review.type = 'button';
    review.addEventListener('click', async () => {
      setButtonBusy(review, true, 'Chargement...');
      try {
        const data = await api('/api/puzzles/next', {
          method: 'POST',
          body: { level, excludeIds: [], mode: 'review_failed' }
        });
        if (!data?.puzzle) {
          showToast('Aucun échec à revoir dans ce niveau.', 'info');
          return;
        }
        window.location.assign(`${startSessionUrl(level, 'review_failed')}&puzzle=${encodeURIComponent(data.puzzle.id)}`);
      } catch (error) {
        setFormMessage(message, error.message, 'error');
      } finally {
        setButtonBusy(review, false);
      }
    });
    actions.append(review);
  }

  card.append(title, text, actions);
  return card;
}

async function loadLevels() {
  listElement.replaceChildren(element('p', 'hint', 'Chargement des niveaux...'));

  try {
    const data = await api('/api/puzzles/levels');
    const summaries = data.summaries ?? [];
    listElement.replaceChildren();

    if (summaries.length === 0) {
      listElement.append(element('p', 'hint', 'Aucun niveau disponible pour le moment.'));
      return;
    }

    for (const summary of summaries) {
      listElement.append(levelCard(summary));
    }
  } catch (error) {
    listElement.replaceChildren(element('p', 'hint', 'Impossible de charger les niveaux.'));
    setFormMessage(message, error.message, 'error');
  }
}

async function loadDaily() {
  dailyList.replaceChildren(element('p', 'hint', 'Chargement du défi...'));

  try {
    const data = await api('/api/puzzles/daily');
    dailyDate.textContent = data.date ?? '';
    dailyList.replaceChildren();

    const puzzles = data.puzzles ?? [];
    if (puzzles.length === 0) {
      dailyList.append(element('p', 'hint', 'Aucun défi disponible aujourd’hui.'));
      return;
    }

    puzzles.forEach((puzzle, index) => {
      const meta = LEVEL_META[puzzle.level] ?? { label: puzzle.level };
      const row = element('div', 'daily-row');

      const main = element('div', 'daily-row__main');
      main.append(
        element('span', 'daily-row__index', String(index + 1).padStart(2, '0')),
        element('strong', 'daily-row__title', puzzle.title),
        element(
          'span',
          'hint',
          `${meta.label}${puzzle.theme ? ` · ${puzzle.theme}` : ''}${puzzle.objective ? ` · ${puzzle.objective}` : ''}`
        )
      );

      const status = element('span', 'badge', puzzle.myStatus === 'solved' ? 'Réussi' : puzzle.myStatus === 'failed' ? 'Échoué' : puzzle.myStatus === 'abandoned' ? 'Abandonné' : puzzle.myStatus === 'in_progress' ? 'En cours' : 'À faire');
      const open = element('a', 'button button--ghost button--small', 'Jouer');
      open.href = puzzle.shareToken
        ? `/p/${encodeURIComponent(puzzle.shareToken)}?session=daily&index=${index}`
        : `/problems/${encodeURIComponent(puzzle.id)}?session=daily&index=${index}`;

      row.append(main, status, open);
      dailyList.append(row);
    });
  } catch (error) {
    dailyList.replaceChildren(element('p', 'hint', 'Impossible de charger le défi du jour.'));
  }
}

clearFormMessage(message);
void loadLevels();
void loadDaily();
