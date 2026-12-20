# OfficeFlow backend

Node.js 24, CommonJS (`require` / `module.exports`), PostgreSQL and Supabase Auth.
The backend owns validation, application profiles, roles and business rules.
Supabase Auth owns passwords, email confirmation and authentication sessions.

Task validation, permissions, creation, reading, status updates, editing and deletion are
documented in [`tasks/README.md`](tasks/README.md). Task writes use transactions;
reads apply current role/assignment restrictions in SQL with filters and bounded
pagination. Editing supports atomic reassignment while preserving co-assignees.
Core task service methods are implemented; HTTP/frontend integration and live
workflow verification remain pending.

Leave validation, permissions, calendar calculations, submission, review and reads are
documented in [`leave/README.md`](leave/README.md). Submission checks active
onboarding, overlaps and yearly allowances. Approval rechecks usage and updates
the request and yearly balances together; rejection does not change balances.
Request lists/lookups enforce current visibility, and yearly balance summaries
always belong to the signed-in user. HTTP/frontend integration and live workflow
verification remain pending.

Meeting-room booking, reservation reads/cancellation and room-management services are
documented in [`rooms/README.md`](rooms/README.md). Creation locks the room,
rechecks availability/overlap and saves the verified organizer's scheduled
reservation. Cancellation uses the same room mutex and retains booking history.
Room lists/lookups serve the cards; managers/admins can create/edit rooms with
case-insensitive name checks and maintenance coordination. Core room services
are implemented; HTTP/frontend integration and live workflow verification remain pending.

## Current implementation: registration, login and session services

The registration service calls Supabase Auth and provisions an Employee profile
in the existing database. Login verifies credentials and application access, then
supplies a private session to the API layer. Session verification checks Auth,
database session state and current application access. Session refresh renews the
token pair after the same access checks. Logout revokes the current session.
Business HTTP endpoints and frontend integration remain later steps. The React login
screen is still a demo. The initial HTTP server and health route are available below.

The previous custom password-hashing implementation has been removed. Application
code must not hash passwords before sending them to Supabase or insert credentials
directly into `auth.users`.

## Local setup

From the repository root:

```sh
npm --prefix backend ci
npm --prefix backend test
```

## Local API server foundation

Start the HTTP server from the repository root:

```sh
npm --prefix backend start
```

Open `http://127.0.0.1:3001/api/health`. A successful response is:

```json
{ "status": "ok", "service": "officeflow-api" }
```

This checks that the HTTP process responds. It does not query the database or verify
Supabase Auth. Registration/login and other business endpoints are not wired yet.
Stop the server with Ctrl+C. For automatic restart while editing backend code, use
`npm --prefix backend run dev` instead of `start`.

The server listens only on the local machine at `127.0.0.1`. It uses `API_PORT` from
the shell, defaulting to `3001`; `API_PORT=0` requests an available port. For example:

```sh
API_PORT=3002 npm --prefix backend start
```

This foundation does not load `backend/.env`, Prisma, or database/Auth configuration.
The existing `PORT` database-template value is not used for the HTTP port. Importing
`createApp` from `app.js` also does not start a server. Future API routers can be
mounted through `createApp({ apiRouter })`, under the `/api` prefix.

Requests support JSON objects/arrays up to 64 KB and parsed cookies. Reading a cookie
does not authenticate it; future feature services must verify the raw session token.
Responses disable caching and content sniffing. Errors have one public JSON shape:

```json
{ "error": { "code": "VALIDATION_ERROR", "message": "Please check the submitted details.", "fieldErrors": {} } }
```

Known business codes use the HTTP statuses listed in "Errors and testing" below.
Unknown routes return JSON 404, malformed JSON returns 400, oversized JSON returns
413 (`PAYLOAD_TOO_LARGE`), and unsupported JSON charset/encoding returns 415
(`UNSUPPORTED_MEDIA_TYPE`). Unexpected failures return a generic 500 (`INTERNAL_ERROR`)
without internal causes, stacks, provider responses, or submitted request bodies.

HTTP tests start temporary local servers with fixture routes and no live credentials.
Run only these foundation checks with `node --test backend/test/api-http.test.cjs`.
Auth cookies, request-origin/CSRF checks, rate limits, feature routes, and the Vite API
proxy belong to the following integration steps.

## Database and Auth configuration

Copy `backend/.env.example` to `backend/.env` if needed, preserving your existing
database credentials. Add these values in your private backend environment file:

```ini
DATABASE_URL=your_existing_postgres_connection_string
SUPABASE_URL=https://your-project-ref.supabase.co
SUPABASE_PUBLISHABLE_KEY=your_publishable_key
```

Get the project URL and publishable key from your database teammate or the
Supabase dashboard's project/API settings. A legacy `SUPABASE_ANON_KEY` is also
supported. Public signup uses a publishable/anon key; do not supply a secret or
service-role key. The client factory rejects those key types. These settings
belong to the same Supabase project as `DATABASE_URL`.

Both database and Supabase configuration load `backend/.env` independently of
the terminal's current directory. Environment values already set by the host
take precedence. `.env` is ignored by Git; commit only `.env.example`.
`PORT` in the old template is unused by the current database/auth services.

## API teammate: connect the registration service

Use server-owned dependencies, never factories or repositories taken from a
request body. Create the service during application setup:

```js
const db = require('./config/db');
const { createSupabaseAuthClient } = require('./config/supabase');
const { createUserProfileRepository } = require('./repositories/user-profiles');
const { createRegistrationService } = require('./auth/registration');

const registration = createRegistrationService({
  createAuthClient: createSupabaseAuthClient,
  profiles: createUserProfileRepository({ db }),
});

// Inside the API handler:
const result = await registration.register(requestBody);
```

Input is `{ name, email, password }`. Names are trimmed; emails are trimmed and
lowercased; passwords are preserved exactly. Names are limited to 120 characters
and emails to 254 characters. New passwords need at least 15 Unicode characters
and at most 72 UTF-8 bytes to stay within bcrypt's input limit. Login validation
accepts existing non-empty passwords up to 128 Unicode characters without imposing
the new-password minimum or byte limit. Supabase can apply additional project
password policies.

Only the validated name is sent as editable signup metadata (`full_name`).
Client-supplied IDs, roles, account status, redirects and other metadata are ignored.
Application authorization must use trusted application database roles rather than
editable user metadata.

Successful and duplicate signup requests receive the same result:

```json
{
  "message": "Registration request received. If email confirmation is required, check your inbox before signing in."
}
```

Use HTTP 202 for this accepted-request response. Supabase may deliberately hide
whether an account already exists, so this is not a promise that a new account
was created. No account IDs, raw Auth records or access/refresh tokens appear in
the response. Even if the project issues a signup session, this step does not
return it or set a login cookie; the user signs in separately.

The auth client factory creates a fresh client for each registration, with
persistent sessions, automatic refresh and URL session detection disabled.
No user session is shared between requests.

## API teammate: connect login

Create the login service with the same client factory and profile repository:

```js
const { createLoginService } = require('./auth/login');
const loginService = createLoginService({
  createAuthClient: createSupabaseAuthClient,
  profiles: createUserProfileRepository({ db }),
});

const result = await loginService.login(requestBody);
// Use result.session in the server's cookie handler.
// Return only { user: result.user } as the HTTP response body.
```

Input is `{ email, password }`. Supabase's `signInWithPassword` verifies credentials
with the Auth server. Each login uses a separate client. Requests cannot supply
their own user ID, role or active flag.

The public `user` has `{ id, name, email, role, active }`. Roles come from
`app_users` joined to `roles`, not editable Auth metadata or incoming request data.
`Admin`, `Manager`, `HR`, and `Employee` map to `admin`, `manager`, `hr`, and
`employee`. Disabled/null-active profiles and unsupported roles cannot sign in.
The profile's UUID must match the authenticated identity.

The API can read `result.session`, containing `accessToken`, `refreshToken`,
`expiresAt` (Unix seconds), and `tokenType`. This property is non-enumerable:
ordinary JSON serialization or object spreading exposes only the safe user view.
Do not log or return session values. The API teammate owns HttpOnly cookie setup,
Secure cookies in HTTPS deployments, SameSite/CSRF protection, cookie removal,
and credentialed frontend requests. React will use the Node API for authentication
rather than managing a separate browser Supabase session.

Expired, missing or inconsistent provider sessions fail closed. Credential
failures use a generic `UNAUTHENTICATED` error, rate limits use `RATE_LIMITED`, and
provider/database failures use `SERVICE_UNAVAILABLE`. If a successful password
check is later denied by application checks, the service attempts local session
revocation. Cleanup failure never grants access or exposes tokens.

For a verified Auth account with no profile, login retries Employee profile
provisioning and loads the profile again. Validated `full_name` metadata is used
only as a display name; invalid/missing names fall back to `OfficeFlow employee`.
Roles come from the database. Existing profiles, disabled status and roles are
preserved by the repository's conflict handling.

This login function does not authorize subsequent requests. Use the session
verification service below for those requests; a cookie or persisted browser
demo role must not substitute for server verification.

## API teammate: verify sessions and sign out

Create the session service with the existing dependencies and the session repository:

```js
const { createAuthSessionRepository } = require('./repositories/auth-sessions');
const { createSessionService } = require('./auth/sessions');

const sessionService = createSessionService({
  createAuthClient: createSupabaseAuthClient,
  profiles: createUserProfileRepository({ db }),
  sessions: createAuthSessionRepository({ db }),
});

const { user } = await sessionService.verifySession(accessTokenFromCookie);
// The API middleware can set its trusted request user from this result.

const result = await sessionService.logout({
  accessToken: accessTokenFromCookie,
  refreshToken: refreshTokenFromCookie,
});
// The API handler must clear both cookies in a finally block, including on errors.
```

`verifySession(rawAccessToken)` first checks bounded token structure and expiry,
then calls Supabase `getUser` with that exact token to authenticate it. Parsing
the JWT is not signature verification; the unverified parsing helper must never
be used by itself to authorize a request. The verified identity must match the
token subject. Session/user IDs and roles are never accepted from a request body.

The session's ID and owner must match a row in `auth.sessions`, and `not_after`
must be absent or in the future. Application profiles are then loaded afresh,
using the same active-account and role rules as login. Missing profiles are denied
here; only login recovers profiles after password verification. Deactivation and
role changes therefore apply on the next verification request. The result is
only `{ user: { id, name, email, role, active } }`.

Use this check on every protected Node API request. Invalid/expired/revoked tokens
produce HTTP 401; disabled or unsupported application accounts produce HTTP 403;
dependency outages produce HTTP 503 instead of falling back to demo access.

`logout({ accessToken, refreshToken })` revokes the current session through the
SDK's `auth.admin.signOut(userJwt, 'local')`. Despite its SDK namespace, this
operation calls the ordinary Auth logout endpoint with the user's JWT and the
publishable key; it does not need a secret/service-role key. The scope is fixed
to `local`, and unrelated sessions are not targeted. No direct deletes or other
changes are made to Supabase-managed tables by the database adapter.

If the access token has expired, a valid refresh cookie is used only to obtain
the credential needed for revocation. Refreshed tokens are never returned to the
caller or used to grant new application access during logout. Missing or already
invalid credentials are idempotent; logout returns `{ message: 'Signed out.' }`.
Without usable credentials, only browser cookies can be cleared: the backend
cannot identify/revoke an unknown remote session. Pass both cookies for logout.

After a provider revocation response, the service checks that the session is no
longer active before reporting success. Provider/DB failures remain errors; the
API still clears local cookies in its finally block. Successful logout makes the
old token fail later OfficeFlow requests that use `verifySession`, even before
its JWT expiry. This guarantee applies to the Node API; other clients calling
Supabase directly need their own appropriate access policies.

The repository reads only session existence, ownership and `not_after`, not
refresh-token secrets or device details. Project inactivity/single-session policies
continue to follow Supabase's refresh behavior; row presence alone is not a general
substitute for all Auth policy checks. The logout refresh fallback is solely for
signing out; normal renewal uses the separate method below.

## API teammate: renew sessions

Use the same session service instance with the raw refresh token from the server's
HttpOnly cookie. An expired access token is not needed for this operation:

```js
const result = await sessionService.refreshSession(refreshTokenFromCookie);
// Replace BOTH cookies with result.session.accessToken and result.session.refreshToken.
// Set the access cookie's expiry using result.session.expiresAt (Unix seconds).
// Return only { user: result.user } as the HTTP response body.
```

The method exchanges the supplied refresh token through Supabase `refreshSession`,
authenticates the renewed access token with `getUser`, checks the database session,
then loads the current application profile. Roles and active status are checked
again; refresh never creates missing profiles or trusts editable Auth metadata.
The returned token pair must be consistent with the verified user. Access expiry
comes from the authenticated JWT, and expiry is checked again after database work.

The result has the same private `session` property as login. JSON serialization
and object spreading include only `user`. Never log tokens, cookies or complete
Auth responses. Supabase owns refresh-token rotation and reuse detection; always
save the returned refresh token along with the new access token. Coordinate
concurrent refresh attempts for the same browser session so parallel requests do
not overwrite newer cookies with older values.

Missing, invalid or expired refresh credentials produce `UNAUTHENTICATED` (401),
disabled/unsupported application profiles produce `FORBIDDEN` (403), rate limits
produce `RATE_LIMITED` (429), and malformed provider responses or dependency
outages produce `SERVICE_UNAVAILABLE` (503). No tokens are returned on failure.
If rotation succeeds but subsequent application checks fail, the service attempts
to revoke that exact session with local scope. Cleanup is best effort and does
not replace the original error. A denied refresh may therefore require sign-in
again, including after a dependency outage following rotation.

The API teammate owns the refresh endpoint, request/CSRF protection, cookie flags,
cookie replacement and browser retry behavior. Do not require a still-valid access
token before allowing the refresh handler to call this service. Clear both cookies
on 401/403; surface transient 429/503 failures without granting application access.

## Database teammate: existing-schema behavior

The live schema was inspected on 2026-12-12:

- `public.app_users.id` references `auth.users.id`.
- Application profiles use `full_name`, `role_id` and `is_active`.
- The roles table has an `Employee` role; its numeric ID is looked up dynamically.
- No Auth signup trigger currently creates `app_users` profiles.

`assertEmployeeRole()` checks that the required role exists before signup.
`ensureEmployeeProfile({ userId, email, name })` inserts only when the supplied
ID and email match a real Auth identity. An obfuscated duplicate-signup ID cannot
create a profile. The insert assigns the Employee role and active status on the
server. A conflict on the profile ID does nothing, preserving existing names,
roles and deactivated accounts. It never stores passwords or hashes.

No database tables, triggers or policies are changed by this code. The adapter
uses the server's PostgreSQL connection with parameterized queries. Keep direct
database credentials private and keep application authorization in the backend.
If another client exposes application tables through Supabase's Data API, the
database owner must configure RLS and grants for that access path too.

Auth account creation and profile insertion are separate operations. A profile
failure returns a service error; the Auth account may already exist. Do not delete
the account automatically. Login retries idempotent profile provisioning after
verifying the user's credentials. Employee onboarding records in `employees` remain a
separate workflow.

## Errors and testing

Known `AppError` values expose safe `code`, `message` and `fieldErrors` fields.
Internal causes are non-enumerable diagnostics for server logging, not response
payloads. Translate known errors explicitly rather than sending raw provider/DB errors.

| Code | HTTP status |
| --- | --- |
| `VALIDATION_ERROR` | 400 |
| `UNAUTHENTICATED` | 401 |
| `FORBIDDEN` | 403 |
| `NOT_FOUND` | 404 |
| `CONFLICT` | 409 |
| `RATE_LIMITED` | 429 |
| `SERVICE_UNAVAILABLE` | 503 |

The API layer owns request/response handling, body-size limits, rate limiting,
cookie handling and generic HTTP 500 responses for unexpected failures.

Automated tests use fake Auth/database dependencies and never register live
accounts. Config tests also construct the pinned SDK client without contacting
Auth. Login/logout/verification/refresh tests use simulated credentials, roles and
sessions; SDK transport tests intercept logout and refresh/user HTTP calls locally.
The automated tests never sign in, refresh or sign out live accounts. Live signup,
login, refresh, logout and profile persistence still need integration tests after
configuration and agreement on a dedicated test account. Manual database checks
remain `node backend/test-db.js` and `node backend/check-table.js`.

References: [Supabase signup](https://supabase.com/docs/reference/javascript/auth-signup),
[password sign-in](https://supabase.com/docs/reference/javascript/auth-signinwithpassword),
[verified user](https://supabase.com/docs/reference/javascript/auth-getuser),
[session refresh](https://supabase.com/docs/reference/javascript/auth-refreshsession),
[session lifecycle](https://supabase.com/docs/guides/auth/sessions),
[user profiles](https://supabase.com/docs/guides/auth/managing-user-data),
[password storage](https://supabase.com/docs/guides/auth/password-security),
[password length guidance](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html#implement-proper-password-strength-controls),
[bcrypt input limit](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html#input-limits-of-bcrypt).
