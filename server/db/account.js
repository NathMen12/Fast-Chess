export function createAccountRepository(db) {
  const deleteBotGames = db.prepare(
    `DELETE FROM games
     WHERE mode = 'bot'
       AND (created_by_user_id = @id OR white_user_id = @id OR black_user_id = @id)`
  );
  const anonymizeWhite = db.prepare(
    `UPDATE games SET
       white_user_id = NULL,
       white_guest_id = NULL,
       white_name = 'Compte supprimé',
       updated_at = @updatedAt
     WHERE white_user_id = @id`
  );
  const anonymizeBlack = db.prepare(
    `UPDATE games SET
       black_user_id = NULL,
       black_guest_id = NULL,
       black_name = 'Compte supprimé',
       updated_at = @updatedAt
     WHERE black_user_id = @id`
  );
  const deleteUser = db.prepare('DELETE FROM users WHERE id = @id');

  const purge = db.transaction((id, updatedAt) => {
    deleteBotGames.run({ id });
    anonymizeWhite.run({ id, updatedAt });
    anonymizeBlack.run({ id, updatedAt });
    deleteUser.run({ id });
  });

  return {
    deleteAccount(id, updatedAt = new Date().toISOString()) {
      purge(id, updatedAt);
    }
  };
}