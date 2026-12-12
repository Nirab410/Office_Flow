# Leave backend: validation, permissions and calendar rules

This checkpoint implements input validation, internal permissions and date
calculations. Submission/review transactions, balance queries, persistence and
API routes are later checkpoints. The frontend still uses demo data.

## Application and review input

`validateLeaveApplicationInput(input, { now })` returns only
`{ type, startDate, endDate, reason }`:

- `type` is a required, trimmed label of at most 80 Unicode characters, matching
  `leave_types.leave_name`. This validates format; the future service must resolve
  an existing database type and allowance. Type IDs and quotas are not hardcoded.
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

These are internal rules, not authentication entry points. The future service
must obtain `actor` from `sessionService.verifySession` and recheck current
database facts inside its transaction. Never trust a browser demo identity or
request-supplied roles, owner or status.

| Action | Employee | Manager / HR / Admin |
| --- | --- | --- |
| Apply for own leave | Allowed | Allowed |
| Read requests | Own only | Workspace |
| Approve/reject another user's pending request | Denied | Allowed |
| Approve/reject own request | Denied | Denied |

`assertCanApplyForLeave(actor)` checks the supported role and active account;
the future service must also require active employee onboarding. The reviewer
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

The existing screen blocks overlaps with pending/approved requests, counts paid
usage from approved date ranges and checks quota separately in each affected
year. Unpaid Leave has no quota in the demo. The next service checkpoint must
implement those rules with database-backed type/allowance lookup, then recheck
overlap/quota during approval under transaction locks. Pending submission is not
an approval, and accepting a client-supplied day count cannot establish usage.

Run `npm --prefix backend test` from the repository root. New tests cover input
allowlists/privacy, role/ownership checks, self-review prevention, date validity,
Dhaka midnight, leap years, year splits and inclusive overlap. Tests use fixed
clocks and simulated identities/requests. No application records or schema are
changed by this checkpoint.
