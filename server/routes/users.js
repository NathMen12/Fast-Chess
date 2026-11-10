import { Router } from 'express';
import { NotFoundError } from '../utils/errors.js';

export function createUsersRouter({ users }) {
  const router = Router();

  router.get('/:username', (req, res) => {
    const user = users.findByUsername(req.params.username);
    if (!user) {
      throw new NotFoundError('Joueur introuvable.');
    }

    res.setHeader('Cache-Control', 'no-store');
    res.json({ user: users.toPublic(user) });
  });

  return router;
}