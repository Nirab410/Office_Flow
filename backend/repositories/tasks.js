const TASK_FIELDS = `task.id, task.title, task.description, task.created_by AS "createdBy",
  task.priority, task.status,
  to_char(task.start_date, 'YYYY-MM-DD') AS "startDate",
  to_char(task.due_date, 'YYYY-MM-DD') AS "dueDate",
  COALESCE((
    SELECT jsonb_agg(jsonb_build_object('id', profile.id, 'name', profile.full_name) ORDER BY profile.id)
    FROM public.task_assignments AS assignment
    JOIN public.employees AS employee ON employee.id = assignment.employee_id
    JOIN public.app_users AS profile ON profile.id = employee.user_id
    WHERE assignment.task_id = task.id
  ), '[]'::jsonb) AS assignees`;

/** Every operation in a callback uses one checked-out client. */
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
        async lockUserProfile(userId) {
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

        async listVisibleTasks({ scope, filters }) {
          const result = await client.query(`
            SELECT ${TASK_FIELDS}
            FROM public.tasks AS task
            WHERE ($1::uuid IS NULL OR EXISTS (
              SELECT 1 FROM public.task_assignments AS visible_assignment
              JOIN public.employees AS visible_employee ON visible_employee.id = visible_assignment.employee_id
              WHERE visible_assignment.task_id = task.id AND visible_employee.user_id = $1
            ))
            AND ($2::text IS NULL OR task.status = $2)
            AND ($3::text IS NULL OR task.priority = $3)
            AND ($4::uuid IS NULL OR EXISTS (
              SELECT 1 FROM public.task_assignments AS filtered_assignment
              JOIN public.employees AS filtered_employee ON filtered_employee.id = filtered_assignment.employee_id
              WHERE filtered_assignment.task_id = task.id AND filtered_employee.user_id = $4
            ))
            AND ($5::text = '' OR strpos(lower(COALESCE(task.title, '') || ' ' || COALESCE(task.description, '')), lower($5)) > 0
              OR EXISTS (
                SELECT 1 FROM public.task_assignments AS search_assignment
                JOIN public.employees AS search_employee ON search_employee.id = search_assignment.employee_id
                JOIN public.app_users AS search_profile ON search_profile.id = search_employee.user_id
                WHERE search_assignment.task_id = task.id AND strpos(lower(search_profile.full_name), lower($5)) > 0
              ))
            AND ($6::integer IS NULL OR task.id < $6)
            ORDER BY task.id DESC
            LIMIT $7::integer
          `, [scope.assigneeUserId, filters.status, filters.priority, filters.assigneeId,
            filters.search, filters.beforeId, filters.limit + 1]);
          return result.rows;
        },

        async findVisibleTask({ taskId, scope }) {
          const result = await client.query(`
            SELECT ${TASK_FIELDS}
            FROM public.tasks AS task
            WHERE task.id = $1
            AND ($2::uuid IS NULL OR EXISTS (
              SELECT 1 FROM public.task_assignments AS visible_assignment
              JOIN public.employees AS visible_employee ON visible_employee.id = visible_assignment.employee_id
              WHERE visible_assignment.task_id = task.id AND visible_employee.user_id = $2
            ))
          `, [taskId, scope.assigneeUserId]);
          return result.rows[0] ?? null;
        },

        async lockVisibleTask({ taskId, scope }) {
          const result = await client.query(`
            SELECT task.id, task.status,
                   to_char(task.start_date, 'YYYY-MM-DD') AS "startDate",
                   to_char(task.due_date, 'YYYY-MM-DD') AS "dueDate"
            FROM public.tasks AS task
            WHERE task.id = $1
            AND ($2::uuid IS NULL OR EXISTS (
              SELECT 1 FROM public.task_assignments AS visible_assignment
              JOIN public.employees AS visible_employee ON visible_employee.id = visible_assignment.employee_id
              WHERE visible_assignment.task_id = task.id AND visible_employee.user_id = $2
            ))
            FOR UPDATE OF task
          `, [taskId, scope.assigneeUserId]);
          return result.rows[0] ?? null;
        },

        async lockTaskAssignments(taskId) {
          const result = await client.query(`
            SELECT assignment.id, employee.user_id AS "userId"
            FROM public.task_assignments AS assignment
            JOIN public.employees AS employee ON employee.id = assignment.employee_id
            WHERE assignment.task_id = $1
            ORDER BY assignment.id
            FOR SHARE OF assignment, employee
          `, [taskId]);
          return result.rows;
        },

        async updateTaskStatus({ taskId, status, previousStatus }) {
          const result = await client.query(`
            UPDATE public.tasks
            SET status = $2, updated_at = CURRENT_TIMESTAMP
            WHERE id = $1 AND status IS NOT DISTINCT FROM $3::text
            RETURNING id
          `, [taskId, status, previousStatus]);
          if (result.rowCount !== 1 || result.rows[0]?.id !== taskId) {
            throw new Error('The locked task status was not updated.');
          }
        },

        async updateTaskDetails({ taskId, title, description, priority, dueDate }) {
          const result = await client.query(`
            UPDATE public.tasks
            SET title = $2, description = $3, priority = $4, due_date = $5::date,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = $1
            RETURNING id
          `, [taskId, title, description, priority, dueDate]);
          if (result.rowCount !== 1 || result.rows[0]?.id !== taskId) {
            throw new Error('The locked task details were not updated.');
          }
        },

        async removeAssignment({ taskId, assignmentId }) {
          const result = await client.query(`
            DELETE FROM public.task_assignments
            WHERE id = $1 AND task_id = $2
            RETURNING id
          `, [assignmentId, taskId]);
          if (result.rowCount !== 1 || result.rows[0]?.id !== assignmentId) {
            throw new Error('The locked task assignment was not removed.');
          }
        },

        async deleteTask(taskId) {
          // Existing foreign keys cascade to this task's assignments/comments.
          const result = await client.query(`
            DELETE FROM public.tasks
            WHERE id = $1
            RETURNING id
          `, [taskId]);
          if (result.rowCount !== 1 || result.rows[0]?.id !== taskId) {
            throw new Error('The locked task was not deleted.');
          }
        },

        async listTaskAssignees({ filters }) {
          const result = await client.query(`
            SELECT employee.id AS "employeeId", profile.id, profile.full_name AS name,
                   application_role.role_name AS role, profile.is_active AS active,
                   employee.employment_status AS "employmentStatus"
            FROM public.app_users AS profile
            JOIN public.roles AS application_role ON application_role.id = profile.role_id
            JOIN public.employees AS employee ON employee.user_id = profile.id
            WHERE profile.is_active = TRUE AND employee.employment_status = 'active'
              AND application_role.role_name = ANY($4::text[])
              AND ($1::text = '' OR strpos(lower(profile.full_name), lower($1)) > 0)
              AND ($2::uuid IS NULL OR profile.id > $2)
            ORDER BY profile.id ASC
            LIMIT $3::integer
          `, [filters.search, filters.afterId, filters.limit + 1, ['Admin', 'Manager', 'HR', 'Employee']]);
          return result.rows;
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
