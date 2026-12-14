# Verifier API

**Sprint:** S3 · **Requirements:** FR-VER-01, NFR-06, NFR-08 · **Decision:**
[037](../dev-log/decisions.md#decision-037-one-organisations-table-with-capabilities-and-a-role-per-portal)
**Code:** `backend/src/routes/verifier.routes.ts`, `backend/src/services/verifier-profile.service.ts`,
`backend/src/services/organisation-staff.service.ts`, `backend/src/services/templates.service.ts` · **Migrations:** `0013_verifier_organisations.sql`, `0014_verifier_identity.sql`, `0015_organisation_templates.sql`, `0016_organisation_template_events.sql`
**Tests:** `backend/test/verifier-portal.test.ts`, `verifier-identity.test.ts`, `verifier-templates.test.ts`

## 1. Purpose

What the verifier portal needs before it can ask for credentials: who the organisation is (its profile), who may act
for it (its staff) and what it may ask for (its request templates). Verification sessions: [verification-sessions-api.md](verification-sessions-api.md).

## 2. Access

| Rule         | Detail                                                                                                                                   |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Login        | `POST /api/v1/auth/login` with `"portal": "verifier"` ([issuer-staff-authentication.md](../security/issuer-staff-authentication.md))     |
| Token        | Audience `univault-verifier-portal`. A token of the issuer portal gets `401 INVALID_TOKEN`, also one of the same person                  |
| Account      | Active, with a verifier role, in an organisation with the `verifies` capability; read from the database with every request               |
| Organisation | **Always the signed-in staff member's own.** No path, query or body names one; an `organisationId` in a body is an unknown field (`400`) |
| Caching      | `Cache-Control: no-store`                                                                                                                |

| Endpoint                                      | verifier_officer | verifier_admin |
| --------------------------------------------- | ---------------- | -------------- |
| `GET /verifier/profile`                       | ✅               | ✅             |
| `GET /verifier/profile/history`               | ✅               | ✅             |
| `GET /verifier/keys`                          | ✅               | ✅             |
| `PATCH /verifier/profile`                     | ❌ (403)         | ✅             |
| `POST /verifier/keys`                         | ❌ (403)         | ✅             |
| `GET /verifier/staff`                         | ❌ (403)         | ✅             |
| `GET /verifier/templates`                     | ✅               | ✅             |
| `PATCH /verifier/templates/:id`               | ❌ (403)         | ✅             |
| `POST /verifier/sessions`                     | ✅               | ✅             |
| `GET /verifier/sessions/:id`, `POST …/cancel` | ✅               | ✅             |
| `GET /verifier/events`                        | ❌ (403)         | ✅             |

What wallets read (no login) is in [verifier-identity.md](../security/verifier-identity.md) §5.

## 3. `GET /api/v1/verifier/profile`

```json
{
  "profile": {
    "organisation": { "id": "agency-a", "name": "Lanka Talent Bridge Recruitment (Demo)" },
    "verifierId": "http://localhost:4000/api/v1/verifiers/agency-a",
    "displayName": "Lanka Talent Bridge (Demo)",
    "displayNameSi": "ලංකා ටැලන්ට් බ්‍රිජ් (ආදර්ශන)",
    "legalName": "Lanka Talent Bridge Recruitment (Private) Limited (Demo)",
    "businessRegistrationNo": "PV DEMO-0101",
    "website": "https://lanka-talent-bridge.example/",
    "host": "lanka-talent-bridge.example",
    "privacyPolicyUrl": "https://lanka-talent-bridge.example/privacy",
    "purpose": "To check where you work before a job interview.",
    "contactEmail": "verify@lanka-talent-bridge.example",
    "verificationStatus": "verified",
    "verifiedAt": "2026-12-01T07:30:00.000Z",
    "updatedAt": "2026-12-01T07:30:00.000Z"
  }
}
```

- `businessRegistrationNo` and `contactEmail` are for UniVault: never published.
- Until somebody saves a profile, `displayName` and `legalName` are the organisation's name and `updatedAt` is `null`.
- `organisation.name` is what wallets read about the **issuer**; `PATCH` cannot change it.

## 4. Changing it

### 4.1 `PATCH /api/v1/verifier/profile`

Administrators only. Only the fields given are changed; `null` removes an optional one. Answer `200` with the whole profile.

| Field                           | Rule                                                                                                                                                                                    |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `displayName` ◆                 | 2–120 characters; required (cannot be `null`)                                                                                                                                           |
| `displayNameSi` ◆               | 2–120 characters with Sinhala script, or `null`                                                                                                                                         |
| `legalName` ◆                   | 2–200 characters; required                                                                                                                                                              |
| `businessRegistrationNo`        | 2–40 letters, digits, spaces and `/ . -`, or `null`                                                                                                                                     |
| `website` ◆, `privacyPolicyUrl` | `https://` + a host name (no IP address, no `localhost`), optional path; no port, user name, query or fragment; at most 200 characters; or `null`                                       |
| `purpose`                       | 2–200 characters, or `null`                                                                                                                                                             |
| `contactEmail`                  | An email address of at most 254 characters, or `null`                                                                                                                                   |
| Texts                           | Trimmed. No `<` or `>`, control characters, line breaks or bidirectional overrides. ZWJ and ZWNJ are allowed: Sinhala needs them                                                        |
| Names (◆ the three names)       | No mixed alphabets: Latin with Cyrillic, Greek or any other script is refused; Latin, Sinhala and Tamil may be combined ([verifier-identity.md](../security/verifier-identity.md) §1.1) |
| Body                            | At least one field; unknown fields are refused (also `verificationStatus` and `verifiedAt`)                                                                                             |

**◆ A change of one of these sets `verificationStatus` to `unverified`** (the same value is no change). Logged: organisation id, staff id, field **names**.

A name that mixes alphabets is `400 VALIDATION_ERROR` with `details: [{ "path": "displayName", "message": "must not mix alphabets (for example Latin with Cyrillic or Greek); Sinhala and Tamil may be used with Latin", "code": "custom" }]`
(the message is `MIXED_SCRIPTS_MESSAGE` of `@univault/claims-validation`; the verifier portal recognises it and shows its own words on the field).

### 4.2 `GET /api/v1/verifier/profile/history`

```json
{
  "history": [
    { "type": "unverified", "at": "2026-12-01T09:00:00.001Z" },
    {
      "type": "changed",
      "fields": ["displayName"],
      "staffName": "…",
      "at": "2026-12-01T09:00:00.000Z"
    },
    { "type": "verified", "at": "2026-12-01T07:30:00.000Z" }
  ]
}
```

Newest first, at most 50. Field names only, never a value; not who verified.

### 4.3 `GET /api/v1/verifier/keys` and `POST /api/v1/verifier/keys`

```json
{
  "verifierId": "http://localhost:4000/api/v1/verifiers/agency-a",
  "metadataUri": "http://localhost:4000/.well-known/univault-verifier/api/v1/verifiers/agency-a",
  "keys": [{ "kid": "…", "alg": "ES256", "status": "active", "createdAt": "…", "retiredAt": null }]
}
```

`POST` (administrators) creates a key and retires the active one: `201 { kid, alg, createdAt, retiredKid }`. From then on requests signed with the old key are refused by wallets. Env mode: `409
KEY_ROTATION_UNSUPPORTED_IN_ENV_MODE`; no passphrase: `503 KEY_PASSPHRASE_NOT_CONFIGURED`. Never key material.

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

## 6. Request templates (Decision 040)

What they are: [templates.md](../verification/templates.md). They are code: only `enabled` can be changed.

### 6.1 `GET /api/v1/verifier/templates`

Every built-in template in its newest version, also those that are not enabled.

```json
{
  "templates": [
    {
      "id": "age-verification",
      "version": 1,
      "name": { "en": "Age verification (18+)", "si": "…" },
      "purpose": {
        "en": "To check that a person is 18 or older, without the date of birth.",
        "si": "…"
      },
      "holderPurpose": { "en": "Confirm you are 18 or older", "si": "…" },
      "credentialTypes": [
        { "vct": "urn:univault:vct:KYCCredential:1", "name": { "en": "KYC credential", "si": "…" } }
      ],
      "attributes": [
        {
          "path": ["age_over_18"],
          "label": { "en": "Over 18", "si": "…" },
          "required": true,
          "reason": {
            "en": "The only thing that has to be known: 18 or older, yes or no.",
            "si": "…"
          }
        }
      ],
      "acceptedIssuers": "any",
      "dcql": {
        "credentials": [
          {
            "id": "age-verification",
            "format": "dc+sd-jwt",
            "meta": { "vct_values": ["urn:univault:vct:KYCCredential:1"] },
            "claims": [{ "path": ["age_over_18"] }]
          }
        ]
      },
      "enabled": true,
      "updatedAt": "2026-12-01T09:00:00.000Z",
      "history": [{ "enabled": true, "staffName": null, "at": "2026-12-01T09:00:00.000Z" }]
    }
  ]
}
```

- `label` and the type's `name` come from the schema files. `issuerLabel` is there only where the issuer is part of the answer.
- `required: false` = an optional claim (Decision 047; today only `nationality` of `kyc-verification` v2, at most 3 per template): its `dcql` has an `id` on every claim and one `claim_sets` entry per combination of optional claims, the largest first
  ([templates.md](../verification/templates.md) §3.2). A template without optional claims has neither (as in the example).
- `history`: the five newest changes, newest first; `staffName` is `null` for the seed. Never an email address.
- `updatedAt` is `null` until somebody has decided. No row = not enabled.

### 6.2 `PATCH /api/v1/verifier/templates/:templateId`

`{ "enabled": true }` (administrators; nothing else in the body). Answer `200 { "template": { … } }`. Saying it again, or disabling what was never enabled, changes nothing and is no history entry; who decided first stays. The state and its entry (`organisation_template_events`) are stored in one transaction. Logged: organisation id, staff id, template id and version, `enabled`.

### 6.3 For the verification request

`assertTemplateEnabled(organisationId, templateId)` (`templates.service.ts`) returns the newest version, or throws `404 TEMPLATE_NOT_FOUND` / `403 TEMPLATE_NOT_ENABLED` (also when the organisation may not verify any more).

## 6a. `GET /api/v1/verifier/events` (Decision 062)

The organisation's verification events (`verification_events`, migration 0024), newest first, for audit and for the
analytics screens of Sprint 4. **Administrators only** (`verifier_admin`; officers 403). The organisation comes from the
token; there is no organisation parameter. Field meanings: [docs/analytics/verification-events.md](../analytics/verification-events.md) §3.

**Query** (all optional; anything else → 400 `VALIDATION_ERROR`):

| Parameter | Value                                                                                                               |
| --------- | ------------------------------------------------------------------------------------------------------------------- |
| `from`    | ISO 8601 instant with an offset, inclusive                                                                          |
| `to`      | ISO 8601 instant with an offset, inclusive; `from` after `to` → 400                                                 |
| `type`    | comma-separated event types (`session_created`, …, `result_viewed`)                                                 |
| `outcome` | comma-separated outcomes (`accepted`, `rejected`, `declined`, `expired`, `cancelled`, `refused`)                    |
| `limit`   | 1–100, default 50                                                                                                   |
| `cursor`  | `nextCursor` of the previous page (base64url of `{"v":1,"s":<position>}`, read strictly; else 400 `INVALID_CURSOR`) |

**Answer** `200`, `Cache-Control: no-store`, rate limited like the status endpoint (`VERIFIER_STATUS_RATE_LIMIT_MAX` per staff member):

```json
{
  "events": [
    {
      "id": "7b1c…",
      "occurredAt": "2026-12-04T05:12:09.990Z",
      "type": "rejected",
      "sessionId": "8bfe66a8-…",
      "templateId": "employment-verification",
      "templateVersion": 1,
      "credentialType": "urn:univault:vct:EmploymentCredential:1",
      "issuerOrgId": "employer-a",
      "outcome": "rejected",
      "reasonCodes": ["credential_superseded"],
      "statusResult": "superseded",
      "statusAgeSeconds": 0,
      "timings": {
        "fetchAfterCreateMs": 27653,
        "responseAfterFetchMs": 40864,
        "verificationDurationMs": 7
      },
      "requestFetchCount": 1,
      "device": null
    }
  ],
  "nextCursor": "eyJ2IjoxLCJzIjo0MX0",
  "serverTime": "2026-12-04T05:20:00.000Z"
}
```

- **Never in the answer:** the network hint, the chain position and hashes, staff ids, and anything the table does not
  hold (claims, tokens, nonces, state, handles, credential ids, addresses, User-Agents). A test checks the keys.
- **Not filtered by officer:** the events are the organisation's; refusals that named no session are on the platform
  chain and are not listed for any organisation.
- `device` is `{ platform, walletVersion }` for events caused by a wallet request (fetch, answer, decline, refusal), else null.

## 6b. Flagged activity (Decision 089)

Verification events whose **latest** activity check (the `anomaly_scored` event with the highest chain position for the event,
Decision 083) is `suspicious`, for human review. **Both roles**: an administrator sees the organisation's flags (its own chain, never
the platform chain); an officer only those of events of sessions they started (Decision 045); an event without a session (a refused
answer) is the administrators' only. Outside the scope = the same `404 FLAGGED_EVENT_NOT_FOUND` as an unknown or unflagged id.
`Cache-Control: no-store`; the two GETs are rate limited like the status endpoint.

### 6b.1 `GET /api/v1/verifier/flagged-events`

| Parameter | Value                                                                                                                               |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `from`    | ISO 8601 instant with an offset, inclusive (on the event's `occurredAt`)                                                            |
| `to`      | ISO 8601 instant with an offset, inclusive; `from` after `to` → 400                                                                 |
| `type`    | comma-separated event types (`session_created`, `verified`, `rejected`, `submission_refused`, …); `anomaly_scored` → 400            |
| `review`  | `new` (no review) \| `reviewed_legitimate` \| `reviewed_concern` (the latest review's decision)                                     |
| `limit`   | 1–100, default 25                                                                                                                   |
| `cursor`  | `nextCursor` of the previous page (base64url of `{"v":1,"o":"<occurredAt>","i":"<id>"}`, canonical only; else 400 `INVALID_CURSOR`) |

Newest first by `occurredAt`, then id. Anything else → 400 `VALIDATION_ERROR`.

```json
{
  "items": [
    {
      "id": "0b6f…",
      "occurredAt": "2026-12-11T16:44:00.000Z",
      "type": "session_created",
      "sessionId": "5eed4157-0000-4000-8000-000000000035",
      "reference": "5eed4157",
      "templateId": "employment-verification",
      "templateName": { "en": "Employment verification", "si": "රැකියා සත්‍යාපනය" },
      "templateVersion": 1,
      "credentialType": null,
      "score": 0.9311,
      "threshold": 0.6421,
      "modelVersion": "iforest-v1",
      "reasons": ["org_sessions_1h", "org_seconds_since_last_session", "hour_of_day"],
      "scoredAt": "2026-12-11T16:44:02.000Z",
      "review": {
        "state": "new",
        "category": null,
        "reviewedBy": null,
        "reviewedAt": null,
        "count": 0
      }
    }
  ],
  "nextCursor": null,
  "serverTime": "2026-12-14T05:20:00.000Z"
}
```

- `reasons` are request FIELD names (approximate, Decision 080): the portal words them, holder-related ones as one generic sentence
  (Decision 088). `review.reviewedBy` is a display name, never a staff id; `count` is the number of reviews kept.
- **Never in the answer:** the network hint, the credential activity counts, hashes, chain positions, staff or organisation ids,
  claims, free text. `backend/test/flagged-events.test.ts` checks the keys.

### 6b.2 `GET /api/v1/verifier/flagged-events/summary`

`{ "newCount": 5 }`: flags in the caller's scope without a review (the portal's menu count).

### 6b.3 `POST /api/v1/verifier/flagged-events/:eventId/review`

Body (strict): `{ "decision": "legitimate" | "concern", "category": … }`. Categories: `known_busy_period`, `staff_testing`,
`system_issue`, `other` with `legitimate`; `suspected_misuse`, `system_issue`, `other` with `concern`. Another category, another
member or free text → 400 `VALIDATION_ERROR` (nothing written). The review is appended to `flagged_event_reviews` (migration 0030,
append-only; the latest is shown, the earlier ones are kept) and logged (event id, organisation id, staff id, decision, category).
Answer `200`: the flag as now shown (§6b.1 item). An administrator may review any flag of the organisation, an officer only flags in
their scope; otherwise `404 FLAGGED_EVENT_NOT_FOUND`.

## 7. Errors

| Situation                                                                                                 | Status | Code                      |
| --------------------------------------------------------------------------------------------------------- | ------ | ------------------------- |
| No token                                                                                                  | 401    | `UNAUTHENTICATED`         |
| Token of the issuer portal, or forged; account disabled; verifier role or `verifies` capability withdrawn | 401    | `INVALID_TOKEN`           |
| Token expired                                                                                             | 401    | `TOKEN_EXPIRED`           |
| Officer on an administrator's endpoint                                                                    | 403    | `FORBIDDEN`               |
| Body refused                                                                                              | 400    | `VALIDATION_ERROR`        |
| Events or flagged-events cursor not valid                                                                 | 400    | `INVALID_CURSOR`          |
| Flagged event unknown, not flagged, or outside the caller's scope                                         | 404    | `FLAGGED_EVENT_NOT_FOUND` |
| Unknown template                                                                                          | 404    | `TEMPLATE_NOT_FOUND`      |
| Template not enabled (verification requests)                                                              | 403    | `TEMPLATE_NOT_ENABLED`    |
| No database connected                                                                                     | 503    | `AUTH_UNAVAILABLE`        |

## 8. Limitations

- **Last write wins:** a profile has no version (unlike a holder record, Decision 035). Two administrators who
  save at the same time do not notice.
- Staff cannot be created, changed or disabled through the API, as in the issuer portal (backlog).
- No logo yet: whether a wallet loads one from the verifier's server (which would tell the verifier about the
  holder) or gets it embedded must be decided first.
- Software does not check that the website belongs to the organisation, or the registration number: the operator who verifies does.
- UniVault does not approve which templates an organisation enables.
