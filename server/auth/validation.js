import { AppError, UnauthorizedError } from '../utils/errors.js';

const HANDLE_PATTERN = /^[a-z0-9_-]{3,20}$/;
const DISPLAY_NAME_PATTERN = /^[\p{L}\p{N} _'’-]+$/u;

function readBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new AppError('Requête invalide.', { status: 400, code: 'invalid_body' });
  }
  return body;
}

function cleanDisplayName(value) {
  return String(value ?? '')
    .trim()
    .replace(/\s+/g, ' ');
}

export function validateDisplayName(value) {
  const displayName = cleanDisplayName(value);
  const length = [...displayName].length;

  if (length < 2 || length > 30 || !DISPLAY_NAME_PATTERN.test(displayName)) {
    throw new AppError(
      'Le nom affiché doit contenir entre 2 et 30 caractères: lettres, chiffres, espaces, tiret ou apostrophe.',
      { status: 400, code: 'invalid_display_name' }
    );
  }

  return displayName;
}

export function deriveHandle(displayName) {
  return displayName
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 20);
}

export function normalizeHandle(value) {
  return String(value ?? '')
    .trim()
    .replace(/^@/, '')
    .toLowerCase();
}

export function validateHandle(value) {
  const handle = normalizeHandle(value);
  if (!HANDLE_PATTERN.test(handle)) {
    throw new AppError(
      "L'identifiant doit contenir entre 3 et 20 caractères: lettres minuscules, chiffres, tiret ou underscore.",
      { status: 400, code: 'invalid_handle' }
    );
  }
  return handle;
}

export function validatePassword(value) {
  const password = typeof value === 'string' ? value : '';

  if (password.length < 8) {
    throw new AppError('Le mot de passe doit contenir au moins 8 caractères.', {
      status: 400,
      code: 'invalid_password'
    });
  }

  if (Buffer.byteLength(password, 'utf8') > 72) {
    throw new AppError('Le mot de passe ne doit pas dépasser 72 octets.', {
      status: 400,
      code: 'invalid_password'
    });
  }

  return password;
}

export function validateRegistration(body) {
  const input = readBody(body);
  const displayName = validateDisplayName(input.displayName ?? input.username);
  const password = validatePassword(input.password);

  const requestedHandle = input.handle;
  let handle;
  if (requestedHandle !== undefined && String(requestedHandle).trim() !== '') {
    handle = validateHandle(requestedHandle);
  } else {
    handle = validateHandle(deriveHandle(displayName));
  }

  return { displayName, handle, password };
}

export function validateLogin(body) {
  const input = readBody(body);
  const handle = normalizeHandle(input.handle ?? input.username);
  const password = typeof input.password === 'string' ? input.password : '';

  if (!handle || !password) {
    throw new UnauthorizedError('Identifiant ou mot de passe incorrect.');
  }

  return { handle, password };
}

export { HANDLE_PATTERN, DISPLAY_NAME_PATTERN };