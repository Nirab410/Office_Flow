# Task backend services

The backend implements task input validation, internal permission checks, task
creation with an initial assignment, filtered/paginated listing, individual
lookup and status updates. Detail editing and deletion are later checkpoints. The API
teammate owns HTTP routes and cookies; the frontend still uses demo data.

## API teammate: create and assign a task

Use the database pool and session service from the authentication setup described
in the backend README. Construct dependencies in application setup, never from
request data:

```js
const { createTaskRepository } = require('./repositories/tasks');
const { createTaskService } = require('./tasks/service');

const taskService = createTaskService({
  sessions: sessionService,
  tasks: createTaskRepository({ db }),
});

// Inside the API handler:
const result = await taskService.createTask(accessTokenFromCookie, requestBody);
// Return HTTP 201 with result after the promise succeeds.
```

Input is `{ title, description, assigneeId, priority, dueDate }`. The raw access
token comes from the API's cookie handler. The service authenticates it through
`sessionService.verifySession`; a request cannot supply its own actor, role,
creator, assigning identity or initial status.

The result is `{ task }`. The task has these fields:

```js
{
  id: 41,                             // Numeric tasks.id
  title: 'Monthly report',
  description: 'Prepare the report.',
  createdBy: 'verified-creator-uuid',   // app_users.id
  priority: 'high',
  status: 'pending',
  startDate: null,
  dueDate: '2026-12-13',
  assignees: [{ id: 'assignee-user-uuid', name: 'Ayesha' }],
}
```

Dates are returned as calendar strings, avoiding conversion through the Node
server's timezone. The assignee list uses user UUIDs and database display names;
the internal numeric employee ID is not part of the response. Creation accepts
one initial assignee, while the array shape accommodates the schema's multiple
assignment support. The API/frontend teammate should map these fields and the
status/priority labels when replacing the current demo model.

Before writing, the service rechecks the creator's current database profile and
role. It resolves the assignee through `employees.user_id`, requiring an active
application account, an active employee record and a supported role. Missing
onboarding is a validation error; signup alone does not create an employee record.
Managers/admins may create work for active onboarded users of any supported role.

Both inserts use one checked-out PostgreSQL client. Shared row locks keep the
creator's profile/role and assignee's profile/role/employee data stable until the
transaction finishes. Auth HTTP calls and initial validation happen before the
transaction. Each SQL statement has a local five-second timeout. The due date
is checked again before inserting in case a lock wait crosses office midnight.

Assignment failure rolls back task insertion. Any denial or database error
releases the client; failed rollback removes the connection from the pool.
The service returns public task data only after COMMIT succeeds.

Session errors retain their safe auth codes. Insufficient creator permissions
produce `FORBIDDEN` (403); invalid/inactive/unonboarded assignees produce
`VALIDATION_ERROR` (400) with `fieldErrors.assigneeId`. Unexpected database/provider
failures produce a safe `SERVICE_UNAVAILABLE` (503), with private diagnostics
kept in the error's non-enumerable cause.

If the connection fails during COMMIT, the server may not know whether the
transaction committed. Do not automatically retry creation; request idempotency
keys are not implemented in this checkpoint.

## API teammate: list and inspect tasks

Use the same task service with the raw access token from the cookie handler:

```js
const result = await taskService.listTasks(accessTokenFromCookie, requestQuery);
// Return HTTP 200 with result.

const detail = await taskService.getTask(accessTokenFromCookie, taskIdFromRoute);
// Return HTTP 200 with detail ({ task }).
```

Both operations verify the supplied token and recheck the current profile/role
under the transaction's shared locks. The verified user determines the SQL
visibility scope. Admins, managers and HR can read workspace tasks; employees
can read tasks assigned to their own user UUID, including shared tasks. A stale
manager role cannot expose workspace tasks after a downgrade in the database.

List input is an allowlist of optional filters:

| Field | Accepted input | Default |
| --- | --- | --- |
| `search` | Literal case-insensitive text, at most 200 Unicode characters | Empty |
| `status` | A database status or its screen label | All |
| `priority` | A database priority or its screen label | All |
| `assigneeId` | A user UUID | All within the user's visibility |
| `limit` | Integer or canonical decimal string from 1 to 100 | 20 |
| `beforeId` | A positive task ID or canonical decimal route string | First page |

Empty strings and `All` remove status, priority and assignee filters. Omit
`beforeId` for the first page; null is not a valid cursor. Identity, role, scope,
creator and other query fields are ignored. Map the demo screen's `assignee`
filter to `assigneeId` when connecting it.

Search matches task title/description or assignee names. `%`, `_`, quotes and
backslashes are literal text, not SQL wildcards. Every filter is a bound parameter.
An assignee filter is ANDed with employee ownership: filtering another employee
can find shared tasks, but never grants access to that employee's private tasks.

The result has this shape:

```js
{
  tasks: [/* same public task shape as creation */],
  pagination: { limit: 20, hasMore: true, nextBeforeId: 42 },
}
```

Tasks are ordered by descending numeric task ID. When `hasMore` is true, pass
`nextBeforeId` as the next request's `beforeId`, keeping the same filters. When
there is no further page, `nextBeforeId` is null. Reset the cursor when filters
change or when refreshing to see newly created tasks.

Visibility and filters are applied in SQL before ordering/limiting. The query
loads one extra visible task to determine `hasMore`; no global task count is
returned. Tasks appear once even with multiple assignees, and all assignee names
are loaded in the same task query. Dates and the public response allowlist match
creation. Private account/employee fields and tokens are excluded.

`getTask` uses the same SQL visibility restriction. Missing tasks and tasks
outside an employee's scope both produce `NOT_FOUND` (404). Invalid IDs/filters
produce `VALIDATION_ERROR` (400); account/auth failures retain their safe codes;
dependency errors produce `SERVICE_UNAVAILABLE` (503). The service additionally
checks assignment access before returning task data, including the extra page row.

## API teammate: update task status

```js
const result = await taskService.updateTaskStatus(
  accessTokenFromCookie,
  taskIdFromRoute,
  requestBody,
);
// Return HTTP 200 with result ({ task }) after the promise succeeds.
```

Input is `{ status }`, accepting the screen labels or database values in the
mapping below. Other fields, including actor, role, title, priority, assignments
and claimed previous status, are ignored. Only status and its database update
timestamp can be written by this operation.

Managers/admins can change any workspace task's status, including cancelling work
and reopening cancelled tasks. Employees can move their assigned tasks between
`pending`, `in_progress` and `completed`; they cannot cancel work or change a
cancelled task. HR remains read-only. These checks also apply when the requested
status already equals the stored status.

The service verifies the supplied token, validates the task ID/status, then checks
the current database profile/role in the transaction. It locks the visible parent
task with `FOR UPDATE`, followed by the existing assignments and their employee
records with shared locks in assignment-ID order. Assignment ownership and the
current task status are checked after these locks are acquired. All future task
edit/delete/reassignment operations must use the same parent-first lock order.

The UPDATE is guarded by the status read from the locked task, including null
handling for legacy records. A repeated allowed status performs no UPDATE. The
task is reloaded and checked for the expected status before COMMIT; the result
uses the same public task shape as creation and lookup.

Concurrent status requests are serialized at the task row. Each request checks
the state obtained after waiting; for example, an employee cannot reopen a task
cancelled by a manager while they were waiting. Later authorized requests may
change the status again. This is not a client-supplied version check.

Missing/out-of-scope tasks produce `NOT_FOUND` (404). Status actions forbidden on
an assigned task, HR access and disabled/unsupported accounts produce `FORBIDDEN`
(403). Invalid IDs/statuses produce `VALIDATION_ERROR` (400). Dependency failures,
zero-row updates and inconsistent reloads produce safe `SERVICE_UNAVAILABLE`
(503) errors and roll back the transaction. Connection errors during COMMIT can
still leave the outcome uncertain, as described for task creation above.

## Input rules

`validateTaskInput(input, { now, existingDueDate })` validates the full create/edit
form and returns only `{ title, description, assigneeId, priority, dueDate }`.

- Title: required, trimmed, at most 200 Unicode characters, matching `tasks.title`.
- Description: required, trimmed, at most 5,000 Unicode characters. Line breaks
  and tabs are allowed; invalid Unicode and other control characters are rejected.
- Assignee: a user UUID, normalized to lowercase. This is an `app_users.id`, not
  a demo ID or the numeric `employees.id`. The creation service checks account
  existence, active status and employee onboarding in the database transaction.
- Priority: `low`, `medium`, `high` or `urgent`; the corresponding screen labels
  (`Low`, `Medium`, `High`, `Urgent`) are also accepted. Missing priority defaults
  to `medium`.
- Due date: a real date in exact `YYYY-MM-DD` format, today or later according to
  the office calendar in `Asia/Dhaka`. An edit may keep its stored overdue date;
  it cannot introduce another past date. Supply `existingDueDate` only from the
  stored task. A request-body field with that name has no effect.

IDs, creator/assigner identity, display names, start date, status and audit fields
are excluded from this form's output. Creation assigns `pending` status and the
authenticated creator on the server.

`validateTaskStatusInput({ status })` returns only the normalized database status:

| Screen label | Database value |
| --- | --- |
| To Do | `pending` |
| In Progress | `in_progress` |
| Completed | `completed` |
| Cancelled | `cancelled` |

Database values are also accepted directly. Cancelled status and Urgent priority
are supported by the existing database but are not currently offered by the task
screen. The API/frontend teammate can use the same mapping when displaying data.

`validateTaskId(value)` accepts a positive PostgreSQL integer ID, either as a
number or its canonical decimal route string. Values outside `1..2147483647`,
demo IDs, UUIDs, leading zeroes and alternate numeric formats are rejected.

Invalid inputs produce `AppError` with `VALIDATION_ERROR` and safe `fieldErrors`.

## Permission rules

These are internal policy helpers, not authentication entry points. The task
service obtains `actor` from `sessionService.verifySession` and checks database
facts inside the transaction. Never pass a request body, browser demo user, JWT
metadata or caller-supplied assignment list as trusted policy input.

| Action | Admin / Manager | HR | Employee |
| --- | --- | --- | --- |
| Read tasks | Workspace | Workspace | Assigned tasks |
| Create, edit, assign, delete | Allowed | Denied | Denied |
| Change task status | Allowed | Denied | Assigned tasks |
| Cancel or reopen cancelled work | Allowed | Denied | Denied |

This follows the current screen's workspace-wide manager/admin access. It does
not introduce a department restriction. Employee status changes may move between
`pending`, `in_progress` and `completed`, matching the screen's existing dropdown.

`assertCanRequestTaskStatusChange(actor)` gates roles before accessing a task.
`assertCanManageTasks(actor)`, `assertCanReadTask(actor, task)` and
`assertCanUpdateTaskStatus(actor, task, status)` throw on denied access.
`task.assigneeIds` is an array of user UUIDs derived from database assignments;
it can contain multiple assignees. Creator/display fields never grant ownership.

`getTaskReadScope(actor)` returns `{ assigneeUserId: userUuid }` for employees
and `{ assigneeUserId: null }` for other supported roles. The repository must
apply this scope before pagination and returning task lists. Inactive accounts
and unsupported roles are always denied.

## Database handoff

Table definitions and constraints were inspected read-only on 2026-12-12:

- `tasks.id` and `employees.id` are PostgreSQL integers; `app_users.id` is a UUID.
- `tasks.title` is `varchar(200)`; priority and status have database check constraints.
- `task_assignments` links `tasks.id` to `employees.id` and records the assigning
  user's UUID. Its unique key is `(task_id, employee_id)`, permitting multiple
  employees per task.
- Resolve the submitted assignee UUID through `employees.user_id`. Signup alone
  does not create employee onboarding records. Users of any supported role can
  be assigned work if they have the required active records.
- Creation checks active records, uses parameterized SQL and preserves task /
  assignment consistency in a transaction. Future editing must also respect the
  existing start/due-date database constraint.

## Verification

Run `npm --prefix backend test` from the repository root. Automated task tests
combine the real repository/service code with simulated Auth and PostgreSQL
dependencies. They cover permissions, stale role/activation changes, onboarding,
parameter binding, transaction rollback, broken connection cleanup, uncertain
commit responses, scoped reads, literal search, cursor pagination, status changes
and a simulated concurrent manager-cancellation/employee-update race. They do not
access live accounts, tasks or assignments.

The nine repository SQL statements were also validated against the configured
database using `EXPLAIN` without `ANALYZE` on 2026-12-12. This checks SQL planning
against the real schema; it does not execute the inserts or establish a live
creation/read/status test. List and lookup queries were checked with four combinations
of scope/filter parameters, including workspace reads and restricted employee
reads. The three status statements were checked with five scope/status combinations,
including a null previous status. Live tests still need dedicated manager and
onboarded assignee accounts.
No schema, constraint or Supabase Auth changes were made by this work.

References: [node-postgres transactions](https://node-postgres.com/features/transactions),
[PostgreSQL row locks](https://www.postgresql.org/docs/current/explicit-locking.html#LOCKING-ROWS),
[transaction isolation](https://www.postgresql.org/docs/current/transaction-iso.html),
[ordered pagination](https://www.postgresql.org/docs/current/queries-limit.html).
