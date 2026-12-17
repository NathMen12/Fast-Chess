import { pieceAsset } from './board-geometry.js';

const PIECE_KEYS = {
  knight: 'n',
  rook: 'r',
  queen: 'q',
  king: 'k',
  bishop: 'b',
  pawn: 'p'
};

const ICONS = {
  crown:
    '<path d="M3 18h18l-2-9-4 3-3-6-3 6-4-3-2 9Z" fill="currentColor"/><path d="M5 20h14" stroke="currentColor" stroke-width="2"/>',
  shield:
    '<path d="M12 3 5 6v5c0 4 3 7 7 8 4-1 7-4 7-8V6l-7-3Z" fill="currentColor"/>',
  star:
    '<path d="m12 3 2.6 5.7 6.2.8-4.6 4.3 1.2 6.1L12 17l-5.4 2.9 1.2-6.1L3.2 9.5l6.2-.8L12 3Z" fill="currentColor"/>',
  flame:
    '<path d="M13 3c1 4-2 4-2 7 0 1.5 1 2 1 3a2 2 0 0 1-4 0c0-1.5.5-2.5 1.5-3.5C7 12 6 14 6 16a6 6 0 0 0 12 0c0-5-3-8-5-13Z" fill="currentColor"/>',
  trophy:
    '<path d="M8 4h8v5a4 4 0 0 1-8 0V4Z" fill="currentColor"/><path d="M8 5H5v2a3 3 0 0 0 3 3M16 5h3v2a3 3 0 0 1-3 3M12 13v4M9 21h6M10 17h4v4h-4z" stroke="currentColor" stroke-width="2" fill="none"/>',
  team:
    '<circle cx="9" cy="8" r="3" fill="currentColor"/><circle cx="16" cy="9" r="2.5" fill="currentColor"/><path d="M3 20c0-4 3-6 6-6s6 2 6 6M14 20c0-3 2-5 4.5-5H22" stroke="currentColor" stroke-width="2" fill="none"/>'
};

function svgIcon(name) {
  const span = document.createElement('span');
  span.setAttribute('aria-hidden', 'true');
  span.innerHTML = `<svg viewBox="0 0 24 24" width="24" height="24">${ICONS[name] ?? ICONS.crown}</svg>`;
  return span;
}

export function createGroupIcon(group, className = 'group-icon') {
  const icon = document.createElement('span');
  icon.className = className;

  if (group.iconUrl) {
    const image = document.createElement('img');
    image.src = group.iconUrl;
    image.alt = '';
    image.draggable = false;
    icon.append(image);
    return icon;
  }

  const piece = PIECE_KEYS[group.icon];
  if (piece) {
    const image = document.createElement('img');
    image.src = pieceAsset('w', piece);
    image.alt = '';
    image.draggable = false;
    icon.append(image);
    return icon;
  }

  icon.append(svgIcon(group.icon));
  return icon;
}