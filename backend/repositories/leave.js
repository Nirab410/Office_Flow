/** All leave writes must serialize on the employee row before checking overlap/usage. */
function createLeaveRepository({ db } = {}) {
  if (!db || typeof db.connect !== 'function') throw new TypeError('A PostgreSQL connection pool is required.');

  async function withTransaction(work) {
    if (typeof work !== 'function') throw new TypeError('A leave transaction callback is required.');
    const client = await db.connect();
    let begun = false;
    let releaseError;
    try {
      // Reads after an employee lock wait must see requests committed by its prior holder.
      await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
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

        async lockEmployee(userId) {
          const result = await client.query(`
            SELECT id, user_id AS "userId", employment_status AS "employmentStatus"
            FROM public.employees
            WHERE user_id = $1
            FOR UPDATE
          `, [userId]);
          return result.rows[0] ?? null;
        },

        // Discover the mutex without locking the child request ahead of its employee.
        async findRequestEmployeeId(requestId) {
          const result = await client.query(`
            SELECT employee_id AS "employeeId" FROM public.leave_requests WHERE id = $1
          `, [requestId]);
          return result.rows[0]?.employeeId ?? null;
        },

        async lockEmployeeById(employeeId) {
          const result = await client.query(`
            SELECT employee.id, employee.user_id AS "userId", profile.full_name AS name
            FROM public.employees AS employee
            JOIN public.app_users AS profile ON profile.id = employee.user_id
            WHERE employee.id = $1
            FOR UPDATE OF employee FOR SHARE OF profile
          `, [employeeId]);
          return result.rows[0] ?? null;
        },

        async lockRequest(requestId) {
          const result = await client.query(`
            SELECT id, employee_id AS "employeeId", leave_type_id AS "leaveTypeId",
                   to_char(start_date, 'YYYY-MM-DD') AS "startDate",
                   to_char(end_date, 'YYYY-MM-DD') AS "endDate",
                   reason, status, reviewed_by AS "reviewedBy", reviewed_at AS "reviewedAt"
            FROM public.leave_requests WHERE id = $1 FOR UPDATE
          `, [requestId]);
          return result.rows[0] ?? null;
        },

        async lockLeaveType(name) {
          const result = await client.query(`
            SELECT id, leave_name AS name, default_days AS "defaultDays"
            FROM public.leave_types
            WHERE leave_name = $1
            FOR SHARE
          `, [name]);
          return result.rows[0] ?? null;
        },

        async lockLeaveTypeById(typeId) {
          const result = await client.query(`
            SELECT id, leave_name AS name, default_days AS "defaultDays"
            FROM public.leave_types WHERE id = $1 FOR SHARE
          `, [typeId]);
          return result.rows[0] ?? null;
        },

        async hasOverlappingLeave({ employeeId, startDate, endDate, excludeRequestId = null }) {
          const result = await client.query(`
            SELECT EXISTS (
              SELECT 1 FROM public.leave_requests
              WHERE employee_id = $1 AND status IN ('pending', 'approved')
                AND start_date <= $3::date AND end_date >= $2::date
                AND ($4::integer IS NULL OR id <> $4)
            ) AS overlaps
          `, [employeeId, startDate, endDate, excludeRequestId]);
          if (typeof result.rows[0]?.overlaps !== 'boolean') throw new Error('Invalid leave overlap result.');
          return result.rows[0].overlaps;
        },

        async checkYearAllowance({ employeeId, leaveTypeId, year, defaultDays, requestedDays }) {
          const prefix = String(year).padStart(4, '0');
          const result = await client.query(`
            WITH allowance AS MATERIALIZED (
              SELECT total_days FROM public.leave_balances
              WHERE employee_id = $1 AND leave_type_id = $2 AND year = $3
              FOR SHARE
            ), usage AS (
              SELECT COALESCE(SUM(
                LEAST(end_date, $5::date) - GREATEST(start_date, $4::date) + 1
              ), 0) AS used_days
              FROM public.leave_requests
              WHERE employee_id = $1 AND leave_type_id = $2 AND status = 'approved'
                AND start_date <= $5::date AND end_date >= $4::date
            ), quota AS (
              SELECT COALESCE((SELECT total_days FROM allowance), $6::numeric) AS total_days
            )
            SELECT quota.total_days::text AS "totalDays",
                   quota.total_days >= usage.used_days + $7::integer AS allowed
            FROM quota CROSS JOIN usage
          `, [employeeId, leaveTypeId, year, `${prefix}-01-01`, `${prefix}-12-31`, defaultDays, requestedDays]);
          return result.rows[0] ?? null;
        },

        async insertRequest({ employeeId, leaveTypeId, startDate, endDate, reason }) {
          const result = await client.query(`
            INSERT INTO public.leave_requests (employee_id, leave_type_id, start_date, end_date, reason, status)
            VALUES ($1, $2, $3::date, $4::date, $5, 'pending')
            RETURNING id, employee_id AS "employeeId", leave_type_id AS "leaveTypeId",
                      to_char(start_date, 'YYYY-MM-DD') AS "startDate",
                      to_char(end_date, 'YYYY-MM-DD') AS "endDate",
                      reason, status, reviewed_by AS "reviewedBy", reviewed_at AS "reviewedAt"
          `, [employeeId, leaveTypeId, startDate, endDate, reason]);
          if (result.rowCount !== 1 || !Number.isInteger(result.rows[0]?.id) || result.rows[0].id < 1) {
            throw new Error('Leave insertion did not return a request.');
          }
          return result.rows[0];
        },

        async reviewRequest({ requestId, employeeId, status, reviewerId }) {
          const result = await client.query(`
            UPDATE public.leave_requests
            SET status = $3, reviewed_by = $4, reviewed_at = CURRENT_TIMESTAMP,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = $1 AND employee_id = $2 AND status = 'pending'
            RETURNING id, employee_id AS "employeeId", leave_type_id AS "leaveTypeId",
                      to_char(start_date, 'YYYY-MM-DD') AS "startDate",
                      to_char(end_date, 'YYYY-MM-DD') AS "endDate",
                      reason, status, reviewed_by AS "reviewedBy", reviewed_at AS "reviewedAt"
          `, [requestId, employeeId, status, reviewerId]);
          if (result.rowCount !== 1) throw new Error('Leave review did not update exactly one pending request.');
          return result.rows[0];
        },

        // Called after the pending -> approved update, inside the same employee mutex/transaction.
        // Rebuild the snapshot from the approved ledger instead of incrementing a stale cache.
        async synchronizeYearBalance({ employeeId, leaveTypeId, year, defaultDays }) {
          const prefix = String(year).padStart(4, '0');
          const result = await client.query(`
            WITH approved_usage AS (
              SELECT COALESCE(SUM(
                LEAST(end_date, $5::date) - GREATEST(start_date, $4::date) + 1
              ), 0) AS used_days
              FROM public.leave_requests
              WHERE employee_id = $1 AND leave_type_id = $2 AND status = 'approved'
                AND start_date <= $5::date AND end_date >= $4::date
            )
            INSERT INTO public.leave_balances (employee_id, leave_type_id, year, total_days, used_days)
            SELECT $1, $2, $3, COALESCE((
              SELECT total_days FROM public.leave_balances
              WHERE employee_id = $1 AND leave_type_id = $2 AND year = $3
            ), $6::numeric), approved_usage.used_days
            FROM approved_usage
            ON CONFLICT (employee_id, leave_type_id, year)
            DO UPDATE SET used_days = EXCLUDED.used_days
            RETURNING id
          `, [employeeId, leaveTypeId, year, `${prefix}-01-01`, `${prefix}-12-31`, defaultDays]);
          if (result.rowCount !== 1 || !Number.isInteger(result.rows[0]?.id) || result.rows[0].id < 1) {
            throw new Error('Leave balance synchronization did not return a balance.');
          }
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
      client.release(releaseError);
    }
  }

  return { withTransaction };
}

module.exports = { createLeaveRepository };
