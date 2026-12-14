# Recovery requests API (the new phone's mailbox)

**Sprint:** S4 (14 Dec 2026) · **Requirement:** FR-WAL-04 · **Decision:** 091 · **Code:** `backend/src/routes/wallet-recovery.routes.ts`,
`backend/src/services/recovery-requests.service.ts` · **Migration:** `0031_recovery_requests.sql` · **Tests:**
`backend/test/recovery-requests.test.ts` · **Design:** [device-recovery.md §10](../security/device-recovery.md#10-the-holders-side-the-recovery-request-decision-091)
· **Wallet client:** `wallet/src/recovery/mailbox.ts`

## 1. Purpose

A holder who lost their phone sets up UniVault on a new one and creates a **recovery request**: a pseudonymous mailbox identified by
a short public code (`RQ-XXXX-XXXX`) and owned by a key that never leaves the new phone. Staff of each issuer link their recovery case
to it ([recovery-cases-api.md §3.1](recovery-cases-api.md#31-open)); when a case is approved, the replacement offers are attached to
the request and the new phone collects them with a signed poll. There is no account and no identity data.

No login. Rate limit per IP: `RECOVERY_REQUEST_RATE_LIMIT_MAX` (30) per `RECOVERY_REQUEST_RATE_LIMIT_WINDOW_MINUTES` (1) → 429
`RATE_LIMITED`. Every answer `Cache-Control: no-store`. JSON members in snake_case (like OpenID4VCI).

## 2. Endpoints

| Method and path                                    | Proof             | Success                               |
| -------------------------------------------------- | ----------------- | ------------------------------------- |
| `POST /api/v1/wallet/recovery-requests`            | none              | 201 `{ id, public_code, expires_at }` |
| `GET /api/v1/wallet/recovery-requests/:id`         | `DPoP` (htm GET)  | 200 `{ status, expires_at, items }`   |
| `POST /api/v1/wallet/recovery-requests/:id/cancel` | `DPoP` (htm POST) | 200 `{ status }`                      |

### 2.1 Create

```json
{ "request_public_jwk": { "kty": "EC", "crv": "P-256", "x": "…", "y": "…" } }
```

An EC P-256 PUBLIC key (`validateHolderPublicJwk()`; a private member, another curve or another member → 400 `VALIDATION_ERROR`).
A key already used for a request → 409 `RECOVERY_REQUEST_KEY_USED` (one key, one request). Answer:

```json
{ "id": "3f2c9a4e-…", "public_code": "RQ-7K3M-9QX2", "expires_at": "2026-12-21T05:00:00.000Z" }
```

The code: `RQ-` + 7 random Crockford base32 characters + a Luhn mod 32 check character, grouped 4 + 4 (`readRecoveryCode()` of
`@univault/claims-validation`). It is a label, not a secret. The request expires after `RECOVERY_REQUEST_TTL_HOURS` (168).

### 2.2 Poll

Header `DPoP: <JWS>` signed by the request key:

| Part    | Member | Value                                                                     |
| ------- | ------ | ------------------------------------------------------------------------- |
| header  | `typ`  | `dpop+jwt`                                                                |
| header  | `alg`  | `ES256`                                                                   |
| header  | `jwk`  | the request's public key (its RFC 7638 thumbprint must be the stored one) |
| payload | `htm`  | `GET` (poll) / `POST` (cancel)                                            |
| payload | `htu`  | `PUBLIC_BASE_URL` + `/api/v1/wallet/recovery-requests/:id` (+ `/cancel`)  |
| payload | `iat`  | now, ± 60 s                                                               |
| payload | `jti`  | random, ≥ 16 bytes; never seen before (stored in `issuance_dpop_proofs`)  |

Answer:

```json
{
  "status": "open",
  "expires_at": "2026-12-21T05:00:00.000Z",
  "items": [
    {
      "item_id": "Q2xb7k0m1nA4sP9rT3uV6w",
      "issuer_name": "Serendib Trading",
      "credential_type": "EmploymentCredential",
      "case_status": "approved",
      "offer": "openid-credential-offer://?credential_offer=…",
      "restored": false,
      "replaced": {
        "credential_type": "EmploymentCredential",
        "deactivated_at": "2026-12-14T05:12:00.000Z"
      }
    }
  ]
}
```

- One item per credential of every case linked to the request (several issuers possible). `item_id` is stable (a hash of case and
  credential), never a database id.
- `case_status`: `opened`, `approved`, `completed`, `cancelled`, `expired` (an overdue opened case is shown `expired`).
- `offer`: only for an approved, not yet collected item: the attached offer while usable, otherwise a NEW one (the old one is
  invalidated `replaced`). `null` otherwise. The first answer with offers of a case is audited `offers_collected`.
- `replaced`: when the old phone's key was switched off (the approval); `null` before.
- `restored`: the replacement was collected (by this or another wallet).

### 2.3 Cancel

Same proof (htm `POST`, htu `…/cancel`). The request becomes `fulfilled` if any linked case completed, else `cancelled`; its attached
offers are deleted. Idempotent: a closed request answers its status.

## 3. Errors

| Status | Code                             | When                                                                                             |
| ------ | -------------------------------- | ------------------------------------------------------------------------------------------------ |
| 400    | `VALIDATION_ERROR`               | Create: not a public P-256 JWK, extra members                                                    |
| 401    | `RECOVERY_REQUEST_PROOF_INVALID` | Poll / cancel: no proof, a bad signature, `typ`, `alg`, `htm`, `htu`, `iat`, or a replayed `jti` |
| 404    | `RECOVERY_REQUEST_NOT_FOUND`     | Unknown id, expired, or a proof by another key: ONE answer for all                               |
| 409    | `RECOVERY_REQUEST_KEY_USED`      | Create with a key that already has a request                                                     |
| 429    | `RATE_LIMITED`                   | Over the per-IP limit                                                                            |

## 4. Privacy

- Stored: the public key and thumbprint, the code, times and status; links to cases; offers sealed with the data key
  `recovery-mailbox` (AES-256-GCM). No name, claim, device or IP address.
- Logged: the request id and the action (and counts at debug). Never the code in full (at most `RQ-····-XXXX`), a key, a proof or
  an offer.
- Expired requests are closed by the purge scheduler (`request_expired`), and their sealed offers deleted.
