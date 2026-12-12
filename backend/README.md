# OfficeFlow backend

Node.js 24, CommonJS (`require` / `module.exports`), PostgreSQL and Supabase Auth.
The backend owns validation, application profiles, roles and business rules.
Supabase Auth owns passwords, email confirmation and authentication sessions.

## Current implementation: registration and login

The registration service calls Supabase Auth and provisions an Employee profile
in the existing database. Login verifies credentials and application access, then
supplies a private session to the API layer. Logout, request-session verification,
session refresh, HTTP endpoints and frontend integration are later steps. The
React login screen is still a demo.

The previous custom password-hashing implementation has been removed. Application
code must not hash passwords before sending them to Supabase or insert credentials
directly into `auth.users`.

## Local setup

From the repository root:

```sh
npm --prefix backend ci
npm --prefix backend test
```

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

This login function is not authorization middleware for future requests. Those
requests must verify the supplied session and current application access.
Session refresh and logout are the next steps; a cookie or persisted browser
demo role must not substitute for server verification.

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
Auth. Login tests use simulated credentials, roles and sessions. Live signup,
login and profile persistence still need integration tests after
configuration and agreement on a dedicated test account. Manual database checks
remain `node backend/test-db.js` and `node backend/check-table.js`.

References: [Supabase signup](https://supabase.com/docs/reference/javascript/auth-signup),
[password sign-in](https://supabase.com/docs/reference/javascript/auth-signinwithpassword),
[user profiles](https://supabase.com/docs/guides/auth/managing-user-data),
[password storage](https://supabase.com/docs/guides/auth/password-security),
[password length guidance](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html#implement-proper-password-strength-controls),
[bcrypt input limit](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html#input-limits-of-bcrypt).
