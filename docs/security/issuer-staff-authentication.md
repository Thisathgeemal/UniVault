# Staff Authentication (issuer portal and verifier portal)

**Sprint:** 1; both portals since Sprint 3 (Decision 037) · **Component:** backend (`src/auth/`, `src/routes/auth.routes.ts`)
**Migrations:** `0002_staff_login_protection.sql`, `0013_verifier_organisations.sql` · **Tests:** `backend/test/auth.test.ts`,
`backend/test/verifier-portal.test.ts`

## 1. Overview

Staff log in to the **issuer portal** (HR officers, bank officers) or the **verifier portal** (recruiters, shop
staff, bank officers) with an email and password. It is one account for both: a staff member belongs to one
organisation and has at most one role per portal. A successful login returns a short-lived **access token**
(a JWT). The portal sends it with every request:

```
Authorization: Bearer <token>
```

**Who doesn't log in:** wallets, and verifier software that only reads public data. They use public endpoints
(issuer public keys, credential status) or one-time pre-authorised codes.

## 2. Endpoints

| Method | Path                     | Auth                   | Purpose                                                                                                                                                      |
| ------ | ------------------------ | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| POST   | `/api/v1/auth/login`     | –                      | `{ email, password, portal }` → `{ accessToken, tokenType: "Bearer", expiresIn, staff }`; `portal` is `issuer` or `verifier`, required                       |
| GET    | `/api/v1/auth/me`        | Token of either portal | Current staff member, portal, role and organisation                                                                                                          |
| PATCH  | `/api/v1/auth/me`        | Token of either portal | `{ preferredLanguage: "en" \| "si" }` (strict body) → `{ staff }`: the staff member's portal language, kept in the profile (Decision 094)                    |
| POST   | `/api/v1/auth/logout`    | Token of either portal | `204`; the portal discards its token                                                                                                                         |
| GET    | `/api/v1/staff`          | Token + issuer_admin   | Issuer portal staff of the admin's own organisation: name, email, role, active, last login, `lockedUntil` while locked (never the number of failed attempts) |
| GET    | `/api/v1/verifier/staff` | Token + verifier_admin | The same for the verifier portal ([verifier-api.md](../api/verifier-api.md))                                                                                 |

`staff` (login) and `GET /auth/me` both return the session:

```json
{
  "id": "c27af500-…",
  "email": "admin@bank-a.example",
  "displayName": "UniVault Demo Bank Admin",
  "portal": "issuer",
  "role": "issuer_admin",
  "organisation": {
    "id": "bank-a",
    "name": "UniVault Demo Bank",
    "capabilities": ["issues", "verifies"]
  },
  "issuer": { "id": "bank-a", "name": "UniVault Demo Bank", "type": "bank" },
  "preferredLanguage": "si"
}
```

`preferredLanguage` (`en`, `si` or `null` when never chosen; migration 0033, Decision 094) is the language the staff member chose in a
portal. `PATCH /api/v1/auth/me` with `{ "preferredLanguage": "en" | "si" }` saves it for the token's staff member (any portal's
token; the body is strict: another field or value is `400 VALIDATION_ERROR`; no token `401`) and returns `{ staff }` with
`Cache-Control: no-store`; an info log line has the staff id, portal and language code only. The issuer portal applies it at sign-in
and saves a change made in Settings ([portal-i18n.md](../i18n/portal-i18n.md) §1.1); the verifier portal does not use it yet.

`issuer` is in issuer portal sessions only. Its `type` (`employer` or `bank`) decides which holder form the issuer portal
shows (employee or customer); a test pins it for both types (`backend/test/auth.test.ts`).

## 3. Access rules

### Portals, roles and capabilities

| Portal   | Token audience (`aud`)     | Roles                                | Organisation's capability | Routes                                                                                               | Staff member in handlers |
| -------- | -------------------------- | ------------------------------------ | ------------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------ |
| Issuer   | `univault-issuer-portal`   | `issuer_admin`, `issuer_officer`     | `issues`                  | `/holders`, `/credentials`, `/credential-offers`, `/dashboard`, `/staff`, protected `/issuers/:id/…` | `req.auth`               |
| Verifier | `univault-verifier-portal` | `verifier_admin`, `verifier_officer` | `verifies`                | `/verifier/…`                                                                                        | `req.verifier`           |

- **One rule** (`sessionFor()` in `auth-service.ts`): the account is active, has a role for the portal, and the organisation has the capability. It is
  checked at login and with every request, from the database.
- **At login**, an account that fails it gets the answer of a wrong password, and it counts as one.
- **A token works in its own portal only.** Another audience is `401 INVALID_TOKEN`, also when the person may use both portals. A token that names both
  audiences is refused everywhere.
- **Dual role:** somebody with a role in both portals of their organisation signs in to each with the same password and gets a token for each.

### Public vs protected

| Area                                                                                                                    | Access                                                                                                                                    |
| ----------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `/health`, `GET /issuers`, `GET /issuers/:id/keys`, `GET /status/:id`                                                   | Public: needed by verifiers and wallets                                                                                                   |
| `POST /issuers/:id/token`, `/nonce`, `/credential`, `GET /.well-known/*`                                                | Public: the wallet proves itself with the one-time code, the access token and a key proof ([openid4vci-api.md](../api/openid4vci-api.md)) |
| `/verifications/*`                                                                                                      | Not built yet (`501`)                                                                                                                     |
| `/holders`, `/credentials`, `POST /credential-offers`, `GET /credential-offers/:id`, `/staff`, `POST /issuers/:id/keys` | **Login required**                                                                                                                        |

### Role matrix (issuer portal)

| Action                              | issuer_officer | issuer_admin |
| ----------------------------------- | -------------- | ------------ |
| Log in, view own profile            | ✅             | ✅           |
| View and create holder records      | ✅             | ✅           |
| View credentials (list, details)    | ✅             | ✅           |
| View credential status history      | ✅             | ✅           |
| Issue credentials, create QR offers | ✅             | ✅           |
| Reissue credentials                 | ✅             | ✅           |
| **Revoke** credentials              | ❌             | ✅           |
| **Manage issuer signing keys**      | ❌             | ✅           |
| **List staff**                      | ❌             | ✅           |

### Role matrix (verifier portal)

| Action                          | verifier_officer | verifier_admin |
| ------------------------------- | ---------------- | -------------- |
| Log in, view own profile        | ✅               | ✅             |
| View the verifier profile       | ✅               | ✅             |
| **Change the verifier profile** | ❌               | ✅             |
| **List verifier staff**         | ❌               | ✅             |

### Organisation isolation

**Rule:** every staff member belongs to one organisation, and can only act for that
organisation.

**How it's enforced:**

- The organisation comes from the **logged-in account**, never from the request.
  Request bodies don't contain `issuerId`; if one is sent, it is ignored.
- Routes with an `:issuerId` parameter check it matches the staff member's own
  issuer, using `requireOwnIssuer`.
- Verifier routes have no organisation id in path, query or body.
- An organisation that only verifies is not in the `issuers` view, so every issuer endpoint answers as for an unknown issuer.

**Example:** a bank admin can't manage the employer's keys or see its staff.

**Records of another issuer** (holders, credentials) are reported as `404`, not
`403`, so their existence isn't revealed. A wrong `:issuerId` in the URL gives
`403 FORBIDDEN` ("You can only access your own organisation").

## 4. Security measures

| Threat                                                                       | Measure                                                                                                                                                                                  |
| ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Password theft from the database                                             | Passwords stored only as scrypt hashes (salted, memory-hard)                                                                                                                             |
| Password guessing on one account                                             | Locked for **15 minutes after 5 consecutive failures**; even the correct password is refused (`423 ACCOUNT_LOCKED`). The account's: failures in both portals add up, and both are closed |
| Mass guessing from one machine                                               | **Rate limit:** 20 login attempts per 15 minutes per IP address (`429 RATE_LIMITED`)                                                                                                     |
| Discovering which emails have accounts                                       | Unknown email, wrong password, disabled account and no access to the portal all return the same `401 INVALID_CREDENTIALS`, and a hash is always checked so timing is similar             |
| Finding out whether a password is right at a portal that refuses the account | Every refusal counts towards the lockout, whatever its cause                                                                                                                             |
| Using a token of one portal in the other                                     | The audience is checked per route group                                                                                                                                                  |
| Forged or edited tokens                                                      | HS256 signature checked; only `HS256` accepted (`alg: none` and algorithm swaps rejected); issuer and audience checked                                                                   |
| Stolen token used for a long time                                            | Tokens expire after **1 hour** (`JWT_EXPIRES_IN_SECONDS`)                                                                                                                                |
| Disabled user keeps working until expiry                                     | Every request reloads the staff member from the database: a disabled account is rejected at once                                                                                         |
| Role, organisation or capability changed after login                         | Read from the database on every request, not trusted from the token                                                                                                                      |
| Secrets in logs                                                              | Passwords and tokens are never logged; log entries record logins and failures by staff ID or email only                                                                                  |

## 5. Responses

| Situation                                                                                                             | Status | Code                                                         |
| --------------------------------------------------------------------------------------------------------------------- | ------ | ------------------------------------------------------------ |
| No token, or the wrong `Authorization` format                                                                         | 401    | `UNAUTHENTICATED` (with a `WWW-Authenticate: Bearer` header) |
| Token expired                                                                                                         | 401    | `TOKEN_EXPIRED`                                              |
| Token invalid, forged, of the other portal, or for a user who is disabled, deleted or may not use the portal any more | 401    | `INVALID_TOKEN`                                              |
| Wrong email or password, a disabled account, or no access to the portal                                               | 401    | `INVALID_CREDENTIALS`                                        |
| Logged in, but the wrong role or another issuer                                                                       | 403    | `FORBIDDEN`                                                  |
| Login without a portal, or with an unknown one                                                                        | 400    | `VALIDATION_ERROR`                                           |
| Account locked                                                                                                        | 423    | `ACCOUNT_LOCKED` (`details.lockedUntil`)                     |
| Too many attempts from one IP                                                                                         | 429    | `RATE_LIMITED`                                               |
| No database connected (authentication unavailable)                                                                    | 503    | `AUTH_UNAVAILABLE`                                           |

## 6. Token contents (JWT, HS256)

| Claim               | Example                                                                     | Meaning                                           |
| ------------------- | --------------------------------------------------------------------------- | ------------------------------------------------- |
| `sub`               | `c27af500-…`                                                                | Staff member ID                                   |
| `organisation_id`   | `bank-a`                                                                    | Their organisation (re-checked)                   |
| `role`              | `issuer_officer`                                                            | Role at login, for information: never read back   |
| `iss` / `aud`       | `univault-backend` / `univault-issuer-portal` or `univault-verifier-portal` | Who issued the token, and the one portal it's for |
| `iat`, `exp`, `jti` | timestamps, UUID                                                            | Issued at, expiry, unique token ID                |

## 7. Configuration (`backend/.env`)

| Variable                                                   | Default                           | Notes                                                                                                                                         |
| ---------------------------------------------------------- | --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `JWT_SECRET`                                               | random per run (development only) | **Required in production**, minimum 32 characters. Without it, development generates a temporary secret, so everyone is signed out on restart |
| `JWT_EXPIRES_IN_SECONDS`                                   | 3600                              | 300–86400                                                                                                                                     |
| `LOGIN_MAX_FAILED_ATTEMPTS`                                | 5                                 |                                                                                                                                               |
| `LOGIN_LOCKOUT_MINUTES`                                    | 15                                |                                                                                                                                               |
| `LOGIN_RATE_LIMIT_MAX` / `LOGIN_RATE_LIMIT_WINDOW_MINUTES` | 20 / 15                           | Per IP address                                                                                                                                |

## 8. Known limitations (future work)

- **Logout doesn't invalidate the token on the server.** Tokens are short-lived
  and the portal discards them. A token deny-list or refresh tokens could be
  added later.
- **No multi-factor authentication or password-reset flow** in the prototype.
- **The rate limiter counts in memory.** Several backend instances would need a
  shared store (e.g. Redis).
- **A lockout tells that an account exists** (423 after five tries; an unknown email never locks). A lockout per unknown email, or a
  generic answer while locked, would hide it.
- **Staff are not administered through the API** (backlog).
