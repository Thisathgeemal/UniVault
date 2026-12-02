# Verification Sessions API

**Sprint:** S3 · **Requirements:** FR-VER-01, FR-VER-02, NFR-01, NFR-06, NFR-08 · **Decision:**
[041](../dev-log/decisions.md#decision-041-verification-requests-by-reference-signed-with-a-verifier-attestation)
**Code:** `backend/src/services/verification-sessions.service.ts`, `request-object.ts`; `backend/src/routes/verifier.routes.ts` (staff), `verifications.routes.ts` (wallets); `verifier-portal/src/pages/VerifyPage.tsx`, `src/verify/`
**Migration:** `0017_verification_sessions.sql` · **Tests:** `backend/test/verification-sessions.test.ts`, `verifier-identity.test.ts`, `verifier-portal/test/verify.test.tsx`, `verifier-portal/e2e/verify.spec.ts`
**Evidence:** `scripts/evidence/s3-verification-request.ps1`

OpenID4VP 1.0 (Final, 9 July 2025), cross-device flow: the request is passed as a QR code (§5.7), by reference (`request_uri`, RFC 9101) and signed; the answer comes by `direct_post` (§8.2). **Part 1: the request. Checking the answer is
the next task.**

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
    loop every 3 s while open
        P->>B: GET /verifier/sessions/:id
        B-->>P: status, expiresAt, serverTime
    end
    H->>W: scan: openid4vp://?client_id=…&request_uri=…
    W->>B: GET request_uri
    B->>B: open? new nonce, sign with the verifier key,<br/>platform attests that key
    B-->>W: request object (JWS), status request_fetched
    W->>B: GET /.well-known/univault-platform
    W->>W: check attestation, signature, client_id, query
    W-->>B: POST response_uri (next task: 501 for now)
```

## 2. For staff (verifier portal)

Login for the verifier portal ([verifier-api.md](verifier-api.md) section 2); administrators and officers; own organisation only; `no-store`.

| Endpoint                             | Answer                                                                                          |
| ------------------------------------ | ----------------------------------------------------------------------------------------------- |
| `POST /verifier/sessions`            | `{ "templateId": "…" }` (nothing else) → `201` with the session and, **only here**, `qrContent` |
| `GET /verifier/sessions/:id`         | The session, for polling                                                                        |
| `POST /verifier/sessions/:id/cancel` | The session; only while open, else `409 VERIFICATION_SESSION_NOT_ACTIVE` with `details.status`  |

```json
{
  "sessionId": "1c2602a2-baf8-494f-83cb-a6a3f49baa1c",
  "templateId": "employment-verification",
  "templateVersion": 1,
  "status": "pending",
  "createdAt": "2026-12-02T08:00:00.400Z",
  "expiresAt": "2026-12-02T08:05:00.000Z",
  "fetchedAt": null,
  "completedAt": null,
  "serverTime": "2026-12-02T08:00:00.400Z",
  "qrContent": "openid4vp://?client_id=verifier_attestation%3Ahttps%3A%2F%2F…%2Fverifiers%2Fagency-a&request_uri=https%3A%2F%2F…%2Fverifications%2F<handle>%2Frequest"
}
```

- `qrContent`: the scheme `openid4vp://` (§13.1.2), `client_id` and `request_uri`, URL-encoded. No `request_uri_method`: the wallet uses GET (§5.1). `post` (§5.10) would let the wallet send a `wallet_nonce`; future work.
- A missing key of the verifier or the platform is `503 ISSUER_KEY_UNAVAILABLE` at creation, not on the holder's phone.

### Status

| Status                 | Meaning                                                            | Stored                                          |
| ---------------------- | ------------------------------------------------------------------ | ----------------------------------------------- |
| `pending`              | The QR code is shown                                               | Yes                                             |
| `request_fetched`      | A wallet has the request                                           | Yes                                             |
| `response_received`    | An answer came (next task)                                         | Yes                                             |
| `verified`, `rejected` | The answer was checked (next task); final                          | Yes                                             |
| `cancelled`            | By staff; final                                                    | Yes                                             |
| `expired`              | Open (`pending`, `request_fetched`) and `now >= expires_at`; final | **Computed**, never stored (as in Decision 013) |

## 3. For wallets (no login)

### 3.1 `GET <request_uri>` = `/api/v1/verifications/<handle>/request`

`200`, `Content-Type: application/oauth-authz-req+jwt` (§5.10.1), `Cache-Control: no-store`, a compact JWS.

**Header:** `alg` `ES256`, `typ` `oauth-authz-req+jwt` (§5), `kid`, `jwt` = the verifier attestation (§12).

| Claim             | Value                                                                                                | Section       |
| ----------------- | ---------------------------------------------------------------------------------------------------- | ------------- |
| `response_type`   | `vp_token`                                                                                           | 5.6           |
| `response_mode`   | `direct_post`                                                                                        | 8.2           |
| `response_uri`    | `<PUBLIC_BASE_URL>/api/v1/verifications/<handle>/response`; no `redirect_uri`                        | 8.2           |
| `client_id`       | `verifier_attestation:` + the verifier identifier; the same as in the QR code                        | 5.9.3, 5.10.1 |
| `nonce`           | 32 random bytes, Base64URL; new with every fetch                                                     | 5.2, 14.1.2   |
| `state`           | 32 random bytes, Base64URL                                                                           | 5.2, 14.3.2   |
| `dcql_query`      | `toDcqlQuery()` of the session's template and version ([templates.md](../verification/templates.md)) | 5.1, 6        |
| `client_metadata` | `vp_formats_supported`: `dc+sd-jwt` with `sd-jwt_alg_values` `RS256` and `kb-jwt_alg_values` `ES256` | 5.1, B.3.4    |
| `aud`             | `https://self-issued.me/v2`                                                                          | 5.8           |
| `iat`, `exp`      | `exp` = the end of the session                                                                       | RFC 9101      |

No `iss` (§5: a wallet ignores it).

**Verifier attestation** (`typ` `verifier-attestation+jwt`, signed by the **platform** key): `iss` the platform, `sub` the verifier identifier (= `client_id` without its prefix), `iat`, `exp` (= the request's), `cnf.jwk` the key that signed the request,
`redirect_uris` with exactly this `response_uri` (§5.9.3, §8.2), and what UniVault says about the verifier: `display_name`, `display_name_si`, `legal_name`, `website`, `privacy_policy_url`, `purpose`, `verification_status`. No staff, contact or registration number.

### 3.2 How often it can be fetched

**Three times, each time with a new nonce; only the newest counts.** RFC 9101 prefers one-time use (§10.2 d; §11.2.1 for requests with sensitive content) and OpenID4VP says nothing. A request here has no personal data, and an answer lost on a mobile network would
otherwise end the verification in front of the holder (the same reasoning as Decision 032). Making the older nonces worthless keeps what one-time use is for: one request can be answered. Whoever photographs the QR code can use the fetches up: then staff make a new code.

Signed first, handed out only if the session is still open then: a failure to sign uses up nothing, a cancellation in between wins. `HEAD` is refused (405): Express would run the GET.

### 3.3 `POST <response_uri>`: not implemented yet

Checks that the session is open, then `501 NOT_IMPLEMENTED`. **The body is not read, stored or logged.**

### 3.4 Refusals

Unknown, expired, cancelled, answered, used up, template disabled since, organisation no longer verifying: one answer, `404 VERIFICATION_REQUEST_NOT_AVAILABLE`. A wallet ends on any HTTP error (§5.10.2). Malformed handle `400`; `429 RATE_LIMITED` per IP
(`VERIFICATION_RATE_LIMIT_MAX` per `VERIFICATION_RATE_LIMIT_WINDOW_MINUTES`, both addresses together, default 60 per minute).

## 4. What is stored and logged

- `verification_sessions`: organisation, staff member, template and version, times, status, number of fetches. **Nothing of a holder.**
- **Handle** (256 bits, in both addresses): hash only. RFC 9101 asks for 128 bits or more; the session id (a UUID, 122 random bits) is another value and opens nothing.
- **Nonce:** hash only; in clear it is only in the signed request. **State:** stored as it is, because every request of the session has it.
- The request object is never stored.
- Logs: ids, template, number of fetches; the addresses as `/api/v1/verifications/:handle/…`.

## 5. Limitations

- **No encryption of the answer** (`direct_post.jwt`): TLS only. Required by HAIP 1.0 §5.1; next to add.
- **Relay (session fixation, §14.2):** somebody can send a holder the QR code of another place. `direct_post` across devices cannot detect it. What helps: the holder is shown who asks, sessions live 5 minutes, and the QR code can be cancelled.
- **No `wallet_nonce`:** the request is not bound to one wallet.
- **HAIP 1.0:** no `x509_hash` and no `x5c` (§5), no encrypted answer (§5, §5.1), issuers sign with RS256 (§7). UniVault does not claim conformance.
- Whoever sees the QR code can read the request: a template's name of claims and who asks. Nothing personal.
- Sessions are not deleted (backlog).
