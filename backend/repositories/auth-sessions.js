/** Read-only checks against Supabase-managed sessions; revocation goes through Supabase Auth. */
function createAuthSessionRepository({ db } = {}) {
  if (!db || typeof db.query !== 'function') throw new TypeError('A PostgreSQL query interface is required.');

  async function isActive({ sessionId, userId }) {
    const result = await db.query(`
      SELECT EXISTS (
        SELECT 1 FROM auth.sessions
        WHERE id = $1 AND user_id = $2
          AND (not_after IS NULL OR not_after > CURRENT_TIMESTAMP)
      ) AS active
    `, [sessionId, userId]);
    return result.rows[0]?.active === true;
  }

  return { isActive };
}

module.exports = { createAuthSessionRepository };
