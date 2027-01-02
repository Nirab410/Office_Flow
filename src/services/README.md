# Frontend demo / REST integration boundary

Registration now uses `postJson('/auth/register', values)` through the same-origin
`/api` proxy. The sign-up form submits only name, email and the unchanged password;
it shows the server's generic confirmation message and safe field errors. It does
not save credentials or sign in the user.

Authentication now uses the Node API through `authApi.js`: login, session restore,
cookie renewal and logout. Tokens stay in HttpOnly cookies; the frontend receives
only the server-verified public user. The app no longer signs in with demo
credentials, restores browser-stored demo identities or exposes a demo role switcher.
Sessions are checked before protected pages render, on focus/visibility changes,
and once per minute in visible tabs. A 401 triggers one refresh attempt; requests
that change cookies are serialized within a tab. Logout failures stay visible for
retry. No automatic login/logout retry occurs, and requests time out after 15 seconds.

The Task Management screen now reads authenticated database tasks through
`taskApi.js` and `useTaskList.js`. It replaces browser demo task records with real
loading, empty and error states. Manager/Admin accounts can also create and assign
tasks using `CreateTaskModal.jsx` and the eligible-assignee API. `TaskStatusEditor.jsx`
saves authorized status changes through the status PATCH endpoint. Managers/admins
can edit/reassign through `EditTaskModal.jsx` and confirm permanent deletion through
`DeleteTaskModal.jsx`. No local
write simulation is used. The Leave screen also reads authenticated request
history and yearly personal balances, with real application submission connected
and confirmed Manager/HR/Admin review connected. Meeting Rooms also uses real
catalog/schedule reads, booking/cancellation and Manager/Admin room management.
Other business screens and
dashboard/navbar task summaries still use presentation records. Keep confidential
documents and sensitive employee data out of presentation state. Live account
profiles are currently read only.

Task filters are server-side and reset cursor pagination. Search waits 300 ms
after typing. Every request is abortable and task GETs time out after 15 seconds.
Late responses cannot replace a newer filter or account's rows. A 401 uses the
shared Auth renewal queue and retries the GET once. Other errors stay visible
with retry/sign-in actions; API failures do not load demo records. Page state and
known assignee options reset when the signed-in identity or role changes.
Assignee options come from viewed task pages; a full employee directory remains
a separate integration step. Task dates remain calendar strings, shared tasks
show all assignees, and counts refer to the current page only.

The creation form fetches its own eligible employee options when opened, with
debounced server-side name search and cursor-based Load more. Employee/HR users
cannot open it. The session is checked/renewed before POST and compared with the
form's user ID. Only title, description, assigneeId, priority and dueDate are sent.
Dates use the Dhaka office day. Duplicate saves and normal closing while saving
are blocked. Confirmed creation resets filters and refetches the first task page.
POST is never automatically replayed. An uncertain network/timeout/server result
disables resubmission and offers Check task list to refresh before trying again.
No task or credential data is stored in browser storage by this flow.

Assigned employees can save To Do/In Progress/Completed statuses on non-cancelled
tasks. Managers/admins can additionally cancel/reopen tasks; HR sees badges only.
Before PATCH, authentication is checked/renewed and the account identity is
compared with the row's owner. Only `{ status }` is sent. Saving blocks repeated
submission and never replays PATCH, including after 401. On success the latest
filters are retained and the first page is fetched again, even if a different
filter read was already pending. Timeout/network/server/malformed results offer
Check task list before resubmission. Late outcomes cannot affect another
account's UI. Server-side locks and fresh role/assignment checks enforce access.

Editing opens an abortable single-task GET before showing the latest details.
`TaskFormModal.jsx` shares fields/validation between Create and Edit. Current
assignees remain available beyond the directory's current page/search; the server
rechecks their eligibility. Shared tasks have an explicit replacement choice,
and no pointer plus an already assigned target keeps all assignments. Existing
overdue dates can be retained; a different past date is rejected. Before PATCH,
the session/user is checked, and only task fields plus an optional replacement
pointer are sent. Saving blocks duplicates and closing. Success refetches page
one with the latest filters. A 409 requires reloading current assignments, while
an uncertain save offers Check task list without replaying the request. Closing
or switching account/role discards stale lookup results and save callbacks.

Manager/Admin rows offer Delete with a separate confirmation dialog naming the
task and explaining that assignments/comments are removed permanently. Opening
or cancelling does not send DELETE. Confirmation first checks the session/user,
then sends one DELETE with empty JSON. Normal closing and duplicate submission
are blocked until it finishes. Success refetches page one using the latest
filters. DELETE is never replayed automatically. An uncertain outcome or 404
requires checking the list; closing that dialog also refreshes. A 404 does not
show a success toast. Old-account/role callbacks are ignored. Employee and HR
accounts have no deletion control; the backend enforces the same restriction.

`leaveApi.js` and `useLeaveData.js` load request pages and personal balances
independently. Filters/cursors affect history, while the balance-year form affects
only the summary. Balances are server amounts, including fractions and explicit
unpaid null quotas; filtered requests never determine the balance cards. Missing
employee links show a balance error while history stays usable. Reads time out
after 15 seconds, renew once on 401, and abort/ignore stale responses. Workspace
state resets on identity/role changes. The Leave screen no longer reads/writes
demo collections, simulates delays or performs local application/review actions.
Apply for leave now submits to the API; approval/rejection uses a confirmation dialog.

`LeaveApplicationModal.jsx` takes its type options from the loaded personal
balance summary, validates the four fields, and previews inclusive calendar days.
The server owns overlap/quota checks and active employee eligibility. Before POST,
the session/user is checked; the response must match the submitted owner/fields
and be pending/unreviewed. Duplicates and closing while saving are blocked, and
POST is never automatically replayed. Success clears request filters, fetches
the first page and refreshes the selected year's balances. Pending leave does
not deduct approved usage. Uncertain results disable resubmission and refresh
the request list on Check request list or closing; old-account callbacks are ignored.

`LeaveReviewModal.jsx` confirms approval/rejection for other employees' pending
requests. Only Manager/HR/Admin roles see controls, and own requests require a
different reviewer. Personal balance setup errors do not hide reviewable rows.
Before PATCH, the session/reviewer is checked. Only the desired status is sent,
and the returned request/owner/reviewer/status/timestamp must match. Saving blocks
duplicates and closing. No PATCH is replayed. Confirmed decisions refetch page
one with the latest filters and the current user's personal balance summary.
A 404/409 or uncertain result requires refreshing before another attempt. The
applicant's paid balance updates on the server; the reviewer's cards still show
their own allowance. Other accounts need a refresh to see changes. No local
balance deduction, browser task/leave mutation or real-time subscription is used.

`roomApi.js`, `roomTime.js` and `useRoomData.js` connect Meeting Rooms to the Node
API. Catalog and schedule pages are independent, filtered on the server and use
bounded ID/chronological cursors. A booking form loads its own available-room
pages with Load more; it never assumes a displayed page is the complete catalog.
Times use Asia/Dhaka and preserve stored seconds/microseconds/24:00 when reading.
Nullable historical fields display unavailable fallbacks. The shared schedule is
visible to all supported active roles. Employee/HR cancel their own reservations;
Manager/Admin can cancel any and create/edit rooms. Edits fetch fresh room data,
and maintenance retains existing reservations. Cancellation requires confirmation
and keeps history, available with the Cancelled status filter.

`RoomMutation.jsx` handles pending saves, duplicate prevention, safe errors and
unknown outcomes for the booking, room editor and cancellation dialogs. Writes
check the session/dialog identity and never replay POST/PATCH. Success refetches
server data; stale/uncertain outcomes require refresh before another attempt.
Read requests renew once on 401, time out after 15 seconds, and ignore obsolete
filter/account responses. Account/role changes discard dialogs and page state.
No room/booking records are read from or written to demo storage. Dashboard and
navbar summaries remain separate presentation data, and live account checks
still need the configured database rooms and appropriate test roles.

## State contract

`useDemoState(key, initialValue)` supports collections and settings objects. It restores `officeflow:<key>` from localStorage, synchronously persists functional updates, and notifies other mounted consumers and other browser tabs. Invalid JSON or incompatible collection/object shapes fall back to seed values. Blocked/full storage falls back to mounted in-memory state; browser storage capacity is limited, especially for base64 uploads. Attachment collections opt into `{ requirePersistence: true }`, so document/receipt submission and review report a storage failure instead of pretending data was saved.

Primary collections: `users`, `tasks`, `leaves`, `rooms`, `bookings`, `equipment`, `equipment-requests`, `service-requests`, `documents`, `expenses`, `shifts`, `shiftSwaps`. Settings use `settings`. User-scoped notification receipts use `notification-read:<userId>`; a bounded `activity` collection records demo mutations. Existing collection names are retained for compatibility.

`mockData.js` contains seed records and date helpers. `useOfficeData.js` gathers local workspace data for dashboard and notification selectors. Uploads are demo file data, not real server uploads. Profile/password editing is disabled for live accounts until its API exists.

Shared presentation helpers are reused across pages: `badgeVariants.js` (status/priority → Bootstrap badge tone), `userFilters.js` (active-user selection) and `useSimulatedLoading.js` (the brief demo spinner delay).

## Enable REST later

1. Configure `VITE_API_BASE_URL` in the deployment environment (only public configuration belongs in Vite environment variables).
2. Add domain repository hooks/services using `apiClient.get/post/patch/delete`. Keep page components independent of transport details. The client supports JSON errors, empty HTTP 204 responses, custom headers, and fetch options such as AbortSignal.
3. Replace demo collection mutations with server repository operations, refreshing queries after successful mutations. Keep durable event notifications and balances server-authoritative.
4. Authenticate every protected business request with the existing server session service. Enforce allowed roles, ownership, self-approval prevention, inventory availability, leave balances, and scheduling conflicts **on the server**, not merely in React. Authentication itself is already connected.
5. Replace base64 receipt/document data with multipart uploads and authenticated download URLs. Validate content type/size on the server. Move employee information to appropriately protected storage.

The shared `apiClient` remains inert until configured, preserving the optional
repository interface. `postJson` explicitly selects `/api` for the connected
registration flow. `authApi` also explicitly selects `/api`. No request is made
just by importing these helpers; AuthProvider starts session restoration on mount.

`src/test/PageTestAuthProvider.jsx` supplies identities only for isolated tests of
the existing presentation modules. Application code never imports it. Authentication
and routing suites exercise the real provider using fake HTTP adapters instead.
