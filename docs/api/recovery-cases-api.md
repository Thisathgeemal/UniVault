# Recovery cases API (lost device)

**Sprint:** S4 (13 Dec 2026; recovery requests 14 Dec) · **Requirements:** FR-WAL-04, NFR-08 · **Decisions:** 085, 086, 087, 091
**Code:** `backend/src/routes/recovery-cases.routes.ts`, `backend/src/services/recovery-cases.service.ts` · **Migration:**
`0029_device_recovery.sql` · **Tests:** `backend/test/recovery-cases.test.ts` · **Design:** [device-recovery.md](../security/device-recovery.md)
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

| Method and path                                                    | Who                     | Success                        |
| ------------------------------------------------------------------ | ----------------------- | ------------------------------ |
| `POST /api/v1/recovery-cases`                                      | officer, admin          | 201 case, `Location`           |
| `GET /api/v1/recovery-cases?status=&cursor=&limit=`                | officer, admin          | 200 `{ cases, nextCursor }`    |
| `GET /api/v1/recovery-cases/:caseId`                               | officer, admin          | 200 case                       |
| `GET /api/v1/recovery-cases/:caseId/events`                        | officer, admin          | 200 `{ events }` (the audit)   |
| `POST /api/v1/recovery-cases/:caseId/approve`                      | admin, not the opener   | 200 `{ recoveryCase, offers }` |
| `POST /api/v1/recovery-cases/:caseId/offers/:credentialId/refresh` | admin                   | 200 `{ recoveryCase, offer }`  |
| `POST /api/v1/recovery-cases/:caseId/cancel`                       | the opener, or an admin | 200 case                       |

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
      "replacementCredentialId": null,
      "offer": null,
      "redeemedAt": null
    }
  ],
  "recoveryRequest": { "codeHint": "RQ-····-9QX2", "status": "open" }
}
```

`recoveryRequest` is `null` without a linked request; otherwise the code's LAST group only and the request's status (`open`,
`fulfilled`, `cancelled`, `expired`).

After approval each credential has `replacementCredentialId` and `offer: { offerId, status, expiresAt }` (status as in
[credential-offers-api.md](credential-offers-api.md): `active`, `redeemed`, `expired`, `invalidated`).

### 3.2 List

`status` (optional: `opened`, `approved`, `completed`, `cancelled`, `expired`), `limit` 1–100 (default 20), `cursor` (the previous
page's `nextCursor`; opaque, checked strictly: 400 `INVALID_CURSOR`). Newest first. A row: `id`, `status`, `identityCheckMethod`,
`openedBy`, `openedAt`, `expiresAt`, `credentialCount` (no reference, no credential ids).

### 3.3 Approve

An administrator who did not open the case; the case must be `opened`. ONE transaction: per credential revoke (`device_lost`), the
holder key deactivated, a pending replacement (same claims snapshot, type, schema version and expiry; `replacesCredentialId` = the old
one), an offer. Response:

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

### 3.6 Audit

`GET …/:caseId/events` → `{ events: [{ eventType, staff: { id, displayName } | null, credentialIds, itemCount, createdAt }] }` in the
order written. Types: `case_opened` (credential ids), `approval_refused`, `case_approved`, `keys_deactivated` (count only),
`credentials_revoked` (old ids), `offers_created` (replacement ids), `offer_refreshed` (replacement id), `replacement_redeemed`
(replacement id; staff null), `case_completed`, `case_cancelled`, `case_expired` (staff null). Never the reference.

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
| 401    | `UNAUTHENTICATED` (and others of the auth middleware)                                                     | No token, an invalid one, or a verifier-portal token                                         |
| 403    | `FORBIDDEN`                                                                                               | Not an issuer role; an officer approving or refreshing; an officer cancelling another's case |
| 403    | `SELF_APPROVAL_FORBIDDEN`                                                                                 | The administrator opened the case (recorded as `approval_refused`)                           |
| 404    | `RECOVERY_REQUEST_NOT_FOUND`                                                                              | Open with a `recoveryRequestCode` of no open request (unknown, closed, expired: one answer)  |
| 404    | `RECOVERY_CASE_NOT_FOUND`                                                                                 | No such case, or another organisation's                                                      |
| 404    | `CREDENTIAL_NOT_FOUND`                                                                                    | A credential that does not exist or is another organisation's; not in this case (refresh)    |
| 409    | `CREDENTIAL_ALREADY_REVOKED`, `CREDENTIAL_SUPERSEDED`, `CREDENTIAL_NOT_RECOVERABLE`, `CREDENTIAL_EXPIRED` | The credential cannot be recovered (`details.credentialId`)                                  |
| 409    | `CREDENTIAL_IN_RECOVERY_CASE`                                                                             | It is already in an open or approved case                                                    |
| 409    | `RECOVERY_CASE_EXPIRED`                                                                                   | Approve or cancel after the case expired                                                     |
| 409    | `RECOVERY_CASE_NOT_OPEN`                                                                                  | Approve / cancel a case that is not `opened`; refresh one that is not `approved`             |
| 409    | `OFFER_STILL_ACTIVE`                                                                                      | Refresh while the current offer can still be used                                            |
| 409    | `REPLACEMENT_ALREADY_REDEEMED`                                                                            | Refresh after the new phone collected it                                                     |
| 429    | `RATE_LIMITED`                                                                                            | Over the per-staff limit                                                                     |

## 6. What the old key gets elsewhere (Decision 086)

| Where                                                   | Answer                                                                                                                           |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `POST <issuer>/token` (DPoP by the old key)             | 400 `{ "error": "invalid_dpop_proof", "error_description": "This key was deactivated: the wallet must use a new key" }`          |
| `POST <issuer>/credential` (proof by the old key)       | 400 `invalid_proof`, same description                                                                                            |
| Live status channel (`subscribe` proven by the old key) | `{ "type": "subscribed", "accepted": 0, "rejected": 0, "deactivated": ["<id>"] }` ([status-events-api.md](status-events-api.md)) |
| Verification                                            | `credential_revoked`; with a status that still looks valid: `holder_binding` / `holder_key_active` / `holder_key_deactivated`    |
| `GET /status/:id`, `POST <issuer>/status`               | `revoked` (unsigned requests: nothing to refuse; no reason)                                                                      |
