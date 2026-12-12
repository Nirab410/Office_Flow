# OfficeFlow backend

This package uses Node.js 24 and CommonJS (`require` / `module.exports`).
The React frontend at the repository root remains a separate package.

## Current implementation

- `config/db.js`: PostgreSQL connection pool using the backend `DATABASE_URL`.
- `test-db.js` and `check-table.js`: manual, read-only database checks.
- `auth/validation.js`: registration and login input validation.
- `auth/passwords.js`: asynchronous password hashing and verification.
- `lib/app-error.js`: shared business errors for the API layer.

Registration, login, logout, sessions, HTTP routes and frontend integration
will be implemented in later steps. The frontend still uses demo authentication.

## Run the automated backend tests

From the repository root:

```sh
npm --prefix backend test
```

For watch mode:

```sh
npm --prefix backend run test:watch
```

These suites use Node's built-in test runner and crypto module. They require no
database credentials or installed backend dependencies. The explicit test path
keeps the manual database scripts out of automated runs. The frontend Vitest
runner excludes this package so it runs only its own suites.

To run the database checks later, install this package's dependencies with
`npm --prefix backend ci`, configure `backend/.env` from `.env.example`, and run
the checks with `backend` as the working directory. Keep database credentials
in the backend environment file.

## Authentication helper contract

```js
const { validateRegistrationInput, validateLoginInput } = require('./auth/validation');
const { hashPassword, verifyPassword } = require('./auth/passwords');

// requestDetails is the object received by the API layer.
const details = validateRegistrationInput(requestDetails);
const passwordHash = await hashPassword(details.password);
// The future registration service will store passwordHash, not details.password.
```

- `validateRegistrationInput({ name, email, password })` returns only those three
  fields. Name whitespace is trimmed; email is trimmed and lowercased. Name is
  limited to 120 Unicode characters and email to 254 characters. Extra fields,
  including client-supplied roles, IDs and account status, are excluded.
- `validateLoginInput({ email, password })` normalizes email and preserves the
  password exactly. It accepts non-empty existing passwords without applying
  the new-account minimum length again.
- New passwords must contain 15–128 Unicode characters. Spaces and Unicode are
  supported, and passwords are never trimmed or silently truncated. The 15-character
  minimum follows the [OWASP guidance for accounts without MFA](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html#implement-proper-password-strength-controls).
- `hashPassword(password)` returns a salted hash string. This uses Node's built-in
  scrypt with `N=131072`, `r=8`, `p=1`, a random 16-byte salt and a 64-byte key.
  These are [OWASP's recommended scrypt parameters](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html#scrypt).
  The asynchronous implementation needs approximately 128 MiB per active hash;
  the API must limit concurrent authentication requests before exposure.
- `verifyPassword(password, storedHash)` resolves to a boolean. Hashes use the
  format `scrypt$131072$8$1$<saltHex>$<keyHex>` and must be stored intact as text.
  Unsupported or malformed hashes return `false`; stored values cannot raise
  the work factor. Operational crypto errors propagate to the API error handler.
  Key comparisons use Node's `timingSafeEqual`.

Database duplicate-email checks, employee-role assignment, session management,
login throttling and generic credential-failure responses belong in the next
service/API steps. Input normalization alone does not guarantee email ownership
or uniqueness; the database must enforce uniqueness on normalized email.
Hash comparison alone does not make the whole login flow timing-safe: missing
accounts will need a dummy password check in the login service.

## Business errors and the API teammate

`AppError` exposes `code`, a readable `message`, and `fieldErrors`. These contain
messages rather than submitted password values. The API teammate should translate
known business errors and return an error body shaped like:

```json
{
  "code": "VALIDATION_ERROR",
  "message": "Please check the submitted details.",
  "fieldErrors": { "email": "Enter a valid email address of at most 254 characters." }
}
```

| Code | HTTP status |
| --- | --- |
| `VALIDATION_ERROR` | 400 |
| `UNAUTHENTICATED` | 401 |
| `FORBIDDEN` | 403 |
| `NOT_FOUND` | 404 |
| `CONFLICT` | 409 |

The API layer owns request/response handling, cookies, body-size limits,
throttling and the translation of unexpected failures into generic HTTP 500
responses. Database functions remain the database teammate's interface.
