import { Router } from 'express';

export function createLeaderboardRouter({ leaderboard }) {
  const router = Router();

  router.use((req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  router.get('/', (req, res) => {
    const rawQuery = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const query = rawQuery.slice(0, 30);
    const searching = query.length >= 2;

    const players = searching
      ? leaderboard.search(query, 50)
      : leaderboard.top(100);
    const total = searching ? players.length : leaderboard.count();
    const me = req.user ? leaderboard.forUser(req.user.id) : null;

    res.json({ players, total, me, query });
  });

  return router;
}