# Meeting-room backend: validation and booking creation

This checkpoint implements booking/room form validation, office-clock and interval
helpers, internal permission rules and transactional booking creation. Cancellation,
room management, public queries and API routes are later checkpoints. The React
screen still uses demo data. Pure helpers alone cannot authenticate/save a booking;
use the service below for verified identity and database conflict prevention.

## API teammate: create a booking

Use the database pool and configured session service described in the backend
README. Construct this once during application setup:

```js
const { createRoomRepository } = require('./repositories/rooms');
const { createRoomService } = require('./rooms/service');

const roomService = createRoomService({
  sessions: sessionService,
  rooms: createRoomRepository({ db }),
});

const result = await roomService.createBooking(accessTokenFromCookie, request.body);
// Return HTTP 201 with result after the promise succeeds.
```

The raw access token must come from the authenticated cookie transport. A claimed
request user or demo identity is not an authentication input. The service verifies
the session, validates the form, then rechecks/locks the current application
profile and role inside the transaction. All four supported active roles can book
as themselves. No employee onboarding row is required: the organizer FK references
`app_users`. Request-body organizer/status/room-name/availability fields are ignored.

Creation returns this public shape:

```js
{
  booking: {
    id: 100,
    roomId: 1,
    roomName: 'Summit Room',
    bookedById: 'verified-user-uuid',
    bookedBy: 'Ayesha',
    date: '2026-12-15',
    startTime: '10:00',
    endTime: '11:00',
    purpose: 'Project planning',
    status: 'scheduled',
    createdAt: '2026-12-13T04:35:59.999Z',
  },
}
```

Booking/room IDs are database integers; `bookedById` is the organizer's user UUID.
Display names come from the locked room/profile records. `createdAt` is generated
by PostgreSQL and returned as an ISO timestamp. The DTO excludes raw/internal
columns, provider data, session values and meeting links. This creation DTO uses
the minute-resolution form contract; legacy request reads will be a separate
checkpoint with full stored-time handling.

The repository uses one checked-out PostgreSQL client, explicit READ COMMITTED
isolation and a five-second timeout for each statement. It locks the current
profile/role with shared locks, then the requested `meeting_rooms` row with
`FOR UPDATE`. After that room lock, the conflict query sees a previous lock
holder's newly committed reservation. Different rooms have separate mutexes.

Room availability must be exactly true. The service checks native database DATE
and TIME values for the selected room and date, using half-open overlap. Existing
seconds/fractions are retained during comparisons. Only a status explicitly equal
to `cancelled` frees a slot; scheduled/completed records and legacy null status
still block conflicting times. Adjacent slots, different rooms and different dates
do not conflict. Organizer identity does not change room occupancy.

The clock/date/start are revalidated after acquiring the room lock and again
immediately before insertion, so a waited-for start minute or prior office date
cannot silently become a new reservation. The insert maps purpose to title,
derives the organizer UUID, and writes the literal initial status `scheduled`.
Inserted values and the public DTO are checked before COMMIT. There are no room,
employee, participant or configuration writes in booking creation.

All room/booking writers must follow the same room mutex protocol, including
future cancellation, rescheduling and room-maintenance updates. Direct database
or Data API writes need equivalent coordination; the existing schema has no
overlap exclusion constraint. This checkpoint makes no schema changes.

Invalid input uses `VALIDATION_ERROR` (400); missing rooms use `NOT_FOUND` (404);
maintenance/null availability and overlapping reservations use `CONFLICT` (409).
The overlap error includes `fieldErrors.form`, and unavailable rooms include
`fieldErrors.roomId`. Auth errors retain their safe codes. Unexpected provider/
database failures or inconsistent results use `SERVICE_UNAVAILABLE` (503), without
private diagnostics in the public error. The API should use the safe `AppError`
code/message/fieldErrors and avoid logging tokens or complete purposes/bodies.

Failure rolls back the insertion; a failed rollback removes the unsafe connection
from the pool. Success is returned only after COMMIT. A lost COMMIT response is
uncertain: the service does not automatically retry. Refresh the reservation list
once the read API is wired. Retrying the same slot while that committed booking
still occupies it returns `CONFLICT` rather than creating a duplicate reservation.

## Booking form contract

```js
const { validateBookingInput } = require('./rooms/validation');

const values = validateBookingInput({
  roomId: '1',
  date: '2026-12-15',
  startTime: '10:00',
  endTime: '11:00',
  purpose: 'Project planning',
}, { now: Date.now() });
// { roomId: 1, date: '2026-12-15', startTime: '10:00',
//   endTime: '11:00', purpose: 'Project planning' }
```

`roomId` is a positive PostgreSQL int4 ID, accepted as a number or canonical
decimal string (`1..2147483647`). The frontend's `room-1` demo IDs must be replaced
with database IDs. `validateRoomId` and `validateBookingId` apply the same rule to
route IDs, with `roomId` or `bookingId` field errors. UUIDs, leading zeroes,
fractions, exponent notation and whitespace are rejected.

Dates must be real, exact `YYYY-MM-DD` calendar dates on or after the current
`Asia/Dhaka` office day. Times must be exact 24-hour `HH:mm` values, `00:00` through
`23:59`. End must be strictly after start on the same date. Seconds, timezone
suffixes, `24:00` and overnight ranges are outside the current form contract.
For today's bookings, start must be later than the current office minute. A start
at 10:35 is already too late when the clock is 10:35:59; 10:36 is still future.
No working-hours or maximum-duration restriction is added by this checkpoint.

Purpose is required, trimmed, single-line text of at most 200 Unicode characters.
This matches the existing `meetings.title` column used for the form's purpose.
Invalid Unicode/control characters are rejected. Errors do not echo the purpose.
The result excludes organizer identity, role, room name/availability, status,
IDs/audit fields and meeting links supplied outside the supported form fields.
The service derives these values from authenticated/database facts.

## Room form contract

`validateRoomInput(input)` returns only
`{ name, location, capacity, amenities, status }`:

- Name is required, trimmed, single-line text of at most 100 Unicode characters.
- Location is required by the current UI, trimmed and single-line, up to 200
  characters. The database itself permits null locations on existing rooms.
- Capacity is a positive whole int4 value, accepting a number or canonical
  decimal string. This matches the database's positive-capacity constraint.
- Amenities is optional, defaults to an empty string when omitted, is trimmed
  and has an application limit of 5,000 Unicode characters. Multiline text and
  tabs are supported; invalid Unicode/control characters are rejected.
- Status is required: `Available` / `available` becomes `available`, while
  `Maintenance` / `maintenance` becomes `maintenance`. Requiring the field
  avoids silently clearing maintenance when a room is edited.

Editable fields map to the database inside the future repository: `name` to
`room_name`, `amenities` to `description`, and status to `is_available` (available
is true, maintenance is false). Incoming `isAvailable`, IDs, roles and audit
fields are not accepted as substitutes. Room-name uniqueness is a database/service
concern, not something a pure validator can check. The UI requires uniqueness
without regard to case; the existing database's simple unique constraint is
case-sensitive. The room-writing checkpoint must enforce that UI rule atomically.

## Internal permissions

Actors must be verified server users with a valid user UUID, `active: true` and
one supported lowercase role. Do not pass a browser demo user, request-body role,
display name or editable Auth metadata into a policy. Service methods
must call `sessionService.verifySession(rawAccessToken)` and recheck the current
`app_users`/`roles` records inside their transactions.

| Action | Employee | HR | Manager / Admin |
| --- | --- | --- | --- |
| Browse rooms / shared reservation schedule | Allowed | Allowed | Allowed |
| Create a booking as the signed-in organizer | Allowed | Allowed | Allowed |
| Add/edit room configuration | Denied | Denied | Allowed |
| Cancel own booking | Allowed | Allowed | Allowed |
| Cancel another organizer's booking | Denied | Denied | Allowed |

`assertCanReadRooms` and `assertCanBookRoom` check the verified active role.
`assertCanReadBooking` also requires an existing booking object. The current
MeetingRooms screen intentionally displays the shared team schedule, including
organizer names and purposes, to all signed-in roles. Unlike leave requests,
booking reads do not use an employee-only visibility scope.

`assertCanManageRooms` allows only managers/admins. `assertCanCancelBooking`
uses `booking.bookedById`, which must be loaded from `meetings.organizer_id`.
It is a user UUID, not an employee row number. UUID comparison is case-insensitive.
Managers/admins can act on a booking whose organizer was deleted and set null;
an employee/HR user cannot claim ownership from a name or missing identity.
The ownership policy itself does not impose a date or status transition: the UI
offers cancellation in its Past view too. Actual cancellation/state handling is
part of the later transaction service, and policy success alone does not mean a
database change has occurred.

`assertRoomBookable(room)` requires a database room object with
`isAvailable === true`. Missing rooms use `NOT_FOUND`; false, null or malformed
availability uses `CONFLICT` with a safe `roomId` error. Availability must come
from the locked room record in the booking service. Switching a room to maintenance
must block new reservations while retaining existing ones, as the UI specifies.

Missing/invalid actor identities use `UNAUTHENTICATED`; inactive accounts and
forbidden actions use `FORBIDDEN`. Missing booking records use `NOT_FOUND`.
Input problems use `VALIDATION_ERROR` and safe `fieldErrors` on `AppError`.

## Office clock and overlap helpers

`officeDateTime(now)` returns `{ date, time }` in `Asia/Dhaka`, using a validated
millisecond clock and 00–23 hours. It shares the existing calendar-date validator
with tasks/leave and does not depend on the execution host's timezone.

`bookingIntervalsOverlap(first, second)` accepts two `{ date, startTime, endTime }`
form intervals for the same room. Ranges are half-open: `[start, end)`. Equal,
contained and partially overlapping slots conflict. Adjacent slots such as
10:00–11:00 and 11:00–12:00 do not. Different dates do not overlap. Invalid dates,
times or reversed/empty intervals throw `TypeError`; validation produces safe
client errors before these calculations.

This helper compares canonical form intervals only. The database conflict query
compares native DATE/TIME columns at their full stored precision, preserving
existing seconds/fractions. It checks the requested room/date using
`new_start < existing_end AND new_end > existing_start` and ignores only explicit
cancelled reservations.
Two concurrent clients cannot rely on a previously loaded availability list or
this pure helper for exclusion. Creation/cancellation/room edits must use a
consistent room-first lock order; recheck clock, availability and conflicts after
waiting for the room lock and before writing.

## Inspected database and remaining checkpoints

Schema metadata was inspected read-only on 2026-12-13:

- `meeting_rooms`: integer ID; unique `room_name` (varchar 100); optional
  `location` (varchar 200) and `description`; positive integer `capacity`;
  nullable `is_available` default true; creation timestamp.
- `meetings`: integer ID; required `title` (varchar 200); optional description;
  organizer UUID referencing `app_users` with `ON DELETE SET NULL`; nullable
  room ID referencing `meeting_rooms` with `ON DELETE SET NULL`; required
  `meeting_date` DATE, `start_time` and `end_time` TIME WITHOUT TIME ZONE;
  `end_time > start_time` constraint; optional meeting link and timestamps.
- Meeting status defaults to `scheduled`; allowed non-null values are
  `scheduled`, `completed` and `cancelled`. The column itself permits null.
  The inspected trigger only maintains the update timestamp.
- `meeting_participants` separately links meetings to employee records. The
  current booking form has no attendee input. Booking organizer identity points
  directly to `app_users`; creating a booking does not inherently require an
  `employees` row as leave submission does.

The existing schema has no inspected overlap exclusion constraint. The separate
date/time fields carry no timezone, so new reservations will use the explicit
Dhaka office-time convention. API/frontend integration must use that same zone;
the current demo uses the browser's local clock. This checkpoint does not change
existing records or infer the intended timezone of older reservations.

Next checkpoints are reservation reads/cancellation, then room management and
the full API handoff. No schema changes or new dependencies were needed.

Run `npm --prefix backend test` from the repository root. Tests cover role and
ownership boundaries, malformed identities, numeric ID/capacity limits, Unicode
text, exact date/time formats, Dhaka midnight/New Year, future starts, same-day
ranges and half-open overlap. Booking creation tests combine the production
service/repository with simulated Auth/PostgreSQL dependencies. They cover
server-owned identity, availability changes, native-time precision, competing
requests for one/different rooms, rollback and uncertain COMMIT responses.

All four creation SQL statements passed `EXPLAIN` without `ANALYZE` against the
configured schema in a read-only transaction on 2026-12-13. This validates query
planning without executing application reads/inserts. No live bookings/accounts
were read or changed by the verification. Simulated concurrency tests and query
planning do not replace live workflow testing with dedicated authenticated users;
that testing and HTTP/frontend integration remain pending.

References: [PostgreSQL date/time types](https://www.postgresql.org/docs/current/datatype-datetime.html),
[transaction lock ordering](https://www.postgresql.org/docs/current/explicit-locking.html#LOCKING-DEADLOCKS),
[read-committed behavior](https://www.postgresql.org/docs/current/transaction-iso.html#XACT-READ-COMMITTED).
