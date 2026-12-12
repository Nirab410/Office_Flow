# Task backend: validation and permissions

This checkpoint implements task input validation and internal permission checks.
Task persistence, transactions, orchestration and API routes are not implemented
yet. The frontend still uses demo data. The next backend step will connect these
rules to PostgreSQL through a task repository and service.

## Input rules

`validateTaskInput(input, { now, existingDueDate })` validates the full create/edit
form and returns only `{ title, description, assigneeId, priority, dueDate }`.

- Title: required, trimmed, at most 200 Unicode characters, matching `tasks.title`.
- Description: required, trimmed, at most 5,000 Unicode characters. Line breaks
  and tabs are allowed; invalid Unicode and other control characters are rejected.
- Assignee: a user UUID, normalized to lowercase. This is an `app_users.id`, not
  a demo ID or the numeric `employees.id`. Account existence, active status and
  employee onboarding must be checked by the future database service.
- Priority: `low`, `medium`, `high` or `urgent`; the corresponding screen labels
  (`Low`, `Medium`, `High`, `Urgent`) are also accepted. Missing priority defaults
  to `medium`.
- Due date: a real date in exact `YYYY-MM-DD` format, today or later according to
  the office calendar in `Asia/Dhaka`. An edit may keep its stored overdue date;
  it cannot introduce another past date. Supply `existingDueDate` only from the
  stored task. A request-body field with that name has no effect.

IDs, creator/assigner identity, display names, start date, status and audit fields
are excluded from this form's output. The future creation service must assign
`pending` status and the authenticated creator on the server.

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

These are internal policy helpers, not authentication entry points. The future
task service must obtain `actor` from `sessionService.verifySession`, and load
task facts from the database. Never pass a request body, browser demo user, JWT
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
- The next persistence step must check active records, use parameterized SQL,
  preserve assignment consistency in transactions and respect the existing
  start/due-date database constraint.

This checkpoint does not change tables, constraints, application records or
Supabase Auth configuration. Its tests use fixed clocks and simulated users/tasks.
