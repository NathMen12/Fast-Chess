import { Router } from 'express';
import { normalizeHandle } from '../auth/validation.js';
import { NotFoundError } from '../utils/errors.js';

export function createPlayersRouter({ users, leaderboard }) {
  const router = Router();

  router.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  router.get('/:handle', (req, res) => {
    const user = users.findByHandle(normalizeHandle(req.params.handle));
    if (!user || user.isGroupOnly) {
      throw new NotFoundError('Joueur introuvable.');
    }

    const stats = leaderboard.forProfile
      ? leaderboard.forProfile(user.id)
      : leaderboard.forUser(user.id);
    const recentGames = leaderboard.recentRanked(user.id, 10);

    res.json({
      player: {
        ...users.toPublic(user),
        leaderboardHidden: Boolean(user.leaderboardHidden),
        rank: user.leaderboardHidden ? null : stats?.rank ?? null,
        wins: stats?.wins ?? 0,
        draws: stats?.draws ?? 0,
        losses: stats?.losses ?? 0,
        games: stats?.games ?? 0,
        winRate: stats?.winRate ?? 0
      },
      recentGames
    });
  });

  return router;
}