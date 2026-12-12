/** Adapter for the existing Supabase-linked public.app_users schema. */
function createUserProfileRepository({ db } = {}) {
  if (!db || typeof db.query !== 'function') throw new TypeError('A PostgreSQL query interface is required.');

  async function assertEmployeeRole() {
    const result = await db.query('SELECT id FROM public.roles WHERE role_name = $1', ['Employee']);
    if (!result.rows.length) throw new Error('The database must contain the Employee role before registration.');
  }

  async function ensureEmployeeProfile({ userId, email, name }) {
    // Duplicate signups can have obfuscated IDs. Require an actual matching
    // identity; never overwrite an existing profile, role or activation status.
    const result = await db.query(`
      INSERT INTO public.app_users (id, role_id, full_name, is_active)
      SELECT identity.id, employee_role.id, $3, TRUE
      FROM auth.users AS identity
      JOIN public.roles AS employee_role ON employee_role.role_name = 'Employee'
      WHERE identity.id = $1 AND lower(identity.email) = $2
      ON CONFLICT (id) DO NOTHING
    `, [userId, email, name]);
    return result.rowCount === 1;
  }

  return { assertEmployeeRole, ensureEmployeeProfile };
}

module.exports = { createUserProfileRepository };
