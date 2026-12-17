import { createHash, randomInt } from 'node:crypto';

export const GROUP_CODE_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
export const GROUP_CODE_LENGTH = 8;
const GROUP_CODE_PATTERN = /^[A-Z0-9]{8}$/;

export function normalizeGroupCode(value) {
  return String(value ?? '')
    .trim()
    .toUpperCase();
}

export function isValidGroupCode(value) {
  return GROUP_CODE_PATTERN.test(normalizeGroupCode(value));
}

export function generateGroupCode() {
  let code = '';
  for (let index = 0; index < GROUP_CODE_LENGTH; index += 1) {
    code += GROUP_CODE_ALPHABET[randomInt(0, GROUP_CODE_ALPHABET.length)];
  }
  return code;
}

export function hashAccessCode(code, config) {
  return createHash('sha256')
    .update(`${config.jwtSecret}:${normalizeGroupCode(code)}`)
    .digest('hex');
}