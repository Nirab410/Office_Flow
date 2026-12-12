/** Booking writes serialize on their room before reading conflicts or changing reservations. */
function createRoomRepository({ db } = {}) {
  if (!db || typeof db.connect !== 'function') throw new TypeError('A PostgreSQL connection pool is required.');

  async function withTransaction(work) {
    if (typeof work !== 'function') throw new TypeError('A room transaction callback is required.');
    const client = await db.connect();
    let begun = false;
    let releaseError;
    try {
      // A conflict query after a room-lock wait must see its previous holder's committed booking.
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

        async lockRoom(roomId) {
          const result = await client.query(`
            SELECT id, room_name AS name, is_available AS "isAvailable"
            FROM public.meeting_rooms WHERE id = $1 FOR UPDATE
          `, [roomId]);
          return result.rows[0] ?? null;
        },

        async hasOverlappingBooking({ roomId, date, startTime, endTime }) {
          const result = await client.query(`
            SELECT EXISTS (
              SELECT 1 FROM public.meetings
              WHERE room_id = $1 AND meeting_date = $2::date
                AND status IS DISTINCT FROM 'cancelled'
                AND start_time < $4::time AND end_time > $3::time
            ) AS overlaps
          `, [roomId, date, startTime, endTime]);
          if (typeof result.rows[0]?.overlaps !== 'boolean') throw new Error('Invalid booking overlap result.');
          return result.rows[0].overlaps;
        },

        async insertBooking({ roomId, organizerId, date, startTime, endTime, purpose }) {
          const result = await client.query(`
            INSERT INTO public.meetings (room_id, organizer_id, meeting_date, start_time, end_time, title, status)
            VALUES ($1, $2, $3::date, $4::time, $5::time, $6, 'scheduled')
            RETURNING id, room_id AS "roomId", organizer_id AS "bookedById",
                      to_char(meeting_date, 'YYYY-MM-DD') AS date,
                      to_char(meeting_date + start_time, 'HH24:MI') AS "startTime",
                      to_char(meeting_date + end_time, 'HH24:MI') AS "endTime",
                      title AS purpose, status, created_at AS "createdAt"
          `, [roomId, organizerId, date, startTime, endTime, purpose]);
          if (result.rowCount !== 1 || !Number.isInteger(result.rows[0]?.id) || result.rows[0].id < 1) {
            throw new Error('Booking insertion did not return a booking.');
          }
          return result.rows[0];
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

module.exports = { createRoomRepository };
