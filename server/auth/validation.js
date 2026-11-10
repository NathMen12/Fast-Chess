import { AppError, UnauthorizedError } from '../utils/errors.js';

const USERNAME_PATTERN = /^[A-Za-z0-9_-]{3,20}$/;

function readBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new AppError('Requête invalide.', { status: 400, code: 'invalid_body' });
  }
  return body;
}

export function validateRegistration(body) {
  const input = readBody(body);
  const username = typeof input.username === 'string' ? input.username.trim() : '';
  const password = typeof input.password === 'string' ? input.password : '';

  if (!USERNAME_PATTERN.test(username)) {
    throw new AppError(
      'Le pseudo doit contenir entre 3 et 20 caracteres: lettres, chiffres, tiret ou underscore.',
      { status: 400, code: 'invalid_username' }
    );
  }

  if (password.length < 8) {
    throw new AppError('Le mot de passe doit contenir au moins 8 caracteres.', {
      status: 400,
      code: 'invalid_password'
    });
  }

  if (Buffer.byteLength(password, 'utf8') > 72) {
    throw new AppError('Le mot de passe ne doit pas depasser 72 octets.', {
      status: 400,
      code: 'invalid_password'
    });
  }

  return { username, password };
}

export function validateLogin(body) {
  const input = readBody(body);
  const username = typeof input.username === 'string' ? input.username.trim() : '';
  const password = typeof input.password === 'string' ? input.password : '';

  if (!username || !password) {
    throw new UnauthorizedError('Pseudo ou mot de passe incorrect.');
  }

  return { username, password };
}

export { USERNAME_PATTERN };