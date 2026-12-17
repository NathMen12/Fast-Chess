import { Router } from 'express';
import { normalizeHandle } from '../auth/validation.js';
import { NotFoundError } from '../utils/errors.js';

export function createUsersRouter({ users }) {
  const router = Router();

  router.get('/:handle', (req, res) => {
    const user = users.findByHandle(normalizeHandle(req.params.handle));
    if (!user || user.isGroupOnly) {
      throw new NotFoundError('Joueur introuvable.');
    }

    res.setHeader('Cache-Control', 'no-store');
    res.json({ user: users.toPublic(user) });
  });

  return router;
}