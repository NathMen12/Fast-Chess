import bcrypt from 'bcryptjs';

const DUMMY_HASH = '$2b$12$vHQaTYO3.2I6jdItUVwEQeGSQKJW0IWacYPXgCcP9woBUAK01cmhq';

export async function hashPassword(password, rounds) {
  return bcrypt.hash(password, rounds);
}

export async function verifyPassword(password, hash) {
  return bcrypt.compare(password, hash);
}

export async function verifyDummyPassword(password) {
  await bcrypt.compare(password, DUMMY_HASH);
  return false;
}