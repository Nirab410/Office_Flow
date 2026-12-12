/** PostgreSQL task writes. Every operation in a callback uses one checked-out client. */
function createTaskRepository({ db } = {}) {
  if (!db || typeof db.connect !== 'function') throw new TypeError('A PostgreSQL connection pool is required.');

  async function withTransaction(work) {
    if (typeof work !== 'function') throw new TypeError('A task transaction callback is required.');
    const client = await db.connect();
    let begun = false;
    let releaseError;
    try {
      await client.query('BEGIN');
      begun = true;
      await client.query("SET LOCAL statement_timeout = '5s'");

      const store = {
        async lockCreatorProfile(userId) {
          const result = await client.query(`
            SELECT profile.id, profile.full_name AS name,
                   application_role.role_name AS role, profile.is_active AS active
            FROM public.app_users AS profile
            JOIN public.roles AS application_role ON application_role.id = profile.role_id
            WHERE profile.id = $1
            FOR SHARE OF profile, application_role
          `, [userId]);
          return result.rows[0] ?? null;
        },

        async lockAssignee(userId) {
          const result = await client.query(`
            SELECT employee.id AS "employeeId", profile.id, profile.full_name AS name,
                   application_role.role_name AS role, profile.is_active AS active,
                   employee.employment_status AS "employmentStatus"
            FROM public.app_users AS profile
            JOIN public.roles AS application_role ON application_role.id = profile.role_id
            JOIN public.employees AS employee ON employee.user_id = profile.id
            WHERE profile.id = $1
            FOR SHARE OF profile, application_role, employee
          `, [userId]);
          return result.rows[0] ?? null;
        },

        async insertTask({ title, description, creatorId, priority, dueDate }) {
          const result = await client.query(`
            INSERT INTO public.tasks (title, description, created_by, priority, status, due_date)
            VALUES ($1, $2, $3, $4, 'pending', $5::date)
            RETURNING id, title, description, created_by AS "createdBy", priority, status,
                      to_char(start_date, 'YYYY-MM-DD') AS "startDate",
                      to_char(due_date, 'YYYY-MM-DD') AS "dueDate"
          `, [title, description, creatorId, priority, dueDate]);
          const task = result.rows[0];
          if (result.rowCount !== 1 || !Number.isInteger(task?.id) || task.id < 1) {
            throw new Error('Task insertion did not return a task.');
          }
          return task;
        },

        async insertAssignment({ taskId, employeeId, assignedBy }) {
          const result = await client.query(`
            INSERT INTO public.task_assignments (task_id, employee_id, assigned_by)
            VALUES ($1, $2, $3)
            RETURNING id
          `, [taskId, employeeId, assignedBy]);
          if (result.rowCount !== 1) throw new Error('Task assignment was not persisted.');
        },
      };

      const result = await work(store);
      await client.query('COMMIT');
      begun = false;
      return result;
    } catch (error) {
      if (begun) {
        try { await client.query('ROLLBACK'); }
        catch (rollbackError) { releaseError = rollbackError; }
      } else releaseError = error;
      throw error;
    } finally {
      // A failed rollback leaves an unsafe connection; remove it from the pool.
      client.release(releaseError);
    }
  }

  return { withTransaction };
}

module.exports = { createTaskRepository };
