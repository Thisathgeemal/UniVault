# Verification Sessions API

**Sprint:** S3 · **Requirements:** FR-VER-01, FR-VER-02, NFR-01, NFR-06, NFR-08 · **Decisions:**
[041](../dev-log/decisions.md#decision-041-verification-requests-by-reference-signed-with-a-verifier-attestation),
[042](../dev-log/decisions.md#decision-042-verifier-session-updates-use-short-polling),
[043](../dev-log/decisions.md#decision-043-disclosed-attributes-are-stored-only-for-accepted-results-for-a-limited-retention-period),
[044](../dev-log/decisions.md#decision-044-over-disclosure-fails-policy),
[045](../dev-log/decisions.md#decision-045-officers-see-only-their-own-verification-sessions)
**Code:** `backend/src/services/verification-sessions.service.ts`, `verification-session-lifecycle.ts` (THE transitions), `presentation-verification.ts` (THE check of a presentation), `verification-results.service.ts`, `request-object.ts`; `backend/src/routes/verifier.routes.ts` (staff), `verifications.routes.ts` (wallets); `verifier-portal/src/pages/VerifyPage.tsx`, `src/verify/`; wallet `src/verifier/verification-request.ts` (`sendDecline()`)
**Migrations:** `0017_verification_sessions.sql`, `0018_verification_session_lifecycle.sql`, `0019_verification_results.sql`, `0020_verification_history_indexes.sql`, `0021_verification_disclosures_encrypted.sql`, `0023_verification_status_evidence.sql` · **Tests:** `backend/test/verification-sessions.test.ts`, `verification-session-lifecycle.test.ts`, `presentation-verification.test.ts`, `verification-results.test.ts`, `verification-history.test.ts`, `wallet-verifier.test.ts`, `verifier-identity.test.ts`, `verifier-portal/test/verify.test.tsx`, `verifier-portal/e2e/verify.spec.ts`; **conformance (one file for the whole audit): `backend/test/verification-session-conformance.test.ts`**; the answer and the result: `backend/test/verification-response-limits.test.ts` (§4.3, items a–j), `backend/test/verification-data-encryption.test.ts` (§3.1, §5)
**Evidence:** `scripts/evidence/s3-verification-request.ps1`, `scripts/evidence/s3-decode-request.mjs` ([s3-session-api-guide.md](../dev-log/evidence/s3-session-api-guide.md))

OpenID4VP 1.0 (Final, 9 July 2025), cross-device flow: the request is passed as a QR code (§5.7), by reference (`request_uri`, RFC 9101) and signed; the answer comes by `direct_post` (§8.2). A presentation is **checked in the request that brings it**
(`verifyPresentationForSession()`, [presentation-verification.md](../verification/presentation-verification.md)): `response_received`, then `verified` or `rejected`; the result is at `GET /verifier/sessions/:id/result` (§3.1). The development-only simulate-outcome route is
gone (removed 2 Dec 2026).

## 0. Endpoint mapping

The Jira tasks use shorter names. The real paths are not renamed (the portal, the wallet, the tests and the QR codes already in circulation use them):

| Jira name                          | Real path                                                                                  | Who                                      | Section |
| ---------------------------------- | ------------------------------------------------------------------------------------------ | ---------------------------------------- | ------- |
| `POST /verifications`              | `POST /api/v1/verifier/sessions`                                                           | Verifier staff (Bearer, verifier portal) | §3      |
| `GET /verifications/:id/request`   | `GET /api/v1/verifications/<handle>/request` (the `request_uri`)                           | Wallets, no login                        | §4.1    |
| `POST /verifications/:id/response` | `POST /api/v1/verifications/<handle>/response` (the `response_uri`, OpenID4VP direct_post) | Wallets, no login                        | §4.3    |
| `GET /verifications/:id/result`    | `GET /api/v1/verifier/sessions/:sessionId/result` (by the session id, not the handle)      | Verifier staff (Bearer, verifier portal) | §3.1    |

**`:id` is not the session id.** The wallet's address holds the **handle**, a separate 256-bit secret; the session id (what staff and logs see) opens nothing at the wallet endpoints (a session id there is a malformed handle: `400`).

### 0.1 Identifiers

| Value                      | Made by                                        | Bits                        | Stored as                                 | Unique (DB)                                    |
| -------------------------- | ---------------------------------------------- | --------------------------- | ----------------------------------------- | ---------------------------------------------- |
| Session id                 | `gen_random_uuid()` (PostgreSQL, CSPRNG)       | 122 random (UUID version 4) | Primary key                               | Primary key                                    |
| Handle (in both addresses) | `randomBytes(32)` (`secret()`, Node.js CSPRNG) | 256                         | SHA-256 hash only (`request_handle_hash`) | `UNIQUE`, CHECK 43 Base64URL characters (0017) |
| `state`                    | `randomBytes(32)`, at creation                 | 256                         | As issued (compared in constant time)     | `UNIQUE`, CHECK (0017)                         |
| `nonce`                    | `randomBytes(32)`, at **every fetch**          | 256                         | SHA-256 hash of the newest only           | `UNIQUE`, CHECK (0017)                         |

**The session id is a label, not a secret (Decision 051).** It has 122 random bits, not 128: it is an identifier, not a credential. Every use needs a verifier-portal login and is limited to the organisation (Decision 045; outside it the same 404 as an unknown id), and it is not in the QR code or any wallet address. What must be unguessable, the handle, has 256 bits.
1,000 sessions are checked for distinct values of all four, with the right length and alphabet (conformance test).

## 1. Flow

```mermaid
sequenceDiagram
    autonumber
    actor S as Staff
    participant P as Verifier portal
    participant B as Backend
    actor H as Holder
    participant W as Wallet
    S->>P: choose a template, Start
    P->>B: POST /verifier/sessions { templateId }
    B->>B: assertTemplateEnabled, keys there?
    B-->>P: sessionId, qrContent, expiresAt, serverTime
    P->>P: draw the QR code (locally)
    loop every 2–3 s while not final
        P->>B: GET /verifier/sessions/:id/status?sinceVersion=N
        B-->>P: 204 (unchanged) or state, version, times, outcome
    end
    H->>W: scan: openid4vp://?client_id=…&request_uri=…
    W->>B: GET request_uri
    B->>B: open? new nonce, sign with the verifier key,<br/>platform attests that key
    B-->>W: request object (JWS); pending → request_retrieved
    W->>B: GET /.well-known/univault-platform
    W->>W: check attestation, signature, client_id, query
    alt the holder shares
        W->>B: POST response_uri vp_token, state
        B->>B: → response_received; verifyPresentationForSession()<br/>→ verified | rejected, result stored
        B-->>W: 200 { univault_outcome: accepted | rejected }
    else the holder declines
        W->>B: POST response_uri error=access_denied, state
        B-->>W: 200 {}; → declined
    end
```

## 2. Lifecycle (Decision 042)

```mermaid
stateDiagram-v2
    [*] --> pending: POST /verifier/sessions
    pending --> request_retrieved: wallet GETs request_uri (first time)
    request_retrieved --> response_received: wallet POSTs vp_token
    request_retrieved --> declined: wallet POSTs error (access_denied, …)
    response_received --> verified: verifyPresentationForSession(): all five checks passed
    response_received --> rejected: verifyPresentationForSession(): first failure's reason
    pending --> expired: first read or write at or after expires_at
    request_retrieved --> expired
    response_received --> expired
    pending --> cancelled: POST …/cancel
    request_retrieved --> cancelled
    response_received --> cancelled
    verified --> [*]
    rejected --> [*]
    declined --> [*]
    expired --> [*]
    cancelled --> [*]
```

| State               | Meaning                                                 | Final | Set by                                                |
| ------------------- | ------------------------------------------------------- | ----- | ----------------------------------------------------- |
| `pending`           | The QR code is shown                                    |       | creation                                              |
| `request_retrieved` | A wallet has the request (first fetch)                  |       | `GET request_uri`                                     |
| `response_received` | A presentation came and is being checked                |       | `POST response_uri` with `vp_token`                   |
| `verified`          | The presentation was checked and accepted               | Yes   | `verifyPresentationForSession()`, in the same request |
| `rejected`          | The presentation was checked and refused (`reasonCode`) | Yes   | as above (`reasonCode` = the first failed check's)    |
| `declined`          | The wallet answered with an error (`reasonCode`)        | Yes   | `POST response_uri` with `error`                      |
| `expired`           | Not final at `expires_at` (inclusive); ended at its end | Yes   | lazily: the first read or write after the end         |
| `cancelled`         | By staff                                                | Yes   | `POST /verifier/sessions/:id/cancel`                  |

- **One module, one table:** `verification-session-lifecycle.ts` (`TRANSITIONS`). Every transition is a conditional `UPDATE … WHERE id = $1 AND status IN (<allowed from>)` in a transaction that locks the row: of two concurrent answers exactly one wins, the other is
  refused (typed result, never an exception). A database trigger refuses any update of a final session.
- **`version`** starts at 1 and goes up by one with every change of state (a second or third fetch of the request changes only the nonce: no version). `completedAt` is set by every final state (`expired`: `expiresAt`).
- **Lazy expiry** (no scheduler in the backend, so no sweep): the status, the session, the list, a cancel, a fetch of the request and an answer first move what is over to `expired`. **Changed from Decision 041**, where `expired` was computed and never
  stored: a stored expiry changes `version`, so a poll with `sinceVersion` sees it.
- **`response_received` is short-lived:** the answer is committed, checked outside that transaction (the lookups use the database; PGlite has one connection), then ended in a second transaction with its result. A cancellation in between wins
  (the result is then not kept); a poll may see `response_received` for that moment.
- **`outcome_reason_code`:** a short fixed code (`^[a-z][a-z0-9_]{1,39}$`, CHECK) for `verified`, `rejected` and `declined` only. Of a rejection: the first failed check's reason
  ([presentation-verification.md](../verification/presentation-verification.md) §4). Of a wallet's error: the code if it is one of OpenID4VP 1.0 §8.5 (`access_denied`, `invalid_request`, `invalid_scope`, `invalid_client`,
  `vp_formats_not_supported`, `invalid_request_uri_method`, `invalid_transaction_data`, `wallet_unavailable`), else `wallet_error`. Never the wallet's `error_description`.
- **History:** `verification_session_events` (append-only): session, organisation, from, to, reason code, time. Creation is an entry with `from` = null.

## 3. For staff (verifier portal)

Login for the verifier portal ([verifier-api.md](verifier-api.md) section 2), audience `univault-verifier-portal` (an issuer portal token is 401); administrators and officers; `Cache-Control: no-store` on every answer.

**Scope (Decision 045):** a `verifier_admin` sees every session of the organisation; a `verifier_officer` only the sessions they started. It applies to EVERY endpoint below (the lists, the history, a session, its status, result and events, cancel): a session
outside it, of another organisation or of a colleague, is **the same 404 as an unknown one, never 403**. One rule in the code: `visibleTo()` (`verification-sessions.service.ts`).

| Endpoint                                       | Answer                                                                                                          |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `POST /verifier/sessions`                      | `{ "templateId": "…" }` (nothing else) → `201` with the session and, **only here**, `qrContent`; refusals below |
| `GET /verifier/sessions?status=active\|recent` | `{ sessions: [...] }`: `active` (default) = not final, newest first; `recent` = final in the last 24 h; ≤ 50    |
| `GET /verifier/sessions/:id`                   | The session (as at creation, without `qrContent`), for the QR page                                              |
| `GET /verifier/sessions/:id/status`            | The waiting screen's view; `?sinceVersion=N` → **`204 No Content`** while the version is still N                |
| `GET /verifier/sessions/:id/result`            | The checked presentation (§3.1); `409 VERIFICATION_RESULT_NOT_AVAILABLE` until there is one                     |
| `GET /verifier/sessions/history`               | Final sessions, newest first; filters and a cursor (§3.2); rate limited per staff member                        |
| `GET /verifier/sessions/:id/events`            | The session's status changes, oldest first (§3.3); rate limited per staff member                                |
| `POST /verifier/sessions/:id/cancel`           | The session; only while not final, else `409 VERIFICATION_SESSION_NOT_ACTIVE` with `details.status`             |

**Session** (create, get, cancel):

```json
{
  "sessionId": "1c2602a2-baf8-494f-83cb-a6a3f49baa1c",
  "templateId": "employment-verification",
  "templateVersion": 1,
  "status": "pending",
  "version": 1,
  "createdAt": "2026-12-02T08:00:00.400Z",
  "expiresAt": "2026-12-02T08:05:00.000Z",
  "requestRetrievedAt": null,
  "responseReceivedAt": null,
  "completedAt": null,
  "serverTime": "2026-12-02T08:00:00.400Z",
  "qrContent": "openid4vp://?client_id=verifier_attestation%3Ahttps%3A%2F%2F…%2Fverifiers%2Fagency-a&request_uri=https%3A%2F%2F…%2Fverifications%2F<handle>%2Frequest"
}
```

- `qrContent`: the scheme `openid4vp://` (§13.1.2), `client_id` and `request_uri`, URL-encoded. No `request_uri_method`: the wallet uses GET (§5.1). `post` (§5.10) would let the wallet send a `wallet_nonce`; future work.
- A missing key of the verifier or the platform is `503 ISSUER_KEY_UNAVAILABLE` at creation, not on the holder's phone.

**Status** (`GET /verifier/sessions/:id/status`):

```json
{
  "id": "1c2602a2-baf8-494f-83cb-a6a3f49baa1c",
  "state": "declined",
  "version": 3,
  "templateId": "employment-verification",
  "templateName": { "en": "Employment verification", "si": "රැකියා සත්‍යාපනය" },
  "createdAt": "2026-12-02T08:00:00.400Z",
  "expiresAt": "2026-12-02T08:05:00.000Z",
  "serverTime": "2026-12-02T08:00:42.000Z",
  "requestRetrievedAt": "2026-12-02T08:00:10.400Z",
  "responseReceivedAt": null,
  "completedAt": "2026-12-02T08:00:41.900Z",
  "outcome": { "result": "declined", "reasonCode": "access_denied" }
}
```

- `outcome` is `{ result: "verified" | "rejected" | "declined", reasonCode }` for those three states, else `null` (the state says `expired` or `cancelled`). `state` here is the lifecycle state, not OpenID4VP's `state` parameter (which is never returned).
- **`?sinceVersion=N`** (a positive whole number, else 400): `204` with no body when the session's version is N **after** its lazy expiry, so an expiry is noticed by the poll itself. The portal polls with the last version it has.
- **Rate limit:** `VERIFIER_STATUS_RATE_LIMIT_MAX` (120) per staff member and minute → `429 RATE_LIMITED`.

**List** (`GET /verifier/sessions?status=…`): `{ sessions: [...], serverTime }` (the portal counts each row's time left on the server's clock). Each item: `id`, `state`, `version`, `templateId`, `templateName`, `createdBy` (the staff member's display name only), `createdAt`, `expiresAt`, `completedAt`. Another filter: 400.

**Creation refusals** (`POST /verifier/sessions`; nothing is created by any of them):

| Case                                                                                                                          | Answer                                                                                             |
| ----------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| No token / an expired one / an **issuer-portal** token (another audience)                                                     | `401 UNAUTHENTICATED` / `401 TOKEN_EXPIRED` / `401 INVALID_TOKEN`                                  |
| The organisation may no longer verify (`can_verify` false), the account disabled                                              | `401 INVALID_TOKEN` (`requireAuth` reloads the staff member and the organisation on every request) |
| Body not exactly `{ templateId: string(1–60) }` (missing, a number, extra members such as `organisationId`, `nonce`, `state`) | `400 VALIDATION_ERROR`                                                                             |
| An unknown template                                                                                                           | `404 TEMPLATE_NOT_FOUND`                                                                           |
| A template not enabled for the organisation                                                                                   | `403 TEMPLATE_NOT_ENABLED`                                                                         |
| No active key of the verifier or the platform                                                                                 | `503 ISSUER_KEY_UNAVAILABLE`, at once (not at the holder's phone)                                  |

Both roles may create (`verifier_admin`, `verifier_officer`). **Double submission:** the portal disables "Start verification" (and shows "Starting…", `aria-busy`) while the creation is on its way (`verifier-portal/test/verify.test.tsx`, "double submission"). There is no
`Idempotency-Key`: the backend has no idempotency middleware to reuse, a second session costs nothing (it expires unused in 5 minutes) and shows nobody's data, so it was not added (audit of 3 Dec 2026).

### 3.1 `GET /verifier/sessions/:id/result` (Decision 043)

The result of a checked presentation, for a session that is `verified` or `rejected`:

```json
{
  "sessionId": "1c2602a2-baf8-494f-83cb-a6a3f49baa1c",
  "outcome": "accepted",
  "reasonCode": null,
  "checks": [
    {
      "id": "issuer_signature",
      "status": "passed",
      "reasonCode": null,
      "subChecks": [{ "id": "algorithm", "status": "passed", "reasonCode": null }, "…"]
    },
    { "id": "credential_integrity", "status": "passed", "reasonCode": null, "subChecks": ["…"] },
    { "id": "holder_binding", "status": "passed", "reasonCode": null, "subChecks": ["…"] },
    { "id": "revocation_status", "status": "passed", "reasonCode": null, "subChecks": ["…"] },
    { "id": "policy", "status": "passed", "reasonCode": null, "subChecks": ["…"] }
  ],
  "credentialType": "urn:univault:vct:EmploymentCredential:1",
  "issuer": { "id": "employer-a", "name": "Serendib Trading Company (Demo)", "verified": true },
  "template": {
    "id": "employment-verification",
    "version": 1,
    "name": { "en": "Employment verification", "si": "රැකියා සත්‍යාපනය" },
    "claims": [
      { "name": "full_name", "label": { "en": "Full name", "si": "…" }, "required": true },
      "…"
    ]
  },
  "disclosedClaims": { "full_name": "…", "employee_id": "…", "designation": "…" },
  "disclosuresExpired": false,
  "disclosuresUnavailable": false,
  "verifiedAt": "2026-12-02T08:00:42.000Z",
  "retentionExpiresAt": "2026-12-03T08:00:42.000Z",
  "status": {
    "result": "active",
    "source": "live",
    "checkedAt": "2026-12-02T08:00:41.000Z",
    "ageSeconds": 0,
    "maxAgeSeconds": 300
  },
  "anomaly": {
    "status": "scored",
    "label": "normal",
    "score": 0.4123,
    "threshold": 0.6421,
    "modelVersion": "iforest-v1",
    "contractVersion": "1.2",
    "reasons": [],
    "notScoredReason": null,
    "latencyMs": 7,
    "scoredAt": "2026-12-02T08:00:42.000Z"
  }
}
```

- **`anomaly` (Decisions 082, 083, migration 0028; [integration.md](../ai/integration.md)): the ADVISORY anomaly result of this verification.** It never changed anything above it: the outcome, the reason, the checks and the
  claims are decided before it exists. `status`: `scored` | `not_scored`. Scored: `label` `normal` | `suspicious` (= `score >= threshold`), `score` 0–1 (4 decimals), `threshold` and `modelVersion` of the AI service, `contractVersion` of the request,
  `reasons` = up to 5 request field names that contributed most (names only, approximate; Decision 078), `notScoredReason` `null`. Not Scored: `label`, `score`, `threshold`, `modelVersion`, `contractVersion` `null`, `reasons` `[]`, `notScoredReason`
  `timeout` | `unavailable` | `unauthorized` | `invalid_request` | `invalid_response` | `server_error` | `circuit_open` | `disabled` | `error` (integration.md §3). `latencyMs`: the backend's wall time of the attempt (0 for `circuit_open`, `null` when nothing was
  attempted); `scoredAt`: when it ended. `anomaly` is `null` for results recorded before migration 0028. **Only this endpoint returns the score and the reasons** (not the lists, history, events, a session or its status; tested). The history has the
  label only (§3.2, Decision 088).

- **`status` (Decision 061, migration 0023): the credential status AT THE TIME OF VERIFICATION**, as the revocation check saw it ([presentation-verification.md](../verification/presentation-verification.md) §3.4.1). `result`: `active` | `revoked` | `superseded` |
  `expired` | `unknown` | `unavailable` | `stale`; `source`: `live` | `cached` | `signed_list`, or `null` when no lookup answered (a failed or timed-out lookup, or a `jti` that is no id); `checkedAt`: ISO time or `null` (with `source`); `ageSeconds`: whole seconds,
  rounded up, or `null`; `maxAgeSeconds`: the limit applied (the platform's `STATUS_MAX_AGE_SECONDS` or the template's stricter `maxStatusAgeSeconds`, Decision 060). `status` is `null` when the status was not checked (`iss` named no UniVault issuer, a malformed answer)
  and for results recorded before migration 0023. A later revocation never changes it. **Only this endpoint returns it:** the lists, the history, the events, a session and its status do not (tested). Never a credential id or the issuer's status time.

- `outcome` `accepted` | `rejected`; `reasonCode` = the first failed check's (the session's `outcome.reasonCode`). Every check and sub-check with its status and reason code only
  ([presentation-verification.md](../verification/presentation-verification.md) §3–§4).
- `issuer.verified` = the issuer signature check passed; `issuer.name` from the `issuers` view; `id` and `name` are `null` when `iss` named no UniVault issuer.
- `disclosedClaims`: **only for an accepted result whose retention is not over**, and only the template's claims (an optional one the holder left out is absent: `template.claims[].required` says which may be; Decision 047); else `null`. `disclosuresExpired: true` when it was accepted but the claims were deleted after `VERIFICATION_RESULT_RETENTION_HOURS` (default 24).
  `retentionExpiresAt`: when they are (or were) deleted; `null` for a rejection.
- **Encrypted at rest (Decision 050, [verification-data-encryption.md](../security/verification-data-encryption.md)):** this endpoint is the ONLY place the stored claims are decrypted. `disclosuresUnavailable: true` (and `disclosedClaims: null`) when an accepted result's claims, within
  the retention period, cannot be shown: not stored (no data key at the time) or not decryptable (another key, a changed or moved value). Never a crash; a warning with the session id only.

  | Accepted result, and its claims are …                | `disclosedClaims` | `disclosuresExpired` | `disclosuresUnavailable` | View audit `disclosures` |
  | ---------------------------------------------------- | ----------------- | -------------------- | ------------------------ | ------------------------ |
  | stored and decrypted                                 | the claims        | `false`              | `false`                  | `shown`                  |
  | deleted after the retention period                   | `null`            | `true`               | `false`                  | `expired`                |
  | not stored or not decryptable (within the retention) | `null`            | `false`              | `true`                   | `unavailable`            |
  | (a rejected result: never any)                       | `null`            | `false`              | `false`                  | `none`                   |

- Own organisation; another's or an unknown session is `404 VERIFICATION_SESSION_NOT_FOUND`. A session that is not final, or that ended without a checked presentation (`declined`, `expired`, `cancelled`): `409 VERIFICATION_RESULT_NOT_AVAILABLE`
  with `details.status`.
- **Every view is recorded** (`verification_result_views`, append-only): staff member, session, the NAMES of the claims shown, what was shown (`disclosures`, migration 0021), time. Logged: ids, outcome, the number of claims. Never a value.
- **Who:** `verifier_admin` and `verifier_officer` (audience `univault-verifier-portal`); an officer only for the sessions they started (Decision 045). No token `401`, another portal's token `401 INVALID_TOKEN`.
- `Cache-Control: no-store`, as every staff answer. The status endpoint is unchanged: the outcome, never a claim.

### 3.2 `GET /verifier/sessions/history` (Decision 045)

Final sessions (`verified`, `rejected`, `declined`, `expired`, `cancelled`) in the scope above, after the organisation's lazy expiry, ordered by `completedAt` descending, then `id` descending (or by the activity score with `sort=anomaly_score`, Decision 089).

| Query        | Meaning                                                                                                                                                   |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `from`, `to` | ISO 8601 **with an offset** (`2026-12-01T00:00:00+05:30`); inclusive bounds on `completedAt`; the client sends its own day bounds. `from` after `to`: 400 |
| `result`     | A comma list of `accepted` (= the state `verified`), `rejected`, `declined`, `expired`, `cancelled`                                                       |
| `templateId` | One template                                                                                                                                              |
| `reference`  | The start of the short reference (the id's first characters, as the portal shows them): 4 to 8 hexadecimal characters, any case                           |
| `createdBy`  | A staff id: **administrators only** (an officer's is ignored: they see their own anyway)                                                                  |
| `anomaly`    | One of `suspicious`, `normal`, `not_scored` (Decision 088): only results with that activity check label (`not_scored` = attempted without a score)        |
| `sort`       | `completed_at` (default) or `anomaly_score` (Decision 089): highest score first, then `id` descending; sessions without a score after all scored ones     |
| `limit`      | 1–100, default 25                                                                                                                                         |
| `cursor`     | `nextCursor` of the page before                                                                                                                           |

Any other parameter or value: `400 VALIDATION_ERROR`.

```json
{
  "items": [
    {
      "id": "1c2602a2-baf8-494f-83cb-a6a3f49baa1c",
      "reference": "1c2602a2",
      "state": "verified",
      "result": "accepted",
      "templateId": "employment-verification",
      "templateName": { "en": "Employment verification", "si": "රැකියා සත්‍යාපනය" },
      "templateVersion": 1,
      "credentialType": "urn:univault:vct:EmploymentCredential:1",
      "credentialTypeSource": "presented",
      "createdAt": "2026-12-01T04:30:00.000Z",
      "completedAt": "2026-12-01T04:30:46.000Z",
      "createdBy": {
        "id": "6a0f…",
        "displayName": "Lanka Talent Bridge Recruitment (Demo) Officer"
      },
      "anomalyLabel": "normal",
      "anomalyScore": 0.2876,
      "anomalyThreshold": 0.6421
    }
  ],
  "nextCursor": "eyJ2IjoxLCJjIjoi…",
  "serverTime": "2026-12-02T08:00:00.000Z"
}
```

- **`credentialType`:** the presented `vct` from `verification_results` (set only when signature and integrity held: `credentialTypeSource: "presented"`); otherwise the template's first credential type (`"requested"`): a declined, expired or cancelled session, or a
  presentation whose signature failed. `null` only for a template that no longer exists.
- **`anomalyLabel`** (Decision 088): the advisory activity check of the session's result, **the label only**: `normal` | `suspicious` (scored) | `not_scored` (attempted, no score), or `null` (no result: declined, expired, cancelled; or a result
  from before migration 0028). The `anomaly` filter combines with the others and with the cursor; the scope rule is unchanged.
- **`anomalyScore`, `anomalyThreshold`** (Decision 089): the score (0–1, 4 decimals) of a SCORED result and the threshold it was compared with; both `null` otherwise. Numbers only: the model, the reasons and the Not Scored reason stay the result endpoint's (§3.1).
- **`sort=anomaly_score`:** `ORDER BY score DESC NULLS LAST, id DESC`. Its cursor is base64url of `{"v":1,"k":"s","s":<score or null>,"i":"<id>"}` (the keyset: a lower score, or the same score and a lower id, or any unscored session; after an unscored one: unscored with a lower id), read as strictly as the other. A cursor of one order sent with the other is `400 INVALID_CURSOR`.
- **`createdBy.id`:** a staff id of the organisation, for the administrator's `createdBy` filter (an officer only ever sees their own). The one staff id in a staff answer.
- **Cursor:** base64url (no padding) of `{"v":1,"c":"<completedAt ISO>","i":"<id>"}`: the keyset `(completed_at, id) < (c, i)`. Opaque for clients. Not signed and not secret (the scope applies to every page anyway), but read strictly: valid JSON, exactly those
  members, a UUID, a time, and **only its own canonical form**, so an edited cursor is `400 INVALID_CURSOR`. `nextCursor` is `null` after the last page (a full last page gives no empty page after it). Equal `completedAt`: the id decides, so no row is lost or repeated.
- **Never** a claim, a disclosure, the nonce, OpenID4VP `state`, the request object, the checks, a reason code text of a wallet, or the organisation id.
- **Indexes** (migration 0020): `verification_sessions_history_idx (organisation_id, completed_at DESC, id DESC)` and `verification_sessions_history_staff_idx (organisation_id, staff_id, completed_at DESC, id DESC)`, both `WHERE completed_at IS NOT NULL`; the first
  replaces 0018's `verification_sessions_completed_idx` (it also serves `?status=recent`). `verification-history.test.ts` checks with `EXPLAIN` (PostgreSQL's planner in PGlite, sequential scans switched off because the test tables are tiny) that each query uses its index.

### 3.3 `GET /verifier/sessions/:id/events`

`{ items: [{ fromState, toState, reasonCode, at }] }`: the session's `verification_session_events`, oldest first (changes of the same instant, such as an answer checked at once, in the order of the lifecycle). `fromState` is `null` for the creation; `reasonCode` is
a fixed code (a wallet's OpenID4VP error code from the whitelist, or a reason of `verifyPresentationForSession()`), never text. Scope as above: otherwise 404; a malformed id 400.

**Never returned to staff** (tested with a deny-list of keys at any depth; `disclosedClaims` of §3.1 is the one exception, by design): the nonce or its hash, OpenID4VP's `state` value, the handle or its hash, `request_uri` / `response_uri` (after creation), the request object, the `vp_token`, disclosures, KB-JWT, claim values, a wallet's
`error_description`, staff ids (except `createdBy.id` of the history, §3.2) or e-mail addresses, the number of fetches.

**Error codes:** `400 VALIDATION_ERROR` (path, query, body), `401` (no token, or another portal's), `404 VERIFICATION_SESSION_NOT_FOUND` (unknown or another organisation's), `409 VERIFICATION_SESSION_NOT_ACTIVE` (cancel of a final one, `details.status`),
`409 VERIFICATION_RESULT_NOT_AVAILABLE` (result of a session without one, `details.status`), `400 INVALID_CURSOR` (history), `429 RATE_LIMITED`,
`503 ISSUER_KEY_UNAVAILABLE` (creation).

## 4. For wallets (no login)

### 4.1 `GET <request_uri>` = `/api/v1/verifications/<handle>/request`

`200`, `Content-Type: application/oauth-authz-req+jwt` (§5.10.1), `Cache-Control: no-store`, a compact JWS.

**Header** (exactly these four members):

| Member | Value                                                                                    | Section                      |
| ------ | ---------------------------------------------------------------------------------------- | ---------------------------- |
| `typ`  | `oauth-authz-req+jwt`                                                                    | OpenID4VP §5, RFC 9101 §10.8 |
| `alg`  | `ES256` (the verifier keys are P-256, Decision 039)                                      | RFC 7518 §3.4                |
| `kid`  | The verifier's ACTIVE key (`verifier_keys`), the same as `kid` of the attested `cnf.jwk` | RFC 7515 §4.1.4              |
| `jwt`  | The verifier attestation, signed by the platform                                         | OpenID4VP §5.9.3, §12        |

| Claim              | Value                                                                                                                                                                                                 | Section                                |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| `response_type`    | `vp_token`                                                                                                                                                                                            | 5.6                                    |
| `response_mode`    | `direct_post`                                                                                                                                                                                         | 8.2                                    |
| `response_uri`     | `<PUBLIC_BASE_URL>/api/v1/verifications/<handle>/response`; no `redirect_uri`                                                                                                                         | 8.2                                    |
| `client_id`        | `verifier_attestation:` + the verifier identifier; the same as in the QR code                                                                                                                         | 5.9.3, 5.10.1                          |
| `nonce`            | 32 random bytes, Base64URL; new with every fetch                                                                                                                                                      | 5.2, 14.1.2                            |
| `state`            | 32 random bytes, Base64URL                                                                                                                                                                            | 5.2, 14.3.2                            |
| `dcql_query`       | `toDcqlQuery()` of the session's template and version ([templates.md](../verification/templates.md)); with `claim_sets` only for a version with optional claims (`kyc-verification` v2, Decision 047) | 5.1, 6, 6.4.1                          |
| `univault_purpose` | **UniVault extension** (Decision 046): `{ "template_id": "<the session's template>", "version": <its version> }` (snake_case like the other claims). Names the purpose, never a text                  | – (§5: unknown parameters are ignored) |
| `client_metadata`  | `vp_formats_supported`: `dc+sd-jwt` with `sd-jwt_alg_values` `RS256` and `kb-jwt_alg_values` `ES256`                                                                                                  | 5.1, B.3.4                             |
| `aud`              | `https://self-issued.me/v2`                                                                                                                                                                           | 5.8                                    |
| `iat`, `exp`       | `exp` = the end of the session                                                                                                                                                                        | RFC 9101                               |

No `iss` (§5: a wallet ignores it). **Why `aud` is `https://self-issued.me/v2`:** §5.8 says that when the verifier has not learnt the wallet's metadata (no `request_uri_method=post`, no `wallet_metadata`), the request object's `aud` is this static value. UniVault's request is fetched by GET by any wallet, so no wallet-specific audience exists.
The signer sets `client_id`, `aud`, `iat`, `exp` itself; a caller that tries to set them (or `iss`) is refused (`request-object.ts`).

**`univault_purpose` (extension claim, Decision 046):** which template's purpose the request is for, as the id and version stored with the session (`purposeClaim()` of `@univault/claims-validation/templates`). It is inside the
verifier-signed payload, so it cannot be changed without breaking the signature (`backend/test/verification-sessions.test.ts`). The **wallet maps it to words it ships itself** (`holderPurpose` of the template, English and Sinhala;
`wallet/src/verifier/purpose.ts`), so a verifier cannot show the holder a text of its own. An id or version the wallet has no words for, or a malformed value, is shown as "Purpose not provided"; the request can still be declined or continued. There is no
free-text purpose in a request. Other wallets ignore the claim (OpenID4VP 1.0 §5). It is display only: not part of the DCQL query and not checked by `verifyPresentationForSession()`.

**Verifier attestation** (`typ` `verifier-attestation+jwt`, signed by the **platform** key): `iss` the platform, `sub` the verifier identifier (= `client_id` without its prefix), `iat`, `exp` (= the request's), `cnf.jwk` the key that signed the request,
`redirect_uris` with exactly this `response_uri` (§5.9.3, §8.2), and what UniVault says about the verifier: `display_name`, `display_name_si`, `legal_name`, `website`, `privacy_policy_url`, `purpose`, `verification_status`. No staff, contact or registration number.

### 4.2 How often it can be fetched

**Three times, each time with a new nonce; only the newest counts.** RFC 9101 prefers one-time use (§10.2 d; §11.2.1 for requests with sensitive content) and OpenID4VP says nothing. A request here has no personal data, and an answer lost on a mobile network would
otherwise end the verification in front of the holder (the same reasoning as Decision 032). Making the older nonces worthless keeps what one-time use is for: one request can be answered. Whoever photographs the QR code can use the fetches up, or fetch in between so that the holder's answer carries an older nonce and is rejected (`wrong_nonce`): a **denial of service only, accepted (Decision 052)**, as the request holds no personal data; staff make a new code.

Signed first, handed out only if the session still allows it then: a failure to sign uses up nothing, a cancellation in between wins. The **first** fetch moves `pending` → `request_retrieved` (version + 1, history entry); the second and third renew the nonce
only, while the session is `request_retrieved`. Once an answer came, or the session is final, the request_uri is refused. `HEAD` is refused (405): Express would run the GET.

### 4.3 `POST <response_uri>` (direct_post, §8.2)

`application/x-www-form-urlencoded`, at most 256 KB (`RESPONSE_BODY_LIMIT`), at most 10 parameters; the only route that reads a body. Exactly one of:

| Parameters                                        | Result                                                                                                                       |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `vp_token`, `state`                               | `request_retrieved` → `response_received` → `verified` \| `rejected`; `200 { "univault_outcome": "accepted" \| "rejected" }` |
| `error`, `state` (`error_description` is ignored) | `request_retrieved` → `declined`, reason = the whitelisted code; `200 {}`                                                    |

- `vp_token` is checked at once by `verifyPresentationForSession()` ([presentation-verification.md](../verification/presentation-verification.md)): the DCQL answer form (§8.1: a JSON object of query ids, each with 1 to 10 presentations), then the five checks.
  One that is not a DCQL answer is **rejected** with `malformed_presentation` (the session ends; `200 { "univault_outcome": "rejected" }`), not refused. Never stored, never logged.
- **`univault_outcome` (a UniVault extension parameter, Decision 049; amends Decision 043):** the 200 answer to a `vp_token` carries the outcome for the holder, who is the data subject:

  | Session after the check                                             | Body                                 |
  | ------------------------------------------------------------------- | ------------------------------------ |
  | `verified`                                                          | `{ "univault_outcome": "accepted" }` |
  | `rejected`                                                          | `{ "univault_outcome": "rejected" }` |
  | anything else (a session cancelled or expired while it was checked) | `{}`                                 |

  It never carries a reason code, a check name or any other detail: telling the sender which check failed would make the endpoint an oracle for forging presentations. The verifier's staff see the reasons (§3.1). A decline (`error=…`) still gets `200 {}`: nothing was checked.
  OpenID4VP 1.0 §8.2 has the endpoint answer `200` with a JSON object and defines only `redirect_uri` in it; a wallet that does not know the extra member should simply not use it, as with the request's `univault_purpose` (how other wallets treat it: not tested, verify). Built by `responseBody()` in `verifications.routes.ts`; read by the wallet's `holderOutcomeOf()` (strict: anything but these two exact strings is "outcome unknown").

- **Limits (Decision 053, [presentation-verification.md](../verification/presentation-verification.md) §2.1–§2.2):**

  | Limit                                                                                    | Value   | Beyond it                                                                    |
  | ---------------------------------------------------------------------------------------- | ------- | ---------------------------------------------------------------------------- |
  | Body (`RESPONSE_BODY_LIMIT`)                                                             | 256 KB  | `413`, body `invalid_request` / `The response is malformed`; nothing changes |
  | Parameters                                                                               | 10      | the extra ones are not read (`parameterLimit`)                               |
  | `vp_token` characters (`MAX_VP_TOKEN_LENGTH`)                                            | 200 000 | rejected, `malformed_presentation`                                           |
  | Query ids (`MAX_QUERIES`)                                                                | 5       | rejected, `malformed_presentation`                                           |
  | Presentations per query (`MAX_PRESENTATIONS`)                                            | 10      | rejected, `malformed_presentation`                                           |
  | Disclosures per credential (`MAX_DISCLOSURES`)                                           | 64      | rejected, `malformed_presentation`                                           |
  | Nesting depth (`MAX_JSON_DEPTH`; the vp_token and every decoded JWT part and disclosure) | 16      | rejected, `malformed_presentation`                                           |
  | Time to check (`VERIFICATION_TIMEOUT_MS`)                                                | 5 s     | rejected, `internal_error` (fail closed; the late result is dropped)         |

  256 KB, not 64 KB: a KYC or Employment answer with the photo (40 KB of image = ~54 KB of base64, Decision 020) plus the SD-JWT, disclosures and KB-JWT would not fit in 64 KB. "Rejected" ends the session (`200 { "univault_outcome": "rejected" }`) with the
  reason for the staff; the limits are checked before any signature, in one pass over the text. A status lookup that fails is `status_unavailable` (fail closed).

- `state` must be the session's (constant-time comparison). OpenID4VP does not require a wallet to send it with an error (§8.5); UniVault requires it on every answer (§14.3.2: the verifier SHOULD check it), and the wallet sends it.
- **Refusals** (OpenID4VP defines no error answer of the response endpoint; UniVault uses RFC 6749 §5.2's format): `400 { "error": "invalid_request", "error_description": … }` with one of two fixed texts: `The response is malformed` (body, parameters, `vp_token`
  not form-encoded, unknown charset) or `This request is not available` (unknown or malformed address, wrong `state`, request never fetched, an answer already came, cancelled, final, or over: **the state does not change**, except that an overdue session is
  first moved to `expired`). `413` for a body that is too large, `429 temporarily_unavailable` (rate limit), `503 temporarily_unavailable`.
- **Refusals, case by case** (the OAuth format has no `requestId`, so the cases of one text are byte-for-byte the same answer):

  | Answer                                                                                       | Status | Body (`error` / `error_description`)                | Session                         |
  | -------------------------------------------------------------------------------------------- | ------ | --------------------------------------------------- | ------------------------------- |
  | Not form-encoded (JSON, text, multipart), no body, unknown charset                           | 400    | `invalid_request` / `The response is malformed`     | unchanged                       |
  | Without `state`; both `vp_token` and `error`; neither                                        | 400    | `invalid_request` / `The response is malformed`     | unchanged                       |
  | Over 256 KB                                                                                  | 413    | `invalid_request` / `The response is malformed`     | unchanged                       |
  | Wrong `state`; unknown or malformed handle                                                   | 400    | `invalid_request` / `This request is not available` | unchanged                       |
  | Session `pending` (never fetched), already answered, declined, cancelled, verified, rejected | 400    | `invalid_request` / `This request is not available` | unchanged                       |
  | Session over its time (`expires_at` passed)                                                  | 400    | `invalid_request` / `This request is not available` | → `expired` (lazy expiry only)  |
  | A second answer, or two at once (only the first is taken)                                    | 400    | `invalid_request` / `This request is not available` | the first answer's result stays |
  | Over the rate limit (`VERIFICATION_RATE_LIMIT_MAX` per IP, with the request_uri)             | 429    | `temporarily_unavailable`                           | unchanged                       |

  Every answer, 200 or not, is `Cache-Control: no-store`. A JSON body gets `400`, not `415`: an unsupported media type tells the sender nothing it needs, and every malformed answer reads the same.

- Logged: session id, organisation, from, to, reason code. Never the body, the token, the disclosures, the KB-JWT, the nonce, the state, a claim value or the description (`verification-response-limits.test.ts` item j).
- **The wallet's Decline** (`sendDecline()`): `error=access_denied&state=…` to the attested response_uri (own platform only), in the background: the holder leaves at once, a network failure changes nothing (the session then expires).

### 4.4 Refusals of the request_uri

Unknown, expired, cancelled, answered, declined, used up, template disabled since, organisation no longer verifying: one answer, `404 VERIFICATION_REQUEST_NOT_AVAILABLE`. A wallet ends on any HTTP error (§5.10.2). Malformed handle `400`; `429 RATE_LIMITED` per IP
(`VERIFICATION_RATE_LIMIT_MAX` per `VERIFICATION_RATE_LIMIT_WINDOW_MINUTES`, both addresses together, default 60 per minute).

| request_uri of a session that is …                                                 | Status | Body                                                                                                                        | Headers                                       |
| ---------------------------------------------------------------------------------- | ------ | --------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| open (`pending`, or `request_retrieved` with fetches left)                         | 200    | the request object                                                                                                          | `application/oauth-authz-req+jwt`, `no-store` |
| unknown, expired, cancelled, completed (answered or declined), used up (3 fetches) | 404    | `{ "error": { "code": "VERIFICATION_REQUEST_NOT_AVAILABLE", "message": "This request is not available", "requestId": … } }` | `application/json`, `no-store`                |
| malformed address (not 43 Base64URL characters)                                    | 400    | `VALIDATION_ERROR` (it could never be a request; the address is not quoted)                                                 | `no-store`                                    |
| over the rate limit                                                                | 429    | `RATE_LIMITED`, with `RateLimit` headers (draft-8)                                                                          | `no-store`                                    |

The five 404 cases are **byte-for-byte the same except `requestId`**, the per-response correlation id every error answer of the API carries (new for each response, so it says nothing about the case). Checked in the conformance test.

## 5. What is stored and logged

- `verification_sessions`: organisation, staff member, template and version, times, status, version, number of fetches, a fixed outcome code. **Nothing of a holder.**
- `verification_results` (migration 0019, append-only): outcome, the five checks (ids, statuses, reason codes: a CHECK refuses anything else, and an accepted result with a check that did not pass), credential type, issuer, time; since migration 0023 the status
  evidence (result, source, checked at, age, limit applied; an accepted result needs `active`), never the credential id.
- `verification_disclosures`: the template's claims of an **accepted** result only (a composite key with the result's outcome), until `expires_at`; deleted lazily on every read of a result and when the backend starts. **Encrypted** (`ciphertext`,
  `v1.<kid>.<iv>.<ciphertext+tag>`, AES-256-GCM, the session id as associated data; migration 0021 deleted the plaintext rows of before and refuses plaintext; Decision 050). `verification_result_views` (append-only): who looked, the names of the claims shown,
  and what was shown.
- `verification_session_events` (append-only): session, organisation, from, to, reason code, time.
- **Handle** (256 bits, in both addresses): hash only. RFC 9101 asks for 128 bits or more; the session id (a UUID, 122 random bits) is another value and opens nothing.
- **Nonce:** hash only; in clear it is only in the signed request. **State:** stored as it is, because every request of the session has it.
- The request object is never stored.
- The `vp_token`, disclosures, KB-JWT and a wallet's `error_description` are never stored or logged; claim values only as above (accepted, template's, retention), never logged.
- Logs: ids, template, number of fetches, from / to state and reason code; the addresses as `/api/v1/verifications/:handle/…`.

## 6. Removed: the development-only simulated outcome

`POST /api/v1/dev/verification-sessions/:sessionId/simulate-outcome` and `DEV_SIMULATE_VERIFICATION` stood in for `verifyPresentationForSession()` earlier on 2 Dec 2026 and were removed the same day with it: router, mount, start-up warning, setting and test. An unknown
`DEV_SIMULATE_VERIFICATION` in a `.env` is ignored.

## 7. Limitations

- **No encryption of the answer** (`direct_post.jwt`): TLS only. Required by HAIP 1.0 §5.1; next to add.
- **Relay (session fixation, §14.2):** somebody can send a holder the QR code of another place. `direct_post` across devices cannot detect it. What helps: the holder is shown who asks, sessions live 5 minutes, and the QR code can be cancelled.
- **No `wallet_nonce`:** the request is not bound to one wallet.
- **HAIP 1.0:** no `x509_hash` and no `x5c` (§5), no encrypted answer (§5, §5.1), issuers sign with RS256 (§7). UniVault does not claim conformance.
- Whoever sees the QR code can read the request: a template's name of claims and who asks. Nothing personal.
- Sessions, their history and results are not deleted (backlog); only the disclosed claims are (retention).
- **Updates by short polling** (Decision 042), not pushed: up to one poll interval (2–3 s) of delay; a `204` keeps unchanged polls cheap. Server-Sent Events are future work.
- **`univault_outcome` is UniVault's own:** another verifier may answer `200 {}`; the UniVault wallet then shows "Shared with …" (delivered, outcome unknown).
