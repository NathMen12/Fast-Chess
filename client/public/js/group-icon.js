import { pieceAsset } from './board-geometry.js';

const PIECE_KEYS = {
  knight: 'n',
  rook: 'r',
  queen: 'q',
  king: 'k',
  bishop: 'b',
  pawn: 'p'
};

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

  const piece = PIECE_KEYS[group.icon] ?? PIECE_KEYS.knight;
  const image = document.createElement('img');
  image.src = pieceAsset('w', piece);
  image.alt = '';
  image.draggable = false;
  icon.append(image);
  return icon;
}
