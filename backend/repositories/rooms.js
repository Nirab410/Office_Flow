const BOOKING_FIELDS = `booking.id, booking.room_id AS "roomId", room.room_name AS "roomName",
  booking.organizer_id AS "bookedById", organizer.full_name AS "bookedBy",
  to_char(booking.meeting_date, 'YYYY-MM-DD') AS date,
  booking.start_time::text AS "startTime", booking.end_time::text AS "endTime",
  booking.title AS purpose, booking.status, booking.created_at AS "createdAt"`;
const BOOKING_JOINS = `FROM public.meetings AS booking
  LEFT JOIN public.meeting_rooms AS room ON room.id = booking.room_id
  LEFT JOIN public.app_users AS organizer ON organizer.id = booking.organizer_id`;
const ROOM_FIELDS = `id, room_name AS name, location, capacity, description AS amenities,
  is_available AS "isAvailable", created_at AS "createdAt"`;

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
            SELECT ${ROOM_FIELDS}
            FROM public.meeting_rooms WHERE id = $1 FOR UPDATE
          `, [roomId]);
          return result.rows[0] ?? null;
        },

        async listRooms(filters) {
          const result = await client.query(`
            SELECT ${ROOM_FIELDS} FROM public.meeting_rooms
            WHERE ($1::boolean IS NULL OR is_available = $1)
              AND ($2::integer IS NULL OR id > $2)
            ORDER BY id LIMIT $3::integer
          `, [filters.status === null ? null : filters.status === 'available', filters.afterId, filters.limit + 1]);
          return result.rows;
        },

        async findRoom(roomId) {
          const result = await client.query(`SELECT ${ROOM_FIELDS} FROM public.meeting_rooms WHERE id = $1`, [roomId]);
          return result.rows[0] ?? null;
        },

        async lockRoomCatalog() {
          // Reserved application namespace ('OFLO', 1). Transaction locks work with pooled connections.
          await client.query('SELECT pg_advisory_xact_lock($1::integer, $2::integer)', [0x4f464c4f, 1]);
        },

        async isRoomNameTaken({ name, excludeId = null }) {
          const result = await client.query(`
            SELECT EXISTS (SELECT 1 FROM public.meeting_rooms
              WHERE lower(room_name) = lower($1) AND ($2::integer IS NULL OR id <> $2)) AS taken
          `, [name, excludeId]);
          if (typeof result.rows[0]?.taken !== 'boolean') throw new Error('Invalid room name lookup result.');
          return result.rows[0].taken;
        },

        async insertRoom({ name, location, capacity, amenities, status }) {
          const result = await client.query(`
            INSERT INTO public.meeting_rooms (room_name, location, capacity, description, is_available)
            VALUES ($1, $2, $3, $4, $5) RETURNING ${ROOM_FIELDS}
          `, [name, location, capacity, amenities, status === 'available']);
          if (result.rowCount !== 1 || !Number.isInteger(result.rows[0]?.id) || result.rows[0].id < 1) {
            throw new Error('Room insertion did not return a room.');
          }
          return result.rows[0];
        },

        async updateRoom({ roomId, name, location, capacity, amenities, status }) {
          const result = await client.query(`
            UPDATE public.meeting_rooms
            SET room_name = $2, location = $3, capacity = $4, description = $5, is_available = $6
            WHERE id = $1 RETURNING ${ROOM_FIELDS}
          `, [roomId, name, location, capacity, amenities, status === 'available']);
          if (result.rowCount !== 1 || result.rows[0]?.id !== roomId) throw new Error('The locked room was not updated.');
          return result.rows[0];
        },

        async listBookings({ filters, at }) {
          const result = await client.query(`
            SELECT ${BOOKING_FIELDS} ${BOOKING_JOINS}
            WHERE (($3::text IS NULL AND booking.status IS DISTINCT FROM 'cancelled') OR booking.status = $3)
              AND ($4::integer IS NULL OR booking.room_id = $4)
              AND ($2::text IS NULL
                OR ($2 = 'upcoming' AND booking.meeting_date + booking.end_time >= ($1::timestamptz AT TIME ZONE 'Asia/Dhaka'))
                OR ($2 = 'past' AND booking.meeting_date + booking.end_time < ($1::timestamptz AT TIME ZONE 'Asia/Dhaka')))
              AND ($7::integer IS NULL OR (booking.meeting_date, booking.start_time, booking.id) > ($5::date, $6::time, $7))
            ORDER BY booking.meeting_date, booking.start_time, booking.id
            LIMIT $8::integer
          `, [at, filters.period, filters.status, filters.roomId, filters.cursor?.date ?? null,
            filters.cursor?.startTime ?? null, filters.cursor?.id ?? null, filters.limit + 1]);
          return result.rows;
        },

        async findBooking(bookingId) {
          const result = await client.query(`SELECT ${BOOKING_FIELDS} ${BOOKING_JOINS} WHERE booking.id = $1`, [bookingId]);
          return result.rows[0] ?? null;
        },

        async findBookingRoom(bookingId) {
          const result = await client.query('SELECT id, room_id AS "roomId" FROM public.meetings WHERE id = $1', [bookingId]);
          return result.rows[0] ?? null;
        },

        async lockBooking(bookingId) {
          const result = await client.query(`
            SELECT id, room_id AS "roomId", organizer_id AS "bookedById",
                   to_char(meeting_date, 'YYYY-MM-DD') AS date, start_time::text AS "startTime",
                   end_time::text AS "endTime", title AS purpose, status, created_at AS "createdAt"
            FROM public.meetings WHERE id = $1 FOR UPDATE
          `, [bookingId]);
          return result.rows[0] ?? null;
        },

        async cancelBooking({ bookingId, roomId, previousStatus }) {
          const result = await client.query(`
            UPDATE public.meetings SET status = 'cancelled', updated_at = CURRENT_TIMESTAMP
            WHERE id = $1 AND room_id IS NOT DISTINCT FROM $2::integer AND status IS NOT DISTINCT FROM $3::text
            RETURNING id
          `, [bookingId, roomId, previousStatus]);
          if (result.rowCount !== 1 || result.rows[0]?.id !== bookingId) throw new Error('The locked booking was not cancelled.');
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
