# Verification Sessions API

**Sprint:** S3 · **Requirements:** FR-VER-01, FR-VER-02, NFR-01, NFR-06, NFR-08 · **Decisions:**
[041](../dev-log/decisions.md#decision-041-verification-requests-by-reference-signed-with-a-verifier-attestation),
[042](../dev-log/decisions.md#decision-042-verifier-session-updates-use-short-polling)
**Code:** `backend/src/services/verification-sessions.service.ts`, `verification-session-lifecycle.ts` (THE transitions), `request-object.ts`; `backend/src/routes/verifier.routes.ts` (staff), `verifications.routes.ts` (wallets), `dev-verification.routes.ts` (dev only); `verifier-portal/src/pages/VerifyPage.tsx`, `src/verify/`; wallet `src/verifier/verification-request.ts` (`sendDecline()`)
**Migrations:** `0017_verification_sessions.sql`, `0018_verification_session_lifecycle.sql` · **Tests:** `backend/test/verification-sessions.test.ts`, `verification-session-lifecycle.test.ts`, `dev-verification-routes.test.ts`, `wallet-verifier.test.ts`, `verifier-identity.test.ts`, `verifier-portal/test/verify.test.tsx`, `verifier-portal/e2e/verify.spec.ts`
**Evidence:** `scripts/evidence/s3-verification-request.ps1`

OpenID4VP 1.0 (Final, 9 July 2025), cross-device flow: the request is passed as a QR code (§5.7), by reference (`request_uri`, RFC 9101) and signed; the answer comes by `direct_post` (§8.2). **The request, the answer's arrival and the
lifecycle are built; checking the presentation (`verifyPresentation()`) is the next task:** until then an answer stays `response_received` (in development a dev-only route stands in, §6).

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
        B-->>W: 200 {}; → response_received (checking it: next task)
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
    response_received --> verified: verifyPresentation() (next task) / dev simulate
    response_received --> rejected: verifyPresentation() (next task) / dev simulate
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

| State               | Meaning                                                 | Final | Set by                                                    |
| ------------------- | ------------------------------------------------------- | ----- | --------------------------------------------------------- |
| `pending`           | The QR code is shown                                    |       | creation                                                  |
| `request_retrieved` | A wallet has the request (first fetch)                  |       | `GET request_uri`                                         |
| `response_received` | A presentation came; it is not checked yet              |       | `POST response_uri` with `vp_token`                       |
| `verified`          | The presentation was checked and accepted               | Yes   | `verifyPresentation()` (next task); dev: simulate-outcome |
| `rejected`          | The presentation was checked and refused (`reasonCode`) | Yes   | as above                                                  |
| `declined`          | The wallet answered with an error (`reasonCode`)        | Yes   | `POST response_uri` with `error`                          |
| `expired`           | Not final at `expires_at` (inclusive); ended at its end | Yes   | lazily: the first read or write after the end             |
| `cancelled`         | By staff                                                | Yes   | `POST /verifier/sessions/:id/cancel`                      |

- **One module, one table:** `verification-session-lifecycle.ts` (`TRANSITIONS`). Every transition is a conditional `UPDATE … WHERE id = $1 AND status IN (<allowed from>)` in a transaction that locks the row: of two concurrent answers exactly one wins, the other is
  refused (typed result, never an exception). A database trigger refuses any update of a final session.
- **`version`** starts at 1 and goes up by one with every change of state (a second or third fetch of the request changes only the nonce: no version). `completedAt` is set by every final state (`expired`: `expiresAt`).
- **Lazy expiry** (no scheduler in the backend, so no sweep): the status, the session, the list, a cancel, a fetch of the request and an answer first move what is over to `expired`. **Changed from Decision 041**, where `expired` was computed and never
  stored: a stored expiry changes `version`, so a poll with `sinceVersion` sees it.
- **`outcome_reason_code`:** a short fixed code (`^[a-z][a-z0-9_]{1,39}$`, CHECK) for `verified`, `rejected` and `declined` only. Of a wallet's error: the code if it is one of OpenID4VP 1.0 §8.5 (`access_denied`, `invalid_request`, `invalid_scope`, `invalid_client`,
  `vp_formats_not_supported`, `invalid_request_uri_method`, `invalid_transaction_data`, `wallet_unavailable`), else `wallet_error`. Never the wallet's `error_description`.
- **History:** `verification_session_events` (append-only): session, organisation, from, to, reason code, time. Creation is an entry with `from` = null.

## 3. For staff (verifier portal)

Login for the verifier portal ([verifier-api.md](verifier-api.md) section 2), audience `univault-verifier-portal` (an issuer portal token is 401); administrators and officers; own organisation only: **another organisation's session is the same 404 as an unknown one, never
403**; `Cache-Control: no-store` on every answer.

| Endpoint                                       | Answer                                                                                                       |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `POST /verifier/sessions`                      | `{ "templateId": "…" }` (nothing else) → `201` with the session and, **only here**, `qrContent`              |
| `GET /verifier/sessions?status=active\|recent` | `{ sessions: [...] }`: `active` (default) = not final, newest first; `recent` = final in the last 24 h; ≤ 50 |
| `GET /verifier/sessions/:id`                   | The session (as at creation, without `qrContent`), for the QR page                                           |
| `GET /verifier/sessions/:id/status`            | The waiting screen's view; `?sinceVersion=N` → **`204 No Content`** while the version is still N             |
| `POST /verifier/sessions/:id/cancel`           | The session; only while not final, else `409 VERIFICATION_SESSION_NOT_ACTIVE` with `details.status`          |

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

**Never returned to staff** (tested with a deny-list of keys at any depth): the nonce or its hash, OpenID4VP's `state` value, the handle or its hash, `request_uri` / `response_uri` (after creation), the request object, the `vp_token`, disclosures, KB-JWT, claim values, a wallet's
`error_description`, staff ids or e-mail addresses, the number of fetches.

**Error codes:** `400 VALIDATION_ERROR` (path, query, body), `401` (no token, or another portal's), `404 VERIFICATION_SESSION_NOT_FOUND` (unknown or another organisation's), `409 VERIFICATION_SESSION_NOT_ACTIVE` (cancel of a final one, `details.status`), `429 RATE_LIMITED`,
`503 ISSUER_KEY_UNAVAILABLE` (creation).

## 4. For wallets (no login)

### 4.1 `GET <request_uri>` = `/api/v1/verifications/<handle>/request`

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

### 4.2 How often it can be fetched

**Three times, each time with a new nonce; only the newest counts.** RFC 9101 prefers one-time use (§10.2 d; §11.2.1 for requests with sensitive content) and OpenID4VP says nothing. A request here has no personal data, and an answer lost on a mobile network would
otherwise end the verification in front of the holder (the same reasoning as Decision 032). Making the older nonces worthless keeps what one-time use is for: one request can be answered. Whoever photographs the QR code can use the fetches up: then staff make a new code.

Signed first, handed out only if the session still allows it then: a failure to sign uses up nothing, a cancellation in between wins. The **first** fetch moves `pending` → `request_retrieved` (version + 1, history entry); the second and third renew the nonce
only, while the session is `request_retrieved`. Once an answer came, or the session is final, the request_uri is refused. `HEAD` is refused (405): Express would run the GET.

### 4.3 `POST <response_uri>` (direct_post, §8.2)

`application/x-www-form-urlencoded`, at most 256 KB (`RESPONSE_BODY_LIMIT`), at most 10 parameters; the only route that reads a body. Exactly one of:

| Parameters                                        | Result                                                                    |
| ------------------------------------------------- | ------------------------------------------------------------------------- |
| `vp_token`, `state`                               | `request_retrieved` → `response_received`; `200 {}`                       |
| `error`, `state` (`error_description` is ignored) | `request_retrieved` → `declined`, reason = the whitelisted code; `200 {}` |

- `vp_token` must have the form of a DCQL answer (§8.1): a JSON object of query ids, each with 1 to 10 presentations (strings). **Only its form is read; it is not verified yet** (TODO `verifyPresentation()`, next task), not stored and not logged.
- `state` must be the session's (constant-time comparison). OpenID4VP does not require a wallet to send it with an error (§8.5); UniVault requires it on every answer (§14.3.2: the verifier SHOULD check it), and the wallet sends it.
- **Refusals** (OpenID4VP defines no error answer of the response endpoint; UniVault uses RFC 6749 §5.2's format): `400 { "error": "invalid_request", "error_description": … }` with one of two fixed texts: `The response is malformed` (body, parameters, `vp_token`
  form, not form-encoded, unknown charset) or `This request is not available` (unknown or malformed address, wrong `state`, request never fetched, an answer already came, cancelled, final, or over: **the state does not change**, except that an overdue session is
  first moved to `expired`). `413` for a body that is too large, `429 temporarily_unavailable` (rate limit), `503 temporarily_unavailable`.
- Logged: session id, organisation, from, to, reason code. Never the body, the token, the state or the description.
- **The wallet's Decline** (`sendDecline()`): `error=access_denied&state=…` to the attested response_uri (own platform only), in the background: the holder leaves at once, a network failure changes nothing (the session then expires).

### 4.4 Refusals of the request_uri

Unknown, expired, cancelled, answered, declined, used up, template disabled since, organisation no longer verifying: one answer, `404 VERIFICATION_REQUEST_NOT_AVAILABLE`. A wallet ends on any HTTP error (§5.10.2). Malformed handle `400`; `429 RATE_LIMITED` per IP
(`VERIFICATION_RATE_LIMIT_MAX` per `VERIFICATION_RATE_LIMIT_WINDOW_MINUTES`, both addresses together, default 60 per minute).

## 5. What is stored and logged

- `verification_sessions`: organisation, staff member, template and version, times, status, version, number of fetches, a fixed outcome code. **Nothing of a holder.**
- `verification_session_events` (append-only): session, organisation, from, to, reason code, time.
- **Handle** (256 bits, in both addresses): hash only. RFC 9101 asks for 128 bits or more; the session id (a UUID, 122 random bits) is another value and opens nothing.
- **Nonce:** hash only; in clear it is only in the signed request. **State:** stored as it is, because every request of the session has it.
- The request object is never stored.
- The `vp_token`, disclosures, KB-JWT, claim values and a wallet's `error_description` are never stored or logged.
- Logs: ids, template, number of fetches, from / to state and reason code; the addresses as `/api/v1/verifications/:handle/…`.

## 6. Development only: simulated outcome

`POST /api/v1/dev/verification-sessions/:sessionId/simulate-outcome` `{ "outcome": "verified" | "rejected", "reasonCode"?: "…" }` (default reason `dev_simulated`): moves a session in `response_received` to the outcome, through the lifecycle module, so the portal's waiting screen
can be shown before the backend checks presentations. Mounted only with `DEV_SIMULATE_VERIFICATION=true` and `NODE_ENV` not production (`loadConfig()` refuses the flag in production; the handler refuses again); one start-up warning; verifier login (either role), own
organisation (404 otherwise); `409 VERIFICATION_SESSION_STATE_CONFLICT` with `details.status` from any other state. **Remove it with `verifyPresentation()`.**

## 7. Limitations

- **No encryption of the answer** (`direct_post.jwt`): TLS only. Required by HAIP 1.0 §5.1; next to add.
- **Relay (session fixation, §14.2):** somebody can send a holder the QR code of another place. `direct_post` across devices cannot detect it. What helps: the holder is shown who asks, sessions live 5 minutes, and the QR code can be cancelled.
- **No `wallet_nonce`:** the request is not bound to one wallet.
- **HAIP 1.0:** no `x509_hash` and no `x5c` (§5), no encrypted answer (§5, §5.1), issuers sign with RS256 (§7). UniVault does not claim conformance.
- Whoever sees the QR code can read the request: a template's name of claims and who asks. Nothing personal.
- Sessions and their history are not deleted (backlog).
- **Updates by short polling** (Decision 042), not pushed: up to one poll interval (2–3 s) of delay; a `204` keeps unchanged polls cheap. Server-Sent Events are future work.
- An answer that came in time but is not checked before `expires_at` expires with the session (until `verifyPresentation()` checks it at once).
