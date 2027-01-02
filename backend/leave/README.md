# Leave backend: applications, review and balances

The backend implements validation, internal permissions, calendar calculations
and transactional submission/approval/rejection, scoped request reads and yearly
balance summaries. `GET /api/leaves` and `GET /api/leaves/balances` and the Leave
screen now read database records. `POST /api/leaves` and the Apply for leave form
submit real applications. `PATCH /api/leaves/:leaveId/review` and confirmation
dialogs connect approval/rejection to the existing transaction. No local write
simulation remains on this screen. Live checks need prepared accounts.

## Connected HTTP reads and screen

`createLeaveApiService` composes the existing service/repository using the same
cached pool owned by authentication. The repository is created lazily after
session/role/input checks; importing the router or anonymous requests do not load
credentials. Shutdown remains owned by the authentication pool lifecycle.

`GET /api/leaves` reads `officeflow_access`, accepts the existing list filters
described below, and returns HTTP 200 `{ leaves, pagination }`. Employees receive
only their own requests, and Manager/HR/Admin roles can view workspace requests.
The current database profile/role is rechecked inside the transaction. Incoming
role/scope claims cannot widen access; employee filters can only narrow it.

`GET /api/leaves/balances?year=2027` returns the signed-in user's summary,
regardless of review privileges or incoming owner fields. Omit year to use the
current Dhaka year. Fractions remain numbers, zero quotas remain zero, and only
Unpaid Leave has null total/remaining amounts. Missing employee links return 403;
history can still load independently. Public responses exclude internal employee
and type IDs, diagnostics and other private columns. Day counts are recomputed
from dates and review timestamps are ISO strings. Responses are not cached.

`LeaveManagement.jsx` now uses `leaveApi.js` and `useLeaveData.js`. Personal
balances load independently of request history and never derive usage from a
filtered page. Status/type filters run on the server, reset pagination and clear
obsolete rows. Type options come from configured personal balance types and
viewed requests. Next/previous uses descending request-ID cursors. Counts describe
the current page. Changing the balance year reloads only that summary. Refresh
loads page one with existing filters and reloads personal balances.

Reads have a 15-second timeout. A 401 uses the shared Auth renewal service then
retries that GET once; other errors are shown with retry/sign-in actions. Old
filter/year/account results are aborted/ignored, and an account/role change
resets the workspace. No leave records, defaults or credentials are read from
or persisted to browser storage. Other screens and dashboard/navbar summaries
still use their separate presentation records.

Application submission and confirmed review are connected as described below.
No schema, environment, account or role changes are made by these integrations.

Manual local check: sign in, visit the Leave page and compare it with
`http://localhost:5173/api/leaves` and
`http://localhost:5173/api/leaves/balances?year=2027` in the same browser. An empty
history is valid. A missing employee link gives a personal-balance setup error,
not fabricated zero allowances. Manager/HR need prepared accounts for live
workspace checks. Raw API URLs do not renew an expired session; reopen the app
and sign in if required. Automated checks use fake sessions/stores and no live
database or environment files.

```sh
node --test backend/test/api-leave-reading.test.cjs
```

## Connected leave applications

`POST /api/leaves` accepts JSON `{ type, startDate, endDate, reason }` and returns
HTTP 201 `{ leave }` after the existing submission transaction commits. All four
supported roles may apply for themselves when they have active employee records.
The verified cookie/current database profile owns the application; incoming
employee, role, status, reviewer, day-count or allowance fields cannot change it.
Types are resolved from database configuration. Dates use the Dhaka calendar;
overlaps and each year's quota are rechecked under the employee lock.

The route requires the existing JSON/Origin guard and has a separate in-memory
limit of 30 attempts per IP per 15 minutes (429 plus Retry-After). Missing sessions
return 401, inactive/missing employee onboarding or denied access 403, invalid
fields/type/quota 400 with field errors, overlaps 409, and dependency failures
safe 503. No submission reserves quota or changes balance rows; the saved request
is pending and approved usage remains unchanged until approval.

`LeaveApplicationModal.jsx` uses the configured types from the loaded personal
balance summary, without hardcoded defaults. Opening is disabled while that
summary is loading/unavailable or contains no types. This is navigation help;
the backend rechecks the current employee/type/allowance when saving. Type options
are captured when opening so a background refresh cannot rewrite the form.
Preview day counts include both endpoints/weekends and are never submitted.

The client checks/renews the current session and compares its identity with the
open form, then POSTs only the four input fields. No POST is retried automatically,
including after 401. Saving blocks duplicates and normal closing. The public
response must match the owner, submitted fields and pending/unreviewed status
before success is reported. Success closes the form, clears request filters and
loads the first page plus the selected year's balances. No local deduction or
browser storage update occurs.

Validation/overlap/permission failures preserve the form. Timeout/network/5xx or
malformed success responses after sending may have committed: saving stays
disabled, and Check request list (or closing) refreshes before another attempt.
An authentication failure before sending has no application outcome uncertainty.
Account/role changes discard the form and late callbacks. Aborting a timed-out
HTTP request does not guarantee that a server transaction stopped.

Live manual check needs an active linked employee and configured type/allowance:
open `/leaves`, submit a short future-dated request, verify Pending and reload.
Its approved usage should stay unchanged. Overlapping dates should return a
conflict and out-of-quota dates a field error. A different Manager/HR/Admin account
can review it using the connected flow below. Automated checks use fake sessions/stores.

```sh
node --test backend/test/api-leave-submission.test.cjs
```

## Connected approval and rejection

`PATCH /api/leaves/:leaveId/review` accepts JSON `{ status: 'approved' }` or
`{ status: 'rejected' }` and returns HTTP 200 `{ leave }` after the existing review
transaction commits. Manager, HR and Admin accounts can review other employees'
pending requests. Employee accounts cannot review, and all reviewers are blocked
from deciding their own request. Current database profile/role, ownership and
pending status are checked under the existing locks. A reviewer does not need
an employee record of their own.

The endpoint reuses the JSON/Origin guard and has a separate in-memory limit of
60 attempts per IP per 15 minutes (429 plus Retry-After). Invalid IDs/decisions
return 400, missing sessions 401, denied access/self-review 403, absent requests
404, and already reviewed/overlapping requests 409. Approval allowance failures
return 400 with a field explanation. Unexpected dependency failures return safe
503, with decision and yearly balance changes rolled back together. Incoming
owner/reviewer/date/reason/day-count/allowance fields do not affect the decision.

Approve/Reject buttons appear only for eligible workspace rows. Own pending
requests show Another reviewer required; resolved/cancelled requests are read
only. `LeaveReviewModal.jsx` displays the selected employee, dates, type and reason
and requires explicit confirmation. Opening/cancelling sends no PATCH. Before
sending, the client checks/renews the session and compares the current reviewer
with the dialog owner. Only `{ status }` is sent. The response must match the
request, decision, owner and reviewer and contain a valid review timestamp before
success is reported. Saving blocks duplicate decisions and normal closing.

PATCH is never replayed automatically, including after 401. Confirmed success
fetches page one with the latest filters and reloads the signed-in user's own
balance summary. A reviewed request can leave a Pending-only view. No local
balance arithmetic or browser-storage mutation occurs. A 404/409 requires checking
the request list before another attempt. Timeout/network/5xx/malformed results
after sending may have committed: confirmation stays disabled, and Check request
list or closing refreshes. Old-account/role callbacks are ignored.

Approval rechecks overlaps and quota and synchronizes each touched year's paid
balance atomically. Rejection changes no balances; Unpaid Leave has no paid quota
or balance writes. The cards always remain personal: a reviewer sees their own
allowances, while the applicant sees updated approved usage after signing in or
refreshing their page. Other open browsers are not updated by a real-time feed.

Live manual check: Employee submits a short future-dated application; another
Manager/HR/Admin confirms approval. Sign back in as the Employee, refresh and
verify Approved and updated allowance for the relevant year. Submit a separate
non-overlapping request and reject it; approved usage must stay unchanged. Verify
the reviewer cannot review their own request. These live checks remain pending
until the database teammate prepares the accounts/onboarding/configuration.
Automated HTTP/UI checks use fake sessions/stores, and existing repository tests
exercise exact quota arithmetic, concurrency and rollback behavior.

```sh
node --test backend/test/api-leave-review.test.cjs
```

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
Only the owner receives the submission result; read services apply the permission
scope below. Leave reasons may be private: do not log complete
request bodies/results or raw database diagnostics.

The transaction uses explicit READ COMMITTED isolation and one checked-out client.
It locks the user's profile/role, then the employee row with `FOR UPDATE`, followed
by the selected type and any existing allowance rows with shared locks. After an
employee lock wait, subsequent queries see newly committed requests. Review uses
the same employee lock. Future cancellations or other writes must also acquire it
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
remaining allowance. Approval rechecks the latest overlap/usage and updates
the request/balance atomically as described below.

Invalid forms/types or exhausted quota produce `VALIDATION_ERROR` (400), overlap
produces `CONFLICT` (409), and inactive/missing onboarding produces `FORBIDDEN`
(403). Auth errors retain their safe codes. Unexpected provider/database failures
produce a safe `SERVICE_UNAVAILABLE` (503). Failed writes or inconsistent inserted
records roll back; failed rollback removes the connection from the pool. Success
is returned only after COMMIT. An interrupted COMMIT response can leave the result
uncertain, so avoid automatic creation retries and refresh the request list when
that API becomes available.

## API teammate: approve or reject leave

Use the same service instance and the raw verified-session token transport:

```js
const result = await leaveService.reviewLeave(
  accessTokenFromCookie,
  request.params.leaveId,
  request.body, // { status: 'Approved' } or { status: 'Rejected' }
);
// Return HTTP 200 with result after the promise succeeds.
```

The service verifies the token, rechecks the reviewer's current profile/role, and
allows only managers, HR and admins. Reviewers do not need an employee record of
their own. They cannot approve or reject their own request, including after a
role change. Body-supplied identities, dates, reason, type, totals and audit fields
cannot change the stored application.

The result is `{ leave }` with the public shape above. Status becomes lowercase
`approved` or `rejected`; `reviewedBy` is the verified reviewer's UUID and
`reviewedAt` is an ISO timestamp generated by PostgreSQL. Counts are recomputed
from the stored dates, including each year's share. A pending application can be
reviewed after its dates have passed; the new-application past-date check does not
apply to review. Historical requests require an existing linked owner, but review
does not require that owner's employment to still be active.

The transaction discovers the employee ID, locks that employee, then locks and
rechecks the stored request. This follows submission's lock order. If the request
was removed, return `NOT_FOUND` (404). If ownership changed before the locks were
acquired, return `CONFLICT` (409) so the caller can refresh. The current stored
status must be `pending`; repeated review returns `CONFLICT` without another usage
update. Reviewer permissions/self-review failures use `FORBIDDEN` (403).

Approval rechecks overlap against other pending/approved requests, excluding the
request being reviewed. It checks the current approved usage and allowance in
each affected year before changing status. It then saves the decision and, for
paid leave, creates or updates each yearly balance in the same transaction.
Existing `total_days` overrides remain intact; missing rows use the locked type's
default allowance. The `used_days` snapshot is rebuilt from approved date ranges,
including the newly approved request once. It never blindly increments stale
cached usage. Only explicit `Unpaid Leave` skips quota and balance writes.

Rejection records the decision/reviewer/time without overlap or allowance checks
and leaves all balances unchanged. This lets a reviewer reject an application
even if its dates conflict or its allowance has since run out. Neither decision
changes the request's dates, type, owner or reason.

Database failures, inconsistent results or failed writes roll back the decision
and all balance updates together. Concurrent reviewers of one request can produce
only one successful decision. Non-overlapping pending approvals for the same
employee serialize and recheck usage, preventing both from consuming the same
remaining allowance. These guarantees require all leave writers to follow the
employee-lock protocol. As with submission, a lost COMMIT response is uncertain;
do not automatically retry, and refresh the request with `getLeave` once the API
is wired.

## API teammate: request history and balances

Use the same `leaveService` instance. These methods return only after their
transaction succeeds; the API can return HTTP 200 with the result:

```js
const page = await leaveService.listLeaves(accessTokenFromCookie, request.query);
const result = await leaveService.getLeave(accessTokenFromCookie, request.params.leaveId);
const summary = await leaveService.getMyLeaveBalances(accessTokenFromCookie, request.query);
```

Every method verifies the access token and rechecks the current database
profile/role. Employees read only their own requests; managers, HR and admins can
read workspace requests. Request owner identity comes from `employees.user_id`.
The SQL applies visibility before filters/pagination. A foreign request and an
absent request both produce `NOT_FOUND` (404) for employees. Request history does
not require current active employment; the signed-in application account must
still be active. Existing linked owners are required to display a request.

`listLeaves` returns `{ leaves, pagination }`. Each leave uses the public shape
shown above. Pagination is `{ limit, hasMore, nextBeforeId }`: rows are ordered by
numeric request ID descending. Default limit is 20; the maximum is 100. If
`hasMore` is true, pass `beforeId: nextBeforeId` to load the next page with the
same filters. An extra visible row determines `hasMore`; hidden requests cannot
affect pagination metadata. There is no unbounded list or total-count query.

Optional list inputs are:

- `status`: pending, approved, rejected or cancelled, accepting lowercase or
  title case. Undefined, empty string or `All` means any status.
- `type`: an exact database label, trimmed, at most 80 Unicode characters.
  Undefined, empty string or `All` means any type. An unknown label returns an
  empty list. This list filter does not change type configuration.
- `employeeUserId`: a user UUID. It narrows the verified scope; an employee
  cannot view another user's requests by setting this filter. Undefined, empty
  string or `All` means no additional employee filter.
- `limit`: an integer or canonical decimal string from 1 to 100.
- `beforeId`: a positive request ID in the same format as a route ID.

`getLeave` returns `{ leave }` for one visible request. Request DTOs exclude
employee/type row IDs and private columns. Counts are always recomputed from
stored dates. Database timestamps become ISO strings, and malformed stored
records or inconsistent repository results fail with `SERVICE_UNAVAILABLE`.

`getMyLeaveBalances` always returns the signed-in user's balances, including for
reviewers. The current screen's balance cards show personal entitlements while
its review table shows workspace requests. Incoming owner/role/scope/amount
fields are ignored. A missing employee link produces `FORBIDDEN` (403); an
existing inactive employment record may still view its history/balances when
the application account remains active.

The optional `year` accepts an integer or canonical decimal string from 1 to
9999. With no year, it uses the current `Asia/Dhaka` calendar year. The result is:

```js
{
  employeeUserId: 'verified-user-uuid',
  year: 2026,
  balances: [
    { type: 'Annual Leave', quotaExempt: false, totalDays: 14, usedDays: 3, remainingDays: 11 },
    // One entry for each configured database type, ordered by type ID.
    { type: 'Unpaid Leave', quotaExempt: true, totalDays: null, usedDays: 2, remainingDays: null },
  ],
}
```

One SQL statement loads all types and balances using the caller's employee link.
Existing employee/type/year `total_days` rows override `default_days`; missing
rows use the type default without creating a balance row. Usage comes from all
approved requests clipped to that calendar year, including weekends. Pending,
rejected and cancelled requests do not count. Cached `leave_balances.used_days`
and client-supplied day totals are not used. Display balance cards from this
summary, never from the current request page, which may be filtered/paginated.

PostgreSQL computes the amounts and remaining allowance with exact numeric
arithmetic. Valid finite day amounts become JSON numbers, including fractions
such as 1.5. Remaining days are clamped at zero for existing over-quota history;
the full approved usage remains visible. Only `Unpaid Leave` uses null totals
and remaining days to mean no quota. Other types with zero allowance return 0.
An employee with no configured types receives an empty balances array.

These read methods do not modify requests, balances or configuration and do not
acquire the write workflow's employee/request locks. The current actor's
profile/role remain protected with shared locks during the transaction. Read
values reflect the database query snapshot; a later approval may change them.
The frontend adapter must map lowercase statuses to its title-case labels and
use `employeeUserId` instead of the demo's `employeeId`. The backend does not
change the demo's in-memory state.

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
database data fail closed in the service.

## Permissions

These are internal rules, not authentication entry points. Services obtain
`actor` from `sessionService.verifySession` and recheck current
database facts inside its transaction. Never trust a browser demo identity or
request-supplied roles, owner or status.

| Action | Employee | Manager / HR / Admin |
| --- | --- | --- |
| Apply for own leave | Allowed | Allowed |
| Read requests | Own only | Workspace |
| Read balance summary | Own only | Own only |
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
cannot be treated as another approval. The review service locks the stored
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

Submission and approval follow the screen's overlap and per-year quota rules.
Approval rechecks them under the same employee lock and updates the balance
snapshots once. The current screen counts only approved date ranges as usage.

Run `npm --prefix backend test` from the repository root. New tests cover input
allowlists/privacy, role/ownership checks, self-review prevention, date validity,
Dhaka midnight, leap years, year splits and inclusive overlap. Tests use fixed
clocks and simulated identities/requests. Submission tests combine the real
service/repository with simulated PostgreSQL/Auth dependencies and cover quota
overrides, fractional allowance, year boundaries, privacy, rollback and concurrent
overlapping applications. Review tests cover current roles, self-review, stored
identity/date protection, competing approvals, stale usage, exact fractional
allowances, year splits, rejection, retries and rollback after partial writes.
Read tests cover request visibility before pagination, scoped lookups, filters,
role changes, malformed results, privacy, default/overridden balances, fractional
amounts, year boundaries and approved-only usage. No live application records are
read or changed by the automated tests.

All fifteen repository SQL statements passed `EXPLAIN` without `ANALYZE` against
the configured schema in a read-only transaction on 2026-12-13. This validates
query planning without executing application reads/writes; it is not a live
submission/review/read test. Live workflow testing still needs dedicated authenticated
users, including active employee onboarding for submission and a separate
reviewer. No schema changes were made.

References: [transaction modes](https://www.postgresql.org/docs/current/sql-begin.html),
[read-committed behavior](https://www.postgresql.org/docs/current/transaction-iso.html#XACT-READ-COMMITTED),
[exact numeric types](https://www.postgresql.org/docs/current/datatype-numeric.html#DATATYPE-NUMERIC-DECIMAL),
[row locks](https://www.postgresql.org/docs/current/explicit-locking.html#LOCKING-ROWS),
[balance upserts](https://www.postgresql.org/docs/current/sql-insert.html#SQL-ON-CONFLICT),
[ordered JSON aggregation](https://www.postgresql.org/docs/current/functions-aggregate.html).
