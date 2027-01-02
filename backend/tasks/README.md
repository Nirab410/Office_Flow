# Task backend services

The backend implements task input validation, internal permission checks, task
creation with an initial assignment, filtered/paginated listing, individual
lookup, status updates, editing with reassignment and deletion with related rows.
`GET /api/tasks` is connected to these services using the authentication cookie.
The task screen reads this endpoint with filters and cursor pagination.
`POST /api/tasks` and `GET /api/tasks/assignees` now support creation/assignment.
The Create task form is connected for Manager/Admin accounts. Status changes are
connected through `PATCH /api/tasks/:taskId/status` and the row's Save control.
Lookup and editing/reassignment are connected through `GET /api/tasks/:taskId`
and `PATCH /api/tasks/:taskId`. Confirmed deletion is connected through
`DELETE /api/tasks/:taskId` and the row's Delete action.

## Connected permanent task deletion

`DELETE /api/tasks/:taskId` accepts empty JSON `{}` and reads only the route ID
and authenticated cookie. It calls the existing `deleteTask` service and returns
HTTP 200 `{ message: 'Task deleted.', taskId }` after COMMIT. Body/header claims
about identity, roles or another task ID cannot change the target or permission.
Only Manager/Admin accounts may delete. Their current profile/role is rechecked
inside the transaction before task/assignment locks and deletion. Existing
database foreign keys cascade to that task's assignments and comments.

The existing JSON/Origin guard applies, plus a separate in-memory limit of 30
attempts per IP per 15 minutes (429 with Retry-After). Invalid IDs return 400,
missing/expired sessions 401, denied/currently inactive access 403, and missing
or already removed tasks 404. Database failures roll back the transaction and
produce safe 503 errors. A COMMIT/response failure can have an uncertain outcome.

Manager/Admin rows show Delete. `DeleteTaskModal.jsx` displays the selected title
and explains that task/assignment/comment removal is permanent. Opening or
cancelling sends no DELETE; the user must click Delete permanently. The client
checks/renews the session and compares its user ID with the confirmation owner,
then sends one request. Normal closing and duplicate deletion are blocked while
pending. DELETE is never automatically replayed, including after 401.

Confirmed success closes the dialog and fetches page one with the latest filters.
No browser task records are changed. Timeout/network/5xx/malformed results block
resubmission and offer Check task list; closing an uncertain dialog also refreshes
the list. A 404 refreshes without claiming a new successful deletion. Account/role
changes discard the old confirmation and late UI callbacks. Aborting a timed-out
HTTP request does not guarantee that its server transaction stopped.

Automated checks use fake sessions/stores; the existing repository tests cover
the bound deletion SQL and transaction handling. A live check still needs a
Manager/Admin test account and a disposable task: confirm Cancel keeps it, then
Delete permanently and reload to verify removal. Employee/HR must see no Delete
control and their direct API attempts must receive 403. This integration does
not create accounts, change roles, migrate the schema or read environment files.

```sh
node --test backend/test/api-task-deletion.test.cjs
```

## Connected task lookup and editing

`GET /api/tasks/:taskId` returns HTTP 200 `{ task }` using the same verified-cookie
and database role/assignment scope as listing. Employees can read assigned tasks;
Manager/Admin/HR can read workspace tasks. Missing and out-of-scope tasks return
the same 404. The literal `/tasks/assignees` route is registered before this
parameter route. Responses expose only the shared public-task allowlist.

`PATCH /api/tasks/:taskId` accepts the complete JSON form `{ title, description,
assigneeId, priority, dueDate }` and optional `replaceAssigneeId`. It calls the
existing transactional editing service and returns HTTP 200 `{ task }` after
COMMIT. Only Manager/Admin accounts can edit; Employee and HR requests are denied
even if the body claims a management role. The server rechecks the current actor,
task and target assignee under locks. Status, creator, start date and audit data
are preserved. Missing tasks return 404; invalid fields or ineligible assignees
return 400; stale/ambiguous replacement choices return 409; authentication/access
errors return 401/403; dependency failures return safe 503.

Editing uses the existing JSON/Origin guard and a separate in-memory limiter of
30 attempts per IP per 15 minutes (429 with Retry-After). Details and assignment
changes roll back together. COMMIT failures can have an uncertain outcome, so a
failed PATCH is never automatically replayed.

Managers/admins open Edit from a task row. `EditTaskModal.jsx` loads the latest
task with an abortable GET before mounting `TaskFormModal.jsx`, whose fields and
validation are shared with creation. The directory still loads only while the
form is open. Existing assignees remain selectable even if outside the current
directory page/search; their eligibility is checked by the server on save.

For a shared task, retaining a current assignee with no replacement pointer keeps
all assignments. Selecting someone new requires choosing the specific existing
assignee to replace; other co-assignees remain. A single-assignee task uses the
service's normal replacement behavior. An existing overdue date can be kept;
a new date must be today or later in Dhaka. The locked server task supplies the
authoritative date/start-date checks.

The session is checked/renewed and compared with the form's user ID before PATCH.
Saving blocks duplicate submissions and normal closing. Confirmed success closes
the modal and fetches page one using the latest filters. A 409 requires Reload
task to fetch/review assignments before another save. An uncertain network,
timeout, server or malformed response disables saving and offers Check task list.
Closed lookup responses and old-account callbacks are ignored. There is no
client version check: a later permitted edit can overwrite earlier detail edits.

Automated HTTP and React checks use fake sessions/stores. Live editing still
needs a Manager/Admin account and an active onboarded assignee. Manual check:
edit a title and priority, Save changes, then reload to confirm persistence.
Reassign to a prepared employee and verify visibility with both accounts.
For shared work, verify the untouched co-assignee remains. No schema, environment
or automatic role changes are required by this integration.

```sh
node --test backend/test/api-task-editing.test.cjs
```

## Connected status changes

`PATCH /api/tasks/:taskId/status` accepts JSON `{ status }`, uses the authenticated
cookie and existing `updateTaskStatus` transaction, and returns HTTP 200 `{ task }`
after COMMIT. Only status is changed; claimed roles, assignments and other task
fields cannot change authorization or task details. Missing/hidden tasks return
404, invalid IDs/status return 400, expired credentials return 401, denied
actions return 403, and dependency failures return safe 503.

Employees can move assigned tasks between To Do, In Progress and Completed,
including reopening completed work. They cannot cancel work or modify cancelled
tasks. Managers/admins can also cancel/reopen workspace tasks. HR is read only.
The current database role, assignments and stored status are rechecked under
transaction locks. Repeating an allowed current status performs no UPDATE.

The route uses the same JSON/Origin guard as creation, with a separate in-memory
limit of 60 attempts per IP per 15 minutes (429 plus Retry-After). The frontend
checks/renews the session before PATCH and checks that the identity still matches
the row. It sends only `{ status }`, blocks duplicate saves, and never retries a
PATCH automatically. A confirmed save reloads page one with the latest filters;
a task may leave that filtered list. Late reads cannot overwrite this refresh.

Timeout/network/5xx/malformed results after sending have an uncertain outcome.
Check task list fetches the database state before another attempt. If the row
disappeared during saving, an uncertain result is still shown above the table.
Account/role changes discard the old owner's UI callbacks. No browser task
records are written. Existing transaction locks serialize concurrent changes;
there is no client-supplied version check, so a later allowed change may win.

Manual check requires a real assigned task: sign in as its employee, choose In
Progress and Save, reload, then choose Completed and Save. Verify the saved status
after reload. HR should see badges; a Manager/Admin test account can additionally
test cancellation and reopening. These live account checks remain pending until
the database teammate supplies the accounts/task. Automated checks use fake
sessions/stores, including permissions, rollback and HTTP errors.

```sh
node --test backend/test/api-task-status.test.cjs
```

## Connected creation and eligible team members

Only verified Manager/Admin users can call these endpoints. Both recheck the
current application profile and role inside a transaction. Employee and HR
accounts receive 403, including when request fields claim a management role.

`POST /api/tasks` accepts UTF-8 JSON `{ title, description, assigneeId, priority,
dueDate }`. It uses the existing transactional creation service and returns
HTTP 201 `{ task }` after COMMIT. The initial status is `pending`, creator and
assigning user come from the verified manager, and the internal employee ID is
resolved from the selected user UUID. Caller-supplied identity/status/audit
fields do not control these values. Session cookies are not changed.

JSON and the existing explicit Origin allowlist are required for this write.
The local in-memory limiter allows 30 attempts per IP per 15 minutes and returns
429 with Retry-After when exceeded. Missing/expired credentials return 401,
insufficient/currently inactive access returns 403, form or assignee eligibility
errors return 400 with field errors, and dependency failures return safe 503.
Task/assignment failures roll back together. A failure during COMMIT can leave
the outcome unknown; clients must not automatically retry the POST and should
check the task list before resubmitting. Idempotency keys are not implemented.

`GET /api/tasks/assignees` returns active accounts that have an active linked
employee record and a supported role. It exposes only `{ id, name }`, excluding
email, phone, internal employee IDs, employee codes and other private fields.
Optional filters are literal name `search` (at most 200 Unicode characters),
`limit` (default 50, maximum 100) and `afterId` (the returned UUID cursor).
Results are ordered by user UUID ascending. The shape is `{ assignees,
pagination: { limit, hasMore, nextAfterId } }`. Retain search/limit when following
the cursor; an empty eligible list is valid. The selected assignee is locked and
rechecked on creation because eligibility may change after listing.

Signup creates an application account with the Employee role; it does not create
an employee record or make the account a manager. A successful live creation
check therefore needs a Manager/Admin test account and at least one active,
onboarded team member, set up by the database teammate. The current Employee
account can verify that the assignment directory is denied at
`http://localhost:5173/api/tasks/assignees` while ordinary task listing still works.
No schema migration, credential change or automatic role change is part of this
checkpoint. HR remains read only. Employees can update eligible assigned-task
statuses; Manager/Admin screens can open the connected creation form.

```sh
node --test backend/test/api-task-creation.test.cjs
```

## Connected task screen

`/tasks` uses `src/services/taskApi.js` and `useTaskList.js`. It does not read,
write or merge `officeflow:tasks` in localStorage. API errors never fall back to
seed tasks. The UI maps all four database statuses/priorities to readable labels,
shows every assignee on shared tasks, handles unassigned work and preserves
calendar dates without timezone conversion.

Search is debounced by 300 ms; filters run on the server and reset to the first
page. Next/previous navigation uses a history of returned `beforeId` cursors and
fetches each page afresh. Counts describe the displayed page, not a global total.
Refresh/retry returns to the first page with the same filters. The assignee
dropdown contains people observed in authorized pages, not a full employee
directory; free-text search can still find any visible task/assignee by name.

Changing filters clears old rows immediately and aborts obsolete reads. Late
responses are ignored. An account or role change remounts the list and clears
rows, cursors and known assignees. No task data is persisted in browser storage.
Each task GET has a 15-second timeout. A 401 reuses the existing serialized Auth
session restoration/renewal, then retries that GET once. A failed renewal offers
sign-in; 400/403/429/503 and network errors are surfaced without automatic retry.
Cancelling a list request does not cancel a shared refresh already in progress.

Managers/admins can create, edit and confirm deletion using the connected forms.
Authorized status controls save through the API. Dashboard and navbar
task summaries still use separate presentation records until their integration.

### Create task form and save outcomes

`CreateTaskModal.jsx` opens only for Manager/Admin accounts. `useTaskAssignees.js`
loads eligible names from `/api/tasks/assignees` on opening, with debounced name
search and a Load more button using UUID cursors. It never uses the browser's
demo roster. Stale picker reads are aborted/ignored; closing or changing the
account/role discards the form. Empty directories show team member setup guidance.

The form validates title/description lengths, a selected loaded assignee,
priority and due date. `officeDate.js` uses the same Dhaka calendar as the backend;
the backend remains authoritative and rechecks eligibility/dates on submission.
Before POST, `taskApi.createTask` checks/renews the session, verifies that the
manager identity still matches the open form, then sends only the five task fields.
Neither creator identity, status nor internal employee IDs are sent.

Saving blocks duplicate submission and normal modal closing. No POST is retried
automatically, including on 401. On confirmed success, the form closes, filters
reset, the first task page is fetched again and a success toast appears. No record
is written to localStorage. Late success cannot update a different account's UI.

Known validation/permission failures show safe errors and preserve the form.
Network/timeouts/5xx or malformed success responses after sending POST have an
uncertain outcome: submission stays disabled and Check task list closes the form
and reloads the server list. It does not resubmit. Preflight failures occur before
POST and are not marked as a potentially saved task. Requests time out after
15 seconds; cancellation of read requests does not cancel a shared Auth renewal.

Manager/Admin manual check: open `/tasks`, create a future-dated task for an
eligible team member, confirm its pending status in the refreshed list, then
reload the page. The assigned employee should see that task after signing in.
Live success still requires the test accounts/onboarding described above.

Manual local check: sign in, open `http://localhost:5173/tasks`, compare its rows
with `http://localhost:5173/api/tasks`, refresh and try filters. An account with
no assigned/visible tasks should see the empty-state message, not demo records.

## Connected HTTP endpoint: list tasks

`GET /api/tasks` reads the `officeflow_access` HttpOnly cookie. Employees receive
only tasks assigned to their verified user UUID; Admin, Manager and HR roles can
list workspace tasks. The role/profile is rechecked inside the read transaction.
Query parameters cannot supply an actor, role or broader visibility scope.

Optional query fields are `search`, `status`, `priority`, `assigneeId`, `limit`
(default 20, maximum 100) and `beforeId`. Screen labels such as `To Do` and `High`
are accepted as well as database values. Invalid/repeated known fields return
400 with field errors. Unknown query fields do not change visibility.

Success is HTTP 200 with `{ tasks, pagination: { limit, hasMore, nextBeforeId } }`.
Only public task/assignee fields are serialized. An account with no visible tasks
gets an empty array and normal pagination. Missing, invalid, expired or revoked
credentials return 401; inactive/unsupported accounts return 403. Dependency
failures return safe errors, without tokens, database diagnostics or SQL details.
Responses use the shared `Cache-Control: no-store` policy. GET does not rotate
cookies or perform writes; session renewal remains `POST /api/auth/refresh`.

`api/task-service.js` creates the existing service with a lazy task repository.
The repository is constructed only after authentication, role checks and filter
validation. It shares the database pool initialized/closed by authentication;
startup and anonymous requests do not load `.env` or open database connections.

Manual local check: keep both servers running, sign in at
`http://localhost:5173/login`, then open `http://localhost:5173/api/tasks` in the
same browser. Try `?status=To%20Do&priority=High&limit=10` for filters. Follow
`nextBeforeId` only when `hasMore` is true, retaining the other filters. Signed-out
or incognito requests should get JSON 401. If the access cookie expired, return to
the app to renew the session before opening this raw API URL again.

Automated HTTP checks use fake Auth/repositories, not live accounts or credentials:

```sh
node --test backend/test/api-task-listing.test.cjs
```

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

## API teammate: edit details and reassign

```js
const result = await taskService.updateTask(
  accessTokenFromCookie,
  taskIdFromRoute,
  requestBody,
);
// Return HTTP 200 with result ({ task }) after the promise succeeds.
```

Send the complete form: `{ title, description, assigneeId, priority, dueDate }`.
An omitted priority uses the same `medium` default as creation. Managers/admins
can edit workspace tasks; employees and HR cannot. Creator identity, task status,
start date, assigning identity and audit fields cannot be supplied by the client.
Editing/reassignment preserves the task's current status and creator.

The same transaction holds the actor's profile/role, the parent task, existing
assignments/employee links, and the selected active assignee's profile/role and
employee record. A missing/inactive/unonboarded target is a validation error.
All checks finish before detail or assignment writes start.

An overdue task can keep its stored due date while other fields change. A newly
introduced due date must be today or later in `Asia/Dhaka`, and cannot precede
the task's stored start date. Dates are checked against the locked task after
waiting for locks. A caller-supplied `existingDueDate` or `startDate` has no effect.

Reassignment preserves other users' assignments:

- With one current assignee, selecting a different user replaces that assignment.
- Selecting an already assigned user without a replacement pointer keeps all
  current assignments, including co-assignees. Unchanged rows keep their original
  `assigned_by` and `assigned_at` fields.
- For a shared task, selecting a new user requires `replaceAssigneeId`, the user
  UUID of the specific existing assignee being replaced. Only that row is removed.
- If the selected target is already a co-assignee, an explicit replacement removes
  the old row and keeps the target's existing row without creating duplicates.
- An unassigned task can receive an active user without a replacement pointer.

An ambiguous replacement or a `replaceAssigneeId` that is no longer assigned
produces `CONFLICT` (409). Refresh the task/assignment choices before submitting
again. No task details or assignment rows are changed on this error. The connected
editing form provides the explicit replacement choice for shared tasks; ordinary
single-assignee tasks use the existing implicit replacement behavior.

The service updates only title, description, priority, due date and the database
update timestamp, removes only the selected old assignment, and creates any new
assignment using the verified manager/admin's UUID. It reloads and checks details,
status and the expected assignee set before COMMIT. Detail or reassignment failure
rolls back all changes. Concurrent status updates follow the same parent-first
lock order, so a former assignee cannot retain update access after reassignment.

Missing tasks produce `NOT_FOUND` (404); invalid fields/assignees produce
`VALIDATION_ERROR` (400); unsupported roles or disabled accounts produce
`FORBIDDEN` (403). Unexpected dependency failures, zero-row writes and inconsistent
reloads produce safe `SERVICE_UNAVAILABLE` (503) errors. The earlier COMMIT
uncertainty note applies to editing too.

## API teammate: delete a task

```js
const result = await taskService.deleteTask(accessTokenFromCookie, taskIdFromRoute);
// Return HTTP 200 with { message: 'Task deleted.', taskId: 41 }.
```

Only a verified, active manager/admin can delete. The service checks the role
before obtaining a connection, then rechecks the database profile/role inside
the transaction. The task ID is validated and bound as a SQL parameter. A request
body cannot supply a different actor or override permissions.

Deletion takes the same parent-task lock followed by assignment/employee locks
used by other task mutations. It deletes only the locked task ID, then verifies
that the task is no longer visible before COMMIT. Existing `ON DELETE CASCADE`
foreign keys remove that task's assignments and comments in the same database
transaction. This is permanent deletion. The connected Delete dialog requires
explicit confirmation before calling the HTTP endpoint.

Success is returned only after COMMIT. Missing/already-deleted tasks return
`NOT_FOUND` (404); invalid IDs return `VALIDATION_ERROR` (400); unsupported roles,
disabled accounts or a role downgrade return `FORBIDDEN` (403). Unexpected database
failures, zero-row deletion and inconsistent reloads produce a safe
`SERVICE_UNAVAILABLE` (503) and roll back the transaction. A concurrent request
waiting for a deleted task receives not found after it acquires the lock.
The earlier note about an uncertain COMMIT response also applies to deletion.

## Input rules

`validateTaskInput(input, { now, existingDueDate })` validates the full create/edit
form and returns only `{ title, description, assigneeId, priority, dueDate }`.

`validateTaskEditInput(input)` performs initial form/calendar validation and
normalizes the optional `replaceAssigneeId` UUID. It deliberately defers the
past-date policy until the service has locked the stored task. Do not use this
prevalidation alone as an API write operation.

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
- The inspected foreign keys from `task_assignments.task_id` and
  `task_comments.task_id` to `tasks.id` both use `ON DELETE CASCADE`.
- Resolve the submitted assignee UUID through `employees.user_id`. Signup alone
  does not create employee onboarding records. Users of any supported role can
  be assigned work if they have the required active records.
- Creation/editing check active records, use parameterized SQL and preserve task /
  assignment consistency in a transaction. Editing respects the existing
  start/due-date database constraint and preserves unrelated assignments.

## Verification

Run `npm --prefix backend test` from the repository root. Automated task tests
combine the real repository/service code with simulated Auth and PostgreSQL
dependencies. They cover permissions, stale role/activation changes, onboarding,
parameter binding, transaction rollback, broken connection cleanup, uncertain
commit responses, scoped reads, literal search, cursor pagination, status changes
and simulated concurrent cancellation/update, reassignment/update and deletion/update races. Edit
tests cover overdue dates, shared assignments, audit preservation, stale replacement
conflicts and atomic rollback. Deletion tests model cascading assignment/comment
removal and rollback, preserving unrelated tasks and their related records.
They do not access live accounts, tasks, assignments or comments.

The twelve repository SQL statements were also validated against the configured
database using `EXPLAIN` without `ANALYZE` on 2026-12-12. This checks SQL planning
against the real schema; it does not execute the inserts or establish a live
creation/read/status/edit/delete test. List and lookup queries were checked with four combinations
of scope/filter parameters, including workspace reads and restricted employee
reads. The three status statements were checked with five scope/status combinations,
including a null previous status. Editing and the updated task-date lock query were
checked with four parameter combinations. The task deletion query was also planned
without execution. Cascade definitions were inspected in the real schema; actual
deletion/cascade behavior remains a live integration test. Live tests need
dedicated manager and onboarded assignee accounts and disposable task data.
No schema, constraint or Supabase Auth changes were made by this work.

References: [node-postgres transactions](https://node-postgres.com/features/transactions),
[PostgreSQL row locks](https://www.postgresql.org/docs/current/explicit-locking.html#LOCKING-ROWS),
[transaction isolation](https://www.postgresql.org/docs/current/transaction-iso.html),
[foreign-key actions](https://www.postgresql.org/docs/current/ddl-constraints.html#DDL-CONSTRAINTS-FK),
[ordered pagination](https://www.postgresql.org/docs/current/queries-limit.html).
