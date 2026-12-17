import { hashPassword, verifyPassword } from '../auth/passwords.js';
import { validateDisplayName } from '../auth/validation.js';

export async function bootstrapAdminAccount({ config, users, logger }) {
  const admin = config.admin;
  if (!admin) {
    logger.info('Aucun compte administrateur configure dans le .env.');
    return { configured: false };
  }

  const existing = users.findByHandle(admin.handle);

  if (!existing) {
    const passwordHash = await hashPassword(admin.password, config.bcryptRounds);
    const displayName = validateDisplayName(admin.displayName);
    users.create({
      handle: admin.handle,
      displayName,
      passwordHash,
      elo: config.eloInitial,
      isAdmin: true
    });
    logger.alert(`Compte administrateur cree: @${admin.handle}`);
    return { configured: true, created: true };
  }

  if (existing.isAdmin) {
    if (existing.status !== 'active') {
      users.setStatus(existing.id, 'active');
      logger.alert(`Administrateur reactive: @${admin.handle}`);
    }
    return { configured: true, alreadyAdmin: true };
  }

  const matches = await verifyPassword(admin.password, existing.passwordHash);
  if (!matches) {
    logger.alert(
      `ADMIN_HANDLE est deja utilise sans correspondance de mot de passe: @${admin.handle}`
    );
    return { configured: true, error: 'handle_taken' };
  }

  users.setAdmin(existing.id, true);
  if (existing.status !== 'active') {
    users.setStatus(existing.id, 'active');
  }
  logger.alert(`Compte promu administrateur: @${admin.handle}`);
  return { configured: true, promoted: true };
}