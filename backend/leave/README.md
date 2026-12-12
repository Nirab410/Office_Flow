# Leave backend: validation, permissions and submission

The backend implements validation, internal permissions, calendar calculations
and transactional submission. Approval/rejection, public request/balance queries
and API routes are later checkpoints. The frontend still uses demo data.

## API teammate: submit leave

Use the database pool and configured session service from the authentication
setup in the backend README. Construct dependencies during application setup:

```js
const { createLeaveRepository } = require('./repositories/leave');
const { createLeaveService } = require('./leave/service');

const leaveService = createLeaveService({
  sessions: sessionService,
  leaves: createLeaveRepository({ db }),
});

const result = await leaveService.submitLeave(accessTokenFromCookie, requestBody);
// Return HTTP 201 with result after the promise succeeds.
```

Input is `{ type, startDate, endDate, reason }`. The service verifies the raw
access token with `sessionService.verifySession`, then rechecks the database
profile/role and requires an active employee record linked to that user UUID.
All four supported roles can apply for their own leave when actively onboarded.
Requests cannot submit leave for a different employee or supply a review decision.

The result is `{ leave }` with this public shape:

```js
{
  id: 100,                           // Numeric leave request ID
  employeeUserId: 'verified-user-uuid',
  employeeName: 'Ayesha',
  type: 'Annual Leave',
  startDate: '2026-12-18',
  endDate: '2026-12-20',
  reason: 'Family visit',
  status: 'pending',
  reviewedBy: null,
  reviewedAt: null,
  days: 3,
  daysByYear: [{ year: 2026, days: 3 }],
}
```

The owner UUID/display name come from verified database identity. The numeric
employee row ID remains internal. Map the demo's `employeeId` identity field to
`employeeUserId` in the frontend adapter. Day counts come from stored dates.
Only the owner receives this submission result; future read services must apply
the permission scope below. Leave reasons may be private: do not log complete
request bodies/results or raw database diagnostics.

The transaction uses explicit READ COMMITTED isolation and one checked-out client.
It locks the user's profile/role, then the employee row with `FOR UPDATE`, followed
by the selected type and any existing allowance rows with shared locks. After an
employee lock wait, subsequent queries see newly committed requests. All future
leave approvals/cancellations or other writes must acquire the same employee lock
before reading overlap/usage and changing requests/balances. Direct database/Data
API writers need equivalent safeguards; no overlap exclusion constraint is added
by this checkpoint.

The service rechecks the dates after lock waits and rejects overlap with any
pending/approved request for the same employee, regardless of leave type. Rejected
or cancelled requests and other employees' requests do not block the dates.

Paid allowance is checked separately for each year touched by the request. An
existing `leave_balances.total_days` overrides the type's `default_days` for that
employee/type/year. Without a row, the type default applies. Usage is calculated
from approved date ranges clipped to the relevant year, not supplied day counts
or a potentially stale cached `used_days`. PostgreSQL NUMERIC arithmetic performs
the comparison, preserving fractional allowances. Invalid allowance results fail
closed. Only the explicit database type `Unpaid Leave` skips quota checks; zero
default days never imply unlimited leave for another type.

Submission saves `pending` and does not create/deduct balance rows or reserve
quota. Multiple non-overlapping pending requests can therefore compete for the
remaining allowance. Approval must recheck the latest overlap/usage and update
the request/balance atomically; that operation is the next checkpoint.

Invalid forms/types or exhausted quota produce `VALIDATION_ERROR` (400), overlap
produces `CONFLICT` (409), and inactive/missing onboarding produces `FORBIDDEN`
(403). Auth errors retain their safe codes. Unexpected provider/database failures
produce a safe `SERVICE_UNAVAILABLE` (503). Failed writes or inconsistent inserted
records roll back; failed rollback removes the connection from the pool. Success
is returned only after COMMIT. An interrupted COMMIT response can leave the result
uncertain, so avoid automatic creation retries and refresh the request list when
that API becomes available.

## Application and review input

`validateLeaveApplicationInput(input, { now })` returns only
`{ type, startDate, endDate, reason }`:

- `type` is a required, trimmed label of at most 80 Unicode characters, matching
  `leave_types.leave_name`. The submission service resolves the existing database
  type and allowance. Type IDs and quota amounts are not hardcoded.
- Dates are real calendar dates in exact `YYYY-MM-DD` format. Both dates must be
  today or later in the `Asia/Dhaka` office calendar, and end must not precede start.
- Reason is required, trimmed and limited to 5,000 Unicode characters. Multiline
  text and tabs are accepted; invalid Unicode/control characters are rejected.
- Employee identity, role, initial status, day count, allowance, usage, reviewer
  identity and audit fields are excluded from the result. They are server-owned.

`validateLeaveReviewInput({ status })` accepts `Approved` / `approved` or
`Rejected` / `rejected`, returning only the lowercase database status. Pending
and cancellation are not review decisions. Caller-supplied reviewer/balance data
is ignored. Cancellation is outside the current screen's review workflow.

`validateLeaveRequestId(value)` accepts positive PostgreSQL int4 IDs as numbers
or canonical decimal route strings (`1..2147483647`). Demo IDs, UUIDs, leading
zeroes and alternative numeric formats are rejected.

Input errors use `AppError`, `VALIDATION_ERROR` and safe `fieldErrors`. Error
messages do not echo the submitted reason, which may contain private information.

## Calendar calculations

The task and leave validators share `lib/calendar-date.js`. Leave-specific
calculations are in `leave/calendar.js`:

- `inclusiveDays(startDate, endDate)` counts both endpoints, including weekends.
  One date is one day; 18–20 December is three days. Holidays/working-day rules
  are not part of the current UI policy.
- `splitDaysByYear(startDate, endDate)` returns `{ year, days }` entries. For
  30 December 2026–2 January 2027 it returns two days for each year. It handles
  leap years without losing or double-counting days.
- `dateRangesOverlap(start, end, otherStart, otherEnd)` treats endpoints as
  inclusive: two ranges sharing one day overlap. Different adjacent days do not.

Arithmetic uses UTC date-only values so server timezone/DST does not change day
counts. Invalid or reversed ranges throw `TypeError`; application validation
produces safe client field errors before calculations. Calculations on corrupted
database data should fail closed in the future service.

## Permissions

These are internal rules, not authentication entry points. Services obtain
`actor` from `sessionService.verifySession` and recheck current
database facts inside its transaction. Never trust a browser demo identity or
request-supplied roles, owner or status.

| Action | Employee | Manager / HR / Admin |
| --- | --- | --- |
| Apply for own leave | Allowed | Allowed |
| Read requests | Own only | Workspace |
| Approve/reject another user's pending request | Denied | Allowed |
| Approve/reject own request | Denied | Denied |

`assertCanApplyForLeave(actor)` checks the supported role and active account;
submission also requires active employee onboarding. The reviewer
role gate is `assertCanReviewLeaves(actor)`.

`assertCanReadLeave(actor, request)` and `assertCanReviewLeave(actor, request)`
use `request.employeeUserId`, the UUID resolved through `employees.user_id`.
This differs from the numeric `leave_requests.employee_id`. Names, incoming
employee IDs and editable Auth metadata never establish ownership. Self-review
is denied by UUID even if the account's role changes.

Review requires a known owner and `pending` database status. Already approved,
rejected, cancelled or malformed states produce `CONFLICT`; repeated review
cannot be treated as another approval. The future service must lock the stored
request before applying these checks and changing balances.

`getLeaveReadScope(actor)` returns `{ employeeUserId: userUuid }` for employees
and `{ employeeUserId: null }` for reviewers. Apply it in SQL before returning or
paginating results. Missing identities use `UNAUTHENTICATED`; disabled accounts
and forbidden actions use `FORBIDDEN`; missing request objects use `NOT_FOUND`.

## Database and UI handoff

Schema definitions were inspected read-only on 2026-12-12:

- `leave_requests` stores an employee/type pair, dates, reason, lowercase status
  and reviewer UUID/time. End must be on/after start. Its employee FK points to
  `employees.id`; reviewer identity references `app_users.id`.
- `leave_balances` is unique by employee, type and year. `total_days` and
  `used_days` are nonnegative numerics and usage cannot exceed entitlement.
- `leave_types` stores unique labels and nonnegative `default_days`.
- The inspected leave-request trigger updates timestamps. There is no inspected
  trigger that automatically performs approvals or balance updates.

Reference configuration inspected on 2026-12-12 has Annual Leave 14 days, Sick
Leave 10 days, Casual Leave 7 days and Unpaid Leave 0 default days. The demo's
settings show Annual 18 and Casual 12; the backend uses database configuration.
The API/frontend teammate must display database-backed balances when replacing
the demo cards. Per-employee yearly rows can override these defaults.

Submission follows the screen's overlap and per-year quota rules. Approval must
recheck them under the same employee lock and update any balance snapshot exactly
once. The current screen counts only approved date ranges as usage.

Run `npm --prefix backend test` from the repository root. New tests cover input
allowlists/privacy, role/ownership checks, self-review prevention, date validity,
Dhaka midnight, leap years, year splits and inclusive overlap. Tests use fixed
clocks and simulated identities/requests. Submission tests combine the real
service/repository with simulated PostgreSQL/Auth dependencies and cover quota
overrides, fractional allowance, year boundaries, privacy, rollback and concurrent
overlapping applications. No live application records are read or changed by the
automated tests.

The six repository SQL statements passed `EXPLAIN` without `ANALYZE` against the
configured schema on 2026-12-12. This validates query planning without executing
reads/inserts; it is not a live submission test. Live testing still needs a
dedicated authenticated user with active employee onboarding. No schema changes
were made.

References: [transaction modes](https://www.postgresql.org/docs/current/sql-begin.html),
[read-committed behavior](https://www.postgresql.org/docs/current/transaction-iso.html#XACT-READ-COMMITTED),
[exact numeric types](https://www.postgresql.org/docs/current/datatype-numeric.html#DATATYPE-NUMERIC-DECIMAL).
