# Recovery cases API (lost device)

**Sprint:** S4 (13 Dec 2026; recovery requests 14 Dec; reissuance workflow 15 Dec) · **Requirements:** FR-WAL-04, NFR-08 · **Decisions:** 085, 086, 087, 091, 093
**Code:** `backend/src/routes/recovery-cases.routes.ts`, `backend/src/services/recovery-cases.service.ts` · **Migration:**
`0029_device_recovery.sql`, `0032_recovery_detail_corrections.sql` · **Tests:** `backend/test/recovery-cases.test.ts`, `backend/test/recovery-workflow.test.ts` · **Design:** [device-recovery.md](../security/device-recovery.md)
· **Evidence:** `npm run evidence:device-recovery`

## 1. Purpose

When a holder's phone is lost, the issuer moves the holder's credentials to a new phone: an officer or administrator **opens** a case
after checking the holder by the issuer's own process; a **different administrator approves** it; the approval revokes the old
credentials (`device_lost`), deactivates their holder keys and returns one offer per credential for the new phone. The holder scans
the offer with the new phone, which collects the replacement with a NEW key through the normal OpenID4VCI endpoints
([openid4vci-api.md](openid4vci-api.md)).

All routes: issuer portal token (`Authorization: Bearer …`, issuer audience), role `issuer_officer` or `issuer_admin` unless stated,
`Cache-Control: no-store`. The organisation is always the token's; another organisation's case or credential is **404**, exactly like a
missing one. Rate limit: `RECOVERY_RATE_LIMIT_MAX` requests per `RECOVERY_RATE_LIMIT_WINDOW_MINUTES` per staff member (429
`RATE_LIMITED`).

## 2. Flow

```mermaid
sequenceDiagram
    actor Officer
    actor Admin as Admin (not the opener)
    participant API as Backend
    actor Old as Old phone (thief?)
    actor New as New phone

    Officer->>API: POST /recovery-cases { credentialIds, identityCheckMethod, identityCheckReference }
    API-->>Officer: 201 case (opened)
    Admin->>API: POST /recovery-cases/:id/approve
    Note over API: ONE transaction: revoke (device_lost), deactivate keys,<br/>replacement with the same claims, offer
    API-->>Admin: 200 { recoveryCase, offers } (codes ONCE)
    Old->>API: present / subscribe / collect with the old key
    API-->>Old: credential_revoked / deactivated / invalid_dpop_proof
    New->>API: OpenID4VCI with a NEW key (the offer's code)
    API-->>New: the replacement; the case completes
```

## 3. Endpoints

| Method and path                                                       | Who                     | Success                                        |
| --------------------------------------------------------------------- | ----------------------- | ---------------------------------------------- |
| `POST /api/v1/recovery-cases`                                         | officer, admin          | 201 case, `Location`                           |
| `GET /api/v1/recovery-cases?status=&queue=&q=&cursor=&limit=`         | officer, admin          | 200 `{ cases, nextCursor, counts }`            |
| `GET /api/v1/recovery-cases/holders/:holderId/credentials`            | officer, admin          | 200 `{ holder, credentials }`                  |
| `GET /api/v1/recovery-cases/export?from=&to=`                         | admin                   | 200 `text/csv` (download)                      |
| `GET /api/v1/recovery-cases/:caseId/credentials/:credentialId/claims` | admin                   | 200 `{ credentialId, credentialType, claims }` |
| `GET /api/v1/recovery-cases/:caseId`                                  | officer, admin          | 200 case                                       |
| `GET /api/v1/recovery-cases/:caseId/events`                           | officer, admin          | 200 `{ events }` (the audit)                   |
| `POST /api/v1/recovery-cases/:caseId/approve`                         | admin, not the opener   | 200 `{ recoveryCase, offers }`                 |
| `POST /api/v1/recovery-cases/:caseId/offers/:credentialId/refresh`    | admin                   | 200 `{ recoveryCase, offer }`                  |
| `POST /api/v1/recovery-cases/:caseId/cancel`                          | the opener, or an admin | 200 case                                       |

### 3.1 Open

```json
{
  "credentialIds": ["5d0c…"],
  "identityCheckMethod": "in_person_id_document",
  "identityCheckReference": "HR-DESK 2026/118",
  "recoveryRequestCode": "RQ-7K3M-9QX2"
}
```

- `credentialIds`: 1–20 UUIDs, no duplicates; each of the organisation, `valid`, delivered to a wallet (has a holder key), not expired,
  in no other open or approved case.
- `identityCheckMethod`: `in_person_id_document` | `existing_hr_record` | `bank_kyc_callback` | `other`.
- `identityCheckReference`: the issuer's OWN short reference, trimmed: 3–48 characters; letters, digits, space and `. _ / # -`,
  starting with a letter or digit; no `@`, no run of 9 or more digits (separators ignored: an NIC or a phone number), no old-format
  NIC (`123456789V`). The database repeats the length, `@`, digits and NIC rules.
- `recoveryRequestCode` (optional, Decision 091): the code on the holder's NEW phone ([recovery-requests-api.md](recovery-requests-api.md)).
  Read leniently (lowercase, spaces, without `RQ-`, I/L → 1, O → 0), then checked: a wrong format → 400 "must look like RQ-XXXX-XXXX",
  a wrong check character → 400 "is not a valid recovery request code (check the characters)"; a request that is unknown, closed or
  expired → **404 `RECOVERY_REQUEST_NOT_FOUND`** (one answer for all three) and no case is created. On approval (and refresh) the
  offers are ALSO attached to that request, sealed; staff still get them once. The rule for the reference is `recoveryReferenceProblem()`
  of `@univault/claims-validation` (the portal's form uses the same function).
- No other member (strict body).

A case (no personal data, never an offer code):

```json
{
  "id": "0b6f…",
  "status": "opened",
  "identityCheckMethod": "in_person_id_document",
  "identityCheckReference": "HR-DESK 2026/118",
  "openedBy": { "id": "…", "displayName": "HR Officer" },
  "openedAt": "2026-12-13T08:00:00.000Z",
  "expiresAt": "2026-12-20T08:00:00.000Z",
  "approvedBy": null,
  "approvedAt": null,
  "cancelledBy": null,
  "cancelledAt": null,
  "completedAt": null,
  "expiredAt": null,
  "version": 1,
  "credentials": [
    {
      "credentialId": "5d0c…",
      "credentialType": "EmploymentCredential",
      "oldStatus": "valid",
      "revokedAt": null,
      "revocationReason": null,
      "replacementCredentialId": null,
      "offer": null,
      "offerState": null,
      "redeemedAt": null,
      "replacement": null,
      "replacedBy": null
    }
  ],
  "holders": [
    {
      "id": "3c1a…",
      "fullName": "Lahiru Silva",
      "externalRef": "STC-00001",
      "recordType": "employee",
      "idNumberLast4": "0063"
    }
  ],
  "recoveryRequest": { "codeHint": "RQ-····-9QX2", "status": "open" }
}
```

`recoveryRequest` is `null` without a linked request; otherwise the code's LAST group only and the request's status (`open`,
`fulfilled`, `cancelled`, `expired`).

After approval each credential has `replacementCredentialId` and `offer: { offerId, status, expiresAt }` (status as in
[credential-offers-api.md](credential-offers-api.md): `active`, `redeemed`, `expired`, `invalidated`).

**Per-credential tracking (Decision 093):**

| Member                                       | Meaning                                                                                                                                                            |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `oldStatus`, `revokedAt`, `revocationReason` | The old credential's STORED status (`valid` until approval, then `revoked` / `device_lost`)                                                                        |
| `offerState`                                 | `pending` (offer usable) · `redeemed` · `expired` (expired or invalidated unused: refresh it) · `null` before approval                                             |
| `replacement`                                | `{ credentialId, status, issuedAt, keyFingerprint }`; `keyFingerprint` = the first 8 characters of the NEW key's RFC 7638 thumbprint, once collected (else `null`) |
| `replacedBy`                                 | The replacement's id once it was COLLECTED (the supersession link; `null` before)                                                                                  |

`holders`: the holder(s) of the case's credentials (normally one): name, the issuer's reference, record type and the LAST FOUR
characters of the ID number (`id_document_number` or `nic_number`), cut by the database query: the full number never leaves the
server in this API.

### 3.2 List

`status` (optional: `opened`, `approved`, `completed`, `cancelled`, `expired`), `queue` (optional, Decision 093:
`awaiting_approval` = opened, `waiting_for_holder` = approved (replacements not all collected), `completed`, `closed` = cancelled or
expired), `q` (optional, ≤ 100 characters: part of a holder's name or the issuer's reference, case-insensitive; `%` and `_` are
literal), `limit` 1–100 (default 20), `cursor` (the previous page's `nextCursor`; opaque, checked strictly: 400 `INVALID_CURSOR`).
Newest first. A row: `id`, `status`, `identityCheckMethod`, `openedBy`, `openedAt`, `expiresAt`, `credentialCount`,
`holders: [{ fullName, externalRef }]` (no identity check reference, no credential ids, no ID number). `counts`:
`{ awaiting_approval, waiting_for_holder, completed, closed }` for the whole organisation (not filtered by `queue` or `q`).

### 3.3 Approve

An administrator who did not open the case; the case must be `opened`. ONE transaction: per credential revoke (`device_lost`), the
holder key deactivated, a pending replacement (same claims snapshot, type, schema version and expiry; `replacesCredentialId` = the old
one), an offer.

Optional body (Decision 093): corrections of the holder's details, per credential of the case.

```json
{
  "corrections": [
    {
      "credentialId": "5d0c…",
      "claims": { "designation": "Senior Logistics Coordinator", "work_phone": null }
    }
  ]
}
```

- At most 20 entries, one per credential, each a credential of this case (else 400 `VALIDATION_ERROR`); 1–50 claim names
  (`^[a-z][a-z0-9_]{0,63}# Recovery cases API (lost device)

**Sprint:** S4 (13 Dec 2026; recovery requests 14 Dec; reissuance workflow 15 Dec) · **Requirements:** FR-WAL-04, NFR-08 · **Decisions:** 085, 086, 087, 091, 093
**Code:** `backend/src/routes/recovery-cases.routes.ts`, `backend/src/services/recovery-cases.service.ts` · **Migration:**
`0029_device_recovery.sql`, `0032_recovery_detail_corrections.sql` · **Tests:** `backend/test/recovery-cases.test.ts`, `backend/test/recovery-workflow.test.ts` · **Design:** [device-recovery.md](../security/device-recovery.md)
· **Evidence:** `npm run evidence:device-recovery`

## 1. Purpose

When a holder's phone is lost, the issuer moves the holder's credentials to a new phone: an officer or administrator **opens** a case
after checking the holder by the issuer's own process; a **different administrator approves** it; the approval revokes the old
credentials (`device_lost`), deactivates their holder keys and returns one offer per credential for the new phone. The holder scans
the offer with the new phone, which collects the replacement with a NEW key through the normal OpenID4VCI endpoints
([openid4vci-api.md](openid4vci-api.md)).

All routes: issuer portal token (`Authorization: Bearer …`, issuer audience), role `issuer_officer` or `issuer_admin` unless stated,
`Cache-Control: no-store`. The organisation is always the token's; another organisation's case or credential is **404**, exactly like a
missing one. Rate limit: `RECOVERY_RATE_LIMIT_MAX` requests per `RECOVERY_RATE_LIMIT_WINDOW_MINUTES` per staff member (429
`RATE_LIMITED`).

## 2. Flow

```mermaid
sequenceDiagram
    actor Officer
    actor Admin as Admin (not the opener)
    participant API as Backend
    actor Old as Old phone (thief?)
    actor New as New phone

    Officer->>API: POST /recovery-cases { credentialIds, identityCheckMethod, identityCheckReference }
    API-->>Officer: 201 case (opened)
    Admin->>API: POST /recovery-cases/:id/approve
    Note over API: ONE transaction: revoke (device_lost), deactivate keys,<br/>replacement with the same claims, offer
    API-->>Admin: 200 { recoveryCase, offers } (codes ONCE)
    Old->>API: present / subscribe / collect with the old key
    API-->>Old: credential_revoked / deactivated / invalid_dpop_proof
    New->>API: OpenID4VCI with a NEW key (the offer's code)
    API-->>New: the replacement; the case completes
```

## 3. Endpoints

| Method and path                                                       | Who                     | Success                                        |
| --------------------------------------------------------------------- | ----------------------- | ---------------------------------------------- |
| `POST /api/v1/recovery-cases`                                         | officer, admin          | 201 case, `Location`                           |
| `GET /api/v1/recovery-cases?status=&queue=&q=&cursor=&limit=`         | officer, admin          | 200 `{ cases, nextCursor, counts }`            |
| `GET /api/v1/recovery-cases/holders/:holderId/credentials`            | officer, admin          | 200 `{ holder, credentials }`                  |
| `GET /api/v1/recovery-cases/export?from=&to=`                         | admin                   | 200 `text/csv` (download)                      |
| `GET /api/v1/recovery-cases/:caseId/credentials/:credentialId/claims` | admin                   | 200 `{ credentialId, credentialType, claims }` |
| `GET /api/v1/recovery-cases/:caseId`                                  | officer, admin          | 200 case                                       |
| `GET /api/v1/recovery-cases/:caseId/events`                           | officer, admin          | 200 `{ events }` (the audit)                   |
| `POST /api/v1/recovery-cases/:caseId/approve`                         | admin, not the opener   | 200 `{ recoveryCase, offers }`                 |
| `POST /api/v1/recovery-cases/:caseId/offers/:credentialId/refresh`    | admin                   | 200 `{ recoveryCase, offer }`                  |
| `POST /api/v1/recovery-cases/:caseId/cancel`                          | the opener, or an admin | 200 case                                       |

### 3.1 Open

```json
{
  "credentialIds": ["5d0c…"],
  "identityCheckMethod": "in_person_id_document",
  "identityCheckReference": "HR-DESK 2026/118",
  "recoveryRequestCode": "RQ-7K3M-9QX2"
}
```

- `credentialIds`: 1–20 UUIDs, no duplicates; each of the organisation, `valid`, delivered to a wallet (has a holder key), not expired,
  in no other open or approved case.
- `identityCheckMethod`: `in_person_id_document` | `existing_hr_record` | `bank_kyc_callback` | `other`.
- `identityCheckReference`: the issuer's OWN short reference, trimmed: 3–48 characters; letters, digits, space and `. _ / # -`,
  starting with a letter or digit; no `@`, no run of 9 or more digits (separators ignored: an NIC or a phone number), no old-format
  NIC (`123456789V`). The database repeats the length, `@`, digits and NIC rules.
- `recoveryRequestCode` (optional, Decision 091): the code on the holder's NEW phone ([recovery-requests-api.md](recovery-requests-api.md)).
  Read leniently (lowercase, spaces, without `RQ-`, I/L → 1, O → 0), then checked: a wrong format → 400 "must look like RQ-XXXX-XXXX",
  a wrong check character → 400 "is not a valid recovery request code (check the characters)"; a request that is unknown, closed or
  expired → **404 `RECOVERY_REQUEST_NOT_FOUND`** (one answer for all three) and no case is created. On approval (and refresh) the
  offers are ALSO attached to that request, sealed; staff still get them once. The rule for the reference is `recoveryReferenceProblem()`
  of `@univault/claims-validation` (the portal's form uses the same function).
- No other member (strict body).

A case (no personal data, never an offer code):

```json
{
  "id": "0b6f…",
  "status": "opened",
  "identityCheckMethod": "in_person_id_document",
  "identityCheckReference": "HR-DESK 2026/118",
  "openedBy": { "id": "…", "displayName": "HR Officer" },
  "openedAt": "2026-12-13T08:00:00.000Z",
  "expiresAt": "2026-12-20T08:00:00.000Z",
  "approvedBy": null,
  "approvedAt": null,
  "cancelledBy": null,
  "cancelledAt": null,
  "completedAt": null,
  "expiredAt": null,
  "version": 1,
  "credentials": [
    {
      "credentialId": "5d0c…",
      "credentialType": "EmploymentCredential",
      "oldStatus": "valid",
      "revokedAt": null,
      "revocationReason": null,
      "replacementCredentialId": null,
      "offer": null,
      "offerState": null,
      "redeemedAt": null,
      "replacement": null,
      "replacedBy": null
    }
  ],
  "holders": [
    {
      "id": "3c1a…",
      "fullName": "Lahiru Silva",
      "externalRef": "STC-00001",
      "recordType": "employee",
      "idNumberLast4": "0063"
    }
  ],
  "recoveryRequest": { "codeHint": "RQ-····-9QX2", "status": "open" }
}
```

`recoveryRequest` is `null` without a linked request; otherwise the code's LAST group only and the request's status (`open`,
`fulfilled`, `cancelled`, `expired`).

After approval each credential has `replacementCredentialId` and `offer: { offerId, status, expiresAt }` (status as in
[credential-offers-api.md](credential-offers-api.md): `active`, `redeemed`, `expired`, `invalidated`).

**Per-credential tracking (Decision 093):**

| Member                                       | Meaning                                                                                                                                                            |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `oldStatus`, `revokedAt`, `revocationReason` | The old credential's STORED status (`valid` until approval, then `revoked` / `device_lost`)                                                                        |
| `offerState`                                 | `pending` (offer usable) · `redeemed` · `expired` (expired or invalidated unused: refresh it) · `null` before approval                                             |
| `replacement`                                | `{ credentialId, status, issuedAt, keyFingerprint }`; `keyFingerprint` = the first 8 characters of the NEW key's RFC 7638 thumbprint, once collected (else `null`) |
| `replacedBy`                                 | The replacement's id once it was COLLECTED (the supersession link; `null` before)                                                                                  |

`holders`: the holder(s) of the case's credentials (normally one): name, the issuer's reference, record type and the LAST FOUR
characters of the ID number (`id_document_number` or `nic_number`), cut by the database query: the full number never leaves the
server in this API.

### 3.2 List

`status` (optional: `opened`, `approved`, `completed`, `cancelled`, `expired`), `queue` (optional, Decision 093:
`awaiting_approval` = opened, `waiting_for_holder` = approved (replacements not all collected), `completed`, `closed` = cancelled or
expired), `q` (optional, ≤ 100 characters: part of a holder's name or the issuer's reference, case-insensitive; `%` and `_` are
literal), `limit` 1–100 (default 20), `cursor` (the previous page's `nextCursor`; opaque, checked strictly: 400 `INVALID_CURSOR`).
Newest first. A row: `id`, `status`, `identityCheckMethod`, `openedBy`, `openedAt`, `expiresAt`, `credentialCount`,
`holders: [{ fullName, externalRef }]` (no identity check reference, no credential ids, no ID number). `counts`:
`{ awaiting_approval, waiting_for_holder, completed, closed }` for the whole organisation (not filtered by `queue` or `q`).

), values string / number / boolean / `null` (removes the claim).

- Refused (422 `CORRECTION_INVALID`, `details: [{ credentialId, path, code, message }]`, nothing changes): a name that is not a field
  of the credential (`unknown`), a derived claim such as `age_over_18` (`derived`), the holder's reference (`employee_id`: `reference`),
  and anything the credential schema refuses for the merged claims (paths `claims.<name>`) or the holder record (`holder.claims.<name>`);
  an ID document that would be expired.
- Applied: the replacement is built from the corrected claims (derived claims recomputed; expiry capped as at issuance, never later than
  the old credential's) AND the holder record gets them (version + 1, a `holder_change_events` row with the names). Audit: one
  `details_corrected` event per corrected credential with `changedFields` (claim NAMES, never values; migration 0032 CHECK).
- No body or no `corrections`: replacement with the same claims snapshot, as before.

Response:

```json
{
  "recoveryCase": { "status": "approved", "version": 2, "…": "…" },
  "offers": [
    {
      "credentialId": "5d0c…",
      "replacementCredentialId": "9a41…",
      "offerId": "c3d2…",
      "expiresAt": "2026-12-13T08:05:00.000Z",
      "expiresInSeconds": 300,
      "qrContent": "openid-credential-offer://?credential_offer=…"
    }
  ]
}
```

`qrContent` holds the one-time code: shown in this response ONLY (never by `GET`, never logged). A credential that changed since the
case was opened (revoked, replaced, expired) fails the whole approval with its 409 and nothing changes.

### 3.4 Refresh an offer

Admin; the case `approved`; the replacement not yet collected; its current offer no longer usable (expired). The old offer is
invalidated (`replaced`), a new one is returned once (`offer`, same shape as above).

### 3.5 Cancel

The opener or any administrator; only while `opened`. Nothing else changes; the credentials can be put in a new case.

### 3.6 Audit (the case's timeline)

`GET …/:caseId/events` → `{ events: [{ eventType, staff: { id, displayName } | null, credentialIds, itemCount, changedFields, createdAt }] }` in the
order written. `details_corrected` (Decision 093) has exactly one credential id and the corrected claim NAMES in `changedFields` (empty for
every other type). Types: `case_opened` (credential ids), `approval_refused`, `case_approved`, `keys_deactivated` (count only),
`credentials_revoked` (old ids), `offers_created` (replacement ids), `offer_refreshed` (replacement id), `replacement_redeemed`
(replacement id; staff null), `case_completed`, `case_cancelled`, `case_expired` (staff null). Never the reference.

### 3.7 A holder's recoverable credentials

`GET …/holders/:holderId/credentials` (officer, admin; `no-store`) → `{ holder, credentials: [{ credentialId, credentialType, issuedAt,
expiresAt, inRecoveryCase }] }`: the holder's credentials of this issuer that can be recovered (`valid`, delivered to a wallet, not
expired), `inRecoveryCase` when one is already in an open or approved case. `holder` as in the case's `holders` (ID number's last four
only). Another organisation's holder: 404 `HOLDER_NOT_FOUND`. The portal pre-selects every one that is not in a case: UniVault cannot
say which credentials were on the lost phone (each has its own key, Decision 093).

### 3.8 A credential's claims (for corrections)

`GET …/:caseId/credentials/:credentialId/claims` (admin; `no-store`) → `{ credentialId, credentialType, claims }`: the claims snapshot
of a credential of this case, to prefill the portal's correction form. Only while the case is `opened` (else 409
`RECOVERY_CASE_NOT_OPEN`); a credential not in the case: 404 `CREDENTIAL_NOT_FOUND`. Logged at debug with ids only.

### 3.9 Export

`GET …/export?from=YYYY-MM-DD&to=YYYY-MM-DD` (admin): the cases OPENED from `from` 00:00 to the end of `to` (both Colombo days,
+05:30), `to` ≥ `from`, at most 366 days (else 400 `VALIDATION_ERROR`); at most 10 000 rows (400 `EXPORT_TOO_LARGE`: choose a
shorter period). `text/csv; charset=utf-8`, `Content-Disposition: attachment; filename=recovery-cases-<issuer>-<from>-<to>.csv`,
`no-store`. Columns: `case_id, status, identity_check_method, opened_at, approved_at, completed_at, cancelled_at, expired_at,
credential_count, collected_count, corrected_count, recovery_request_linked, opened_by_staff_id, approved_by_staff_id,
cancelled_by_staff_id`; CRLF lines, RFC 4180 quoting, a formula guard on cells. **Never** a claim value, a holder's name, reference or
ID number, the identity check reference, a code or an offer. One info log line with the issuer id and the row count.

## 4. Lifecycle

`opened` → `approved` → `completed` (the last replacement collected); `opened` → `cancelled`; `opened` → `expired` after
`RECOVERY_CASE_TTL_HOURS` (default 168), stored lazily on the next read or write of the organisation's cases, with a `case_expired`
audit entry. A database trigger allows only these transitions; final states never change.

## 5. Errors

Body `{ "error": { "code", "message", "requestId", "details"? } }`.

| Status | Code                                                                                                      | When                                                                                         |
| ------ | --------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| 400    | `VALIDATION_ERROR`                                                                                        | Bad body, ids, method or reference (the reference itself is never echoed), unknown member    |
| 400    | `INVALID_CURSOR`                                                                                          | A cursor that is not one this API made                                                       |
| 400    | `EXPORT_TOO_LARGE`                                                                                        | The export period has more than 10 000 cases                                                 |
| 401    | `UNAUTHENTICATED` (and others of the auth middleware)                                                     | No token, an invalid one, or a verifier-portal token                                         |
| 403    | `FORBIDDEN`                                                                                               | Not an issuer role; an officer approving or refreshing; an officer cancelling another's case |
| 403    | `SELF_APPROVAL_FORBIDDEN`                                                                                 | The administrator opened the case (recorded as `approval_refused`)                           |
| 404    | `RECOVERY_REQUEST_NOT_FOUND`                                                                              | Open with a `recoveryRequestCode` of no open request (unknown, closed, expired: one answer)  |
| 404    | `RECOVERY_CASE_NOT_FOUND`                                                                                 | No such case, or another organisation's                                                      |
| 404    | `HOLDER_NOT_FOUND`                                                                                        | The holder of the candidates list does not exist or is another organisation's                |
| 404    | `CREDENTIAL_NOT_FOUND`                                                                                    | A credential that does not exist or is another organisation's; not in this case (refresh)    |
| 409    | `CREDENTIAL_ALREADY_REVOKED`, `CREDENTIAL_SUPERSEDED`, `CREDENTIAL_NOT_RECOVERABLE`, `CREDENTIAL_EXPIRED` | The credential cannot be recovered (`details.credentialId`)                                  |
| 409    | `CREDENTIAL_IN_RECOVERY_CASE`                                                                             | It is already in an open or approved case                                                    |
| 409    | `RECOVERY_CASE_EXPIRED`                                                                                   | Approve or cancel after the case expired                                                     |
| 409    | `RECOVERY_CASE_NOT_OPEN`                                                                                  | Approve / cancel a case that is not `opened`; refresh one that is not `approved`             |
| 409    | `OFFER_STILL_ACTIVE`                                                                                      | Refresh while the current offer can still be used                                            |
| 409    | `REPLACEMENT_ALREADY_REDEEMED`                                                                            | Refresh after the new phone collected it                                                     |
| 422    | `CORRECTION_INVALID`                                                                                      | A correction at approval is refused (`details[]`: credential, path, code, message)           |
| 429    | `RATE_LIMITED`                                                                                            | Over the per-staff limit                                                                     |

## 6. What the old key gets elsewhere (Decision 086)

| Where                                                   | Answer                                                                                                                           |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `POST <issuer>/token` (DPoP by the old key)             | 400 `{ "error": "invalid_dpop_proof", "error_description": "This key was deactivated: the wallet must use a new key" }`          |
| `POST <issuer>/credential` (proof by the old key)       | 400 `invalid_proof`, same description                                                                                            |
| Live status channel (`subscribe` proven by the old key) | `{ "type": "subscribed", "accepted": 0, "rejected": 0, "deactivated": ["<id>"] }` ([status-events-api.md](status-events-api.md)) |
| Verification                                            | `credential_revoked`; with a status that still looks valid: `holder_binding` / `holder_key_active` / `holder_key_deactivated`    |
| `GET /status/:id`, `POST <issuer>/status`               | `revoked` (unsigned requests: nothing to refuse; no reason)                                                                      |
