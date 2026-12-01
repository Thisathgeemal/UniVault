# Verifier API

**Sprint:** S3 · **Requirements:** FR-VER-01, NFR-06, NFR-08 · **Decision:**
[037](../dev-log/decisions.md#decision-037-one-organisations-table-with-capabilities-and-a-role-per-portal)
**Code:** `backend/src/routes/verifier.routes.ts`, `backend/src/services/verifier-profile.service.ts`,
`backend/src/services/organisation-staff.service.ts` · **Migration:** `0013_verifier_organisations.sql`
**Tests:** `backend/test/verifier-portal.test.ts`

## 1. Purpose

What the verifier portal needs before it can ask for credentials: who the organisation is (its profile) and
who may act for it (its staff). Verification sessions (`/api/v1/verifications`) are not built yet and answer
`501`.

## 2. Access

| Rule         | Detail                                                                                                                                   |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Login        | `POST /api/v1/auth/login` with `"portal": "verifier"` ([issuer-staff-authentication.md](../security/issuer-staff-authentication.md))     |
| Token        | Audience `univault-verifier-portal`. A token of the issuer portal gets `401 INVALID_TOKEN`, also one of the same person                  |
| Account      | Active, with a verifier role, in an organisation with the `verifies` capability; read from the database with every request               |
| Organisation | **Always the signed-in staff member's own.** No path, query or body names one; an `organisationId` in a body is an unknown field (`400`) |
| Caching      | `Cache-Control: no-store`                                                                                                                |

| Endpoint                  | verifier_officer | verifier_admin |
| ------------------------- | ---------------- | -------------- |
| `GET /verifier/profile`   | ✅               | ✅             |
| `PATCH /verifier/profile` | ❌ (403)         | ✅             |
| `GET /verifier/staff`     | ❌ (403)         | ✅             |

## 3. `GET /api/v1/verifier/profile`

```json
{
  "profile": {
    "organisation": { "id": "agency-a", "name": "Lanka Talent Bridge Recruitment (Demo)" },
    "displayName": "Lanka Talent Bridge (Demo)",
    "website": "https://lanka-talent-bridge.example/",
    "host": "lanka-talent-bridge.example",
    "description": "Recruitment agency. Checks where a candidate works before an interview.",
    "updatedAt": "2026-12-01T07:30:00.000Z"
  }
}
```

- `displayName`, `website` and `description` are how the organisation presents itself to holders. They are
  **not checked by anybody**: a wallet must not show them as a verified identity.
- `host` is the host of `website` (both `null` without one).
- Until somebody saves a profile, `displayName` is the organisation's name and `updatedAt` is `null`.
- The profile is separate from the issuer side: `organisation.name` is what wallets read in the issuer
  metadata, and `PATCH` cannot change it.

## 4. `PATCH /api/v1/verifier/profile`

Administrators only. Only the fields given are changed; `null` removes a website or a description.

```json
{
  "displayName": "Talent Bridge",
  "website": "https://talent-bridge.example/lk",
  "description": null
}
```

| Field         | Rule                                                                                                                                                                                      |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `displayName` | 2–120 characters after trimming                                                                                                                                                           |
| `website`     | `https://` + a host name (no IP address, no `localhost`), optional path; no port, user name, query or fragment; at most 200 characters; or `null`. Stored as normalised (lower-case host) |
| `description` | 1–500 characters after trimming, or `null`                                                                                                                                                |
| Texts         | No control characters, line breaks or bidirectional overrides (they could change how the wallet's screen reads). ZWJ and ZWNJ are allowed: Sinhala needs them                             |
| Body          | At least one field; an unknown field is refused                                                                                                                                           |

Answer `200` with the whole profile. Logged: organisation id, staff id and the **names** of the fields.

## 5. `GET /api/v1/verifier/staff`

Administrators only, read-only: the staff of the own organisation **with a verifier role**, by email.

```json
{
  "staff": [
    {
      "id": "c27af500-…",
      "email": "officer@lanka-talent-bridge.example",
      "displayName": "Lanka Talent Bridge Recruitment (Demo) Officer",
      "role": "verifier_officer",
      "isActive": true,
      "lastLoginAt": "2026-12-01T07:30:00.000Z",
      "lockedUntil": null
    }
  ]
}
```

In an organisation that issues and verifies, `GET /staff` (issuer portal) and this list show different
people, each with the role of that portal. `lastLoginAt` and `lockedUntil` belong to the account, so they
are the same in both. `lockedUntil` is set only while the account is locked.

## 6. Errors

| Situation                                                                                                 | Status | Code               |
| --------------------------------------------------------------------------------------------------------- | ------ | ------------------ |
| No token                                                                                                  | 401    | `UNAUTHENTICATED`  |
| Token of the issuer portal, or forged; account disabled; verifier role or `verifies` capability withdrawn | 401    | `INVALID_TOKEN`    |
| Token expired                                                                                             | 401    | `TOKEN_EXPIRED`    |
| Officer on an administrator's endpoint                                                                    | 403    | `FORBIDDEN`        |
| Body refused                                                                                              | 400    | `VALIDATION_ERROR` |
| No database connected                                                                                     | 503    | `AUTH_UNAVAILABLE` |

## 7. Limitations

- **Last write wins:** a profile has no version (unlike a holder record, Decision 035). Two administrators who
  save at the same time do not notice.
- No history of profile changes (one log line each).
- Staff cannot be created, changed or disabled through the API, as in the issuer portal (backlog).
- No logo yet: whether a wallet loads one from the verifier's server (which would tell the verifier about the
  holder) or gets it embedded must be decided first.
- Nobody checks that the website belongs to the organisation.
