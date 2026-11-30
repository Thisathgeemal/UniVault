# Credential Status API

**Sprint:** S2 (Sprint 1 carry-over) · **Component:** backend
(`src/routes/status.routes.ts`, `src/routes/issuer-status.routes.ts`, `src/services/credential-status.ts`,
`src/services/status-response.ts`) · wallet (`src/status/status-client.ts`)
**Requirement:** FR-BAK-01 · **Decisions:** [013](../dev-log/decisions.md#decision-013-per-credential-status-endpoint-ietf-token-status-list-as-future-work),
[033](../dev-log/decisions.md#decision-033-per-issuer-signed-batch-status-pull-via-post)
**Tests:** `backend/test/credential-status.test.ts`, `backend/test/issuer-status.test.ts`,
`wallet/test/status-client.test.ts`, `backend/test/wallet-receive.test.ts` · **Evidence:** `scripts/evidence/s1-status.ps1`,
`scripts/evidence/s2-status-batch.ps1`

## 1. Purpose

Verifiers (and the wallet) need to know whether a credential is still good **now**: a
signature check alone can't tell that it was revoked or replaced after it was issued.
Every signed credential carries its own status address:

```json
"jti": "5f8c1e6d-586b-4547-9fd9-68830ffa8638",
"status": { "status_uri": "<PUBLIC_BASE_URL>/api/v1/status/5f8c1e6d-586b-4547-9fd9-68830ffa8638" }
```

`jti` is the credential ID and is always visible (never a disclosure). The verifier calls
`status_uri` and gets one of four answers.

## 2. Endpoints

| Method | Path                               | Auth              | For       | Answer                                                      |
| ------ | ---------------------------------- | ----------------- | --------- | ----------------------------------------------------------- |
| GET    | `/api/v1/status/:credentialId`     | **None** (public) | Verifiers | One credential, JSON (sections 3 to 9)                      |
| POST   | `/api/v1/issuers/:issuerId/status` | **None** (public) | Wallets   | Up to 50 credentials of one issuer, signed (**section 11**) |

Both get the status from one function (`publicStatus()` in `credential-status.ts`, which applies the visibility rule and
`effectiveStatus()`), so they cannot disagree; a test compares them for every kind of credential. The rest of this section
and sections 3 to 9 describe the GET endpoint, which the batch endpoint did not change.

`:credentialId` must be a UUID (the `credential_records.id` format); anything else is
`400 VALIDATION_ERROR`.

## 3. Response `200`

Exactly these four keys, nothing else:

```json
{
  "credentialId": "5f8c1e6d-586b-4547-9fd9-68830ffa8638",
  "status": "valid",
  "expiresAt": "2027-11-24T09:34:18.000Z",
  "checkedAt": "2026-11-24T09:34:19.063Z"
}
```

| Field          | Meaning                                                                   |
| -------------- | ------------------------------------------------------------------------- |
| `credentialId` | The ID that was asked for (the SD-JWT's `jti`)                            |
| `status`       | `valid`, `revoked`, `superseded` or `expired` (section 4)                 |
| `expiresAt`    | The credential's expiry; always equal to the SD-JWT `exp` (whole seconds) |
| `checkedAt`    | When the server worked out the status (its clock)                         |

**Never returned:** revocation reason or note, replacement credential ID, holder data,
issuer staff, or the times of status changes.

## 4. Status rules

**Visibility rule: only signed credentials have a public status.** A credential that was
never signed (`issued_at IS NULL`: `signCredential()` sets it at wallet redemption) never
reached a wallet, so the endpoint answers exactly as for an unknown ID. That covers
`pending` credentials **and credentials revoked while pending**. The rule is applied in
the status service, not in `effectiveStatus()`. The issuer API still shows `revoked`
for those credentials.

For a signed credential, one shared pure function, `effectiveStatus(record, now)` in
`src/services/credential-status.ts`, decides the status. The issuer portal uses the same
function for the `effectiveStatus` field of its credential metadata, so the portal and
the public endpoint can't disagree.

| Stored status                                   | Expiry             | Public status          | Notes                                        |
| ----------------------------------------------- | ------------------ | ---------------------- | -------------------------------------------- |
| `revoked` (after signing)                       | any                | `revoked`              | Precedence 1: wins over everything           |
| `superseded`                                    | any                | `superseded`           | Precedence 2: wins over expiry               |
| `valid`                                         | `now >= expiresAt` | `expired`              | Precedence 3: **inclusive** boundary         |
| `valid`                                         | `now < expiresAt`  | `valid`                | Precedence 4                                 |
| `pending`                                       | any                | **404** (not revealed) | Never signed                                 |
| `revoked`, never signed (revoked while pending) | any                | **404** (not revealed) | Never signed; the issuer API shows `revoked` |

- **`expired` is computed, never stored.** The database keeps `status = 'valid'` and
  `expires_at`; nothing writes `expired`.
- **Boundary:** at exactly `expiresAt` the credential is already expired, as with the JWT
  `exp` rule. One second earlier it is valid.
- A credential **revoked after signing** reports `revoked`. One **revoked while pending**
  gets the 404, because no verifier can hold it.
- The clock is injected (`createApp(config, logger, { now })`), so tests set the time; the
  logic never calls `Date.now()`.

## 5. Errors

All in the standard error format `{ "error": { code, message, details?, requestId } }`.

| Situation                                                                    | Status | Code                          |
| ---------------------------------------------------------------------------- | ------ | ----------------------------- |
| `:credentialId` is not a UUID                                                | 400    | `VALIDATION_ERROR`            |
| Unknown ID, or a credential never signed (pending, or revoked while pending) | 404    | `CREDENTIAL_STATUS_NOT_FOUND` |
| Too many requests from this IP                                               | 429    | `RATE_LIMITED`                |
| No database connected                                                        | 503    | `STATUS_UNAVAILABLE`          |

**Unknown and never-signed look identical:** same status, same body (only `requestId`
differs), same headers, and the same code path (one primary-key query, then the same
error). The ID is not echoed back. Any other method or path under `/status` is a
`404 NOT_FOUND` whose message names the route template, not the ID.

```json
{
  "error": {
    "code": "CREDENTIAL_STATUS_NOT_FOUND",
    "message": "No status is available for this credential",
    "requestId": "…"
  }
}
```

## 6. Headers and CORS

| Header                         | Value                              | Why                                                  |
| ------------------------------ | ---------------------------------- | ---------------------------------------------------- |
| `Cache-Control`                | `no-store` (also on 4xx responses) | A revocation must be seen at once, not from a cache  |
| `Content-Type`                 | `application/json; charset=utf-8`  |                                                      |
| `Access-Control-Allow-Origin`  | `*`                                | Any verifier web app may read it from its own origin |
| `Cross-Origin-Resource-Policy` | `cross-origin`                     | Overrides helmet's `same-origin` for this route only |

**CORS:** this route only, `GET` only, no cookies or credentials (no
`Access-Control-Allow-Credentials`). Allowed request header: `X-Request-ID`. Every other
route keeps the `CORS_ORIGINS` allow-list (an unknown origin gets `403
CORS_ORIGIN_NOT_ALLOWED`).

## 7. Rate limit

Per client IP, in memory (like the login limiter):

| Variable                           | Default | Meaning                    |
| ---------------------------------- | ------- | -------------------------- |
| `STATUS_RATE_LIMIT_MAX`            | 60      | Requests per window per IP |
| `STATUS_RATE_LIMIT_WINDOW_MINUTES` | 1       | Window length in minutes   |

Exceeded → `429 RATE_LIMITED` with `RateLimit` headers (IETF draft-8). Malformed and
unknown IDs count too, which slows down ID guessing (IDs are random UUID v4, 122 bits).
Several backend instances would need a shared store.

## 8. Privacy

| Rule                                  | How                                                                                                                                                                          |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Minimal answer                        | Four keys only; no reason, note, replacement, holder or staff data                                                                                                           |
| Never-signed credentials not revealed | Pending and revoked-while-pending: same 404 as an unknown ID                                                                                                                 |
| Lookups not stored                    | Nothing is written to the database                                                                                                                                           |
| Lookups logged at **debug** only      | `{ credentialId, result }`; the request log line and 4xx lines of this route are debug too (CORS preflights included); a 429 stays a warning                                 |
| No IPs in logs                        | The request serializer logs `id`, `method`, `url` only                                                                                                                       |
| No credential IDs in URLs in logs     | For this route, `url` is the template `/api/v1/status/:credentialId` on every level (request lines, 4xx, the 429 warning). Only the debug lookup line carries `credentialId` |
| Known trade-off                       | The issuer can see which credential is checked and when, and `jti` is the same at every verifier (correlatable). See Decision 013                                            |

## 9. Examples (from `scripts/evidence/s1-status.ps1`)

```json
{"credentialId":"5f8c1e6d-…","status":"valid","expiresAt":"2027-11-24T09:34:18.000Z","checkedAt":"2026-11-24T09:34:19.063Z"}
{"credentialId":"6331d494-…","status":"revoked","expiresAt":"2027-11-24T09:34:18.000Z","checkedAt":"2026-11-24T09:34:19.095Z"}
{"credentialId":"c6b4db1e-…","status":"superseded","expiresAt":"2027-11-24T09:34:18.000Z","checkedAt":"2026-11-24T09:34:19.120Z"}
{"credentialId":"85945b3b-…","status":"expired","expiresAt":"2026-11-24T09:33:19.000Z","checkedAt":"2026-11-24T09:34:19.191Z"}
```

The expired example was made with the development-only `simulate-expiry` route
([credentials-api.md](credentials-api.md) section 6.4).

## 10. Not in scope yet

- **Token Status List** (draft-ietf-oauth-status-list), which hides lookups from the
  issuer: future work (Decision 013).
- **Verifier authentication** (Sprint 3): the endpoint stays public by design.

## 11. Batch status for wallets: POST `<credential issuer identifier>/status`

A wallet asks an issuer about the credentials it holds **from that issuer**. The path follows the issuer identifier scheme of
Decision 029: `<PUBLIC_BASE_URL>/api/v1/issuers/<issuerId>/status`. It is advertised in the issuer metadata
([openid4vci-api.md](openid4vci-api.md) §4.1) as `univault_status_endpoint`. That parameter is **UniVault's own**: OpenID4VCI 1.0
section 12.2.4 allows additional parameters, and wallets that do not know one must ignore it. A wallet does not build the path itself.

```mermaid
sequenceDiagram
    autonumber
    participant W as Wallet
    participant I as Issuer (backend)
    Note over W: one issuer, ids of its credentials, at most 50 per request
    W->>I: GET /.well-known/openid-credential-issuer/api/v1/issuers/:id
    I-->>W: credential_issuer, univault_status_endpoint (own origin only)
    W->>I: GET /.well-known/jwt-vc-issuer/api/v1/issuers/:id, then jwks_uri
    I-->>W: the issuer's RS256 keys
    W->>I: POST …/issuers/:id/status { nonce, credentialIds } (no login)
    I->>I: rate limit, validate, issuer known?, active signing key
    I->>I: one query (this issuer, these ids), publicStatus() for every id
    I-->>W: 200 application/jwt: JWS { iss, iat, exp, nonce, statuses }
    W->>W: signature (kid in the JWKS), typ, iss, its own nonce, iat and exp (10 minutes)
    W->>W: exactly the ids asked for, each once
    Note over W: any failed check: StatusError, no status is used
```

### 11.1 Why POST and not GET

- **Credential ids stay out of URLs**, and so out of access logs, proxies, browser histories and referrers. `jti` is the same at every
  verifier, so a list of them identifies a person's wallet.
- 50 UUIDs are about 2 KB: near the limits of some servers for a URL.
- Nothing may cache the answer; a POST is not cached by default.

It changes nothing on the server, and repeating it is safe.

### 11.2 Request

```json
{
  "nonce": "q7Zk3vBn0fWc8TjLx5HsRA",
  "credentialIds": ["5f8c1e6d-586b-4547-9fd9-68830ffa8638", "…"]
}
```

`nonce`: chosen by the wallet at random for this one request, 16 to 64 bytes in Base64URL without padding (22 to 86 characters); required. The server
returns it in the signed answer and does nothing else with it: not stored, not logged, not checked for reuse (that is the wallet's part).

`credentialIds`: 1 to 50 **different** UUIDs (compared without case), at most 16 KB. Anything else refuses the **whole** request. No message repeats an id or the nonce.

### 11.3 Response `200`

`Content-Type: application/jwt`, `Cache-Control: no-store`. The body is a compact JWS:

```
header   { "alg": "RS256", "typ": "univault-status+jwt", "kid": "<the issuer's active key>" }
payload  {
           "iss": "https://api.example.lk/api/v1/issuers/employer-a",
           "iat": 1796024291,
           "exp": 1796024591,
           "nonce": "q7Zk3vBn0fWc8TjLx5HsRA",
           "statuses": [ { "credentialId": "5f8c1e6d-…", "status": "valid" }, … ]
         }
```

| Member     | Meaning                                                                                          |
| ---------- | ------------------------------------------------------------------------------------------------ |
| `iss`      | The credential issuer identifier, character by character                                         |
| `iat`      | The server's time, taken **before** the query, so the answer never claims to be newer than it is |
| `exp`      | `iat` + 300 s: a bound for whoever keeps the answer, **not** how long a status stays true        |
| `nonce`    | The request's nonce: proves that the answer was made for this request, after it was sent         |
| `statuses` | One entry per id, in the order asked for, exactly `credentialId` (as it was sent) and `status`   |
| `status`   | `valid`, `revoked`, `superseded`, `expired` (the rules of section 4) or `unknown`                |

**`unknown`** is the answer for an id that does not exist, belongs to another issuer, or was never signed (pending, or revoked while
pending). The three are the same output by the same code: one query for the whole request (this issuer, these ids), then one function per id.

**Never returned:** what section 3 lists, and the expiry (the wallet has it, signed, in the credential).

**The signature** is by the issuer's active key, the one that signs credentials; the keys are those `jwt-vc-issuer` points to. So the answer
does not depend on TLS alone (a proxy that ends TLS, a tunnel in development) and shows later who made it.

**`typ`:** IANA's media types were searched on 30 Nov 2026. None means this: `statuslist+jwt` is the Token Status List's bit list,
`token-introspection+jwt` (RFC 9701) is about OAuth tokens, `trust-mark-status-response+jwt` about OpenID Federation trust marks. So the `typ` is
UniVault's own (explicit typing, RFC 8725 section 3.11) and the media type the registered one of every JWT (RFC 7519). **Whoever verifies
anything of an issuer must require its `typ`**, because one key signs credentials (`dc+sd-jwt`) and these answers. The wallet does, in both directions, with
tests in which only the `typ` is wrong: its receive flow refuses a status answer as a credential, its status client a credential as a status answer.

### 11.4 Errors

API error format, `no-store`.

| Situation                                                                                       | Status | Code                     |
| ----------------------------------------------------------------------------------------------- | ------ | ------------------------ |
| No, empty, too many, malformed or duplicate ids; no or a malformed nonce; a malformed issuer id | 400    | `VALIDATION_ERROR`       |
| The body is not JSON                                                                            | 400    | `INVALID_JSON`           |
| Unknown issuer                                                                                  | 404    | `ISSUER_NOT_FOUND`       |
| Body over 16 KB (more than about 400 ids)                                                       | 413    | `PAYLOAD_TOO_LARGE`      |
| Too many requests from this IP                                                                  | 429    | `RATE_LIMITED`           |
| The issuer has no usable signing key (none, or it cannot be loaded)                             | 503    | `ISSUER_KEY_UNAVAILABLE` |
| No database connected                                                                           | 503    | `STATUS_UNAVAILABLE`     |

### 11.5 Rate limit, CORS, logs

- **Rate limit:** the values of section 7, per client IP, with a counter of its own. **One request counts one, whatever its number of ids**, refused
  requests included; it is counted before the body is read. So one address can ask for at most 60 × 50 ids a minute; ids are random (122 bits).
- **CORS:** any origin, `POST` only, request headers `Content-Type` and `X-Request-ID`, no credentials; `Cross-Origin-Resource-Policy: cross-origin`.
- **Logs:** debug level only (a 429, a 5xx and a wrong method are louder), the route template `/api/v1/issuers/:issuerId/status`, the issuer and the
  **number** of ids. No id at any level, never the nonce or the answer, no IP. Nothing is stored.

### 11.6 Wallet client (`wallet/src/status/status-client.ts`)

`fetchStatuses(issuerIdentifier, ids)` → `{ serverTime, statuses }`, or a `StatusError` whose `problem` says why. Only `refreshStatuses()` calls it
([mobile-wallet.md](../frontend/mobile-wallet.md) section 28).

| Check                                                                                                                | `problem`                                  |
| -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| 1 or more different UUIDs (before anything is sent)                                                                  | `invalid-ids`                              |
| https (http to a private address in development builds), issuer metadata, status endpoint on the issuer's own origin | `unsupported`                              |
| 10 s, no redirects, 16 KB, `application/jwt`                                                                         | `network`, `too-large`                     |
| HTTP 429 / 503 / other                                                                                               | `rate-limited` / `unavailable` / `refused` |
| JWS, RS256, `typ`, no `crit`, members                                                                                | `malformed`                                |
| `kid` published, signature (crypto-core `verifyJwt()`, the universal RS256 verifier)                                 | `unknown-key`, `bad-signature`             |
| `iss` is this issuer                                                                                                 | `wrong-issuer`                             |
| The nonce of this request (16 random bytes, a new one for every request, in memory until its answer is checked)      | `wrong-nonce`                              |
| `iat` within 10 minutes of the phone's clock, both ways; `exp` not more than 10 minutes ago                          | `from-future`, `expired`                   |
| Every id asked for, no other, none twice                                                                             | `missing-ids`, `unexpected-ids`            |

More than 50 ids are asked for 50 at a time; the keys and metadata are read once. All or nothing: one problem, no statuses. `serverTime` is the
oldest answer's `iat`.

### 11.7 Privacy and limitations

- **One issuer per request:** an issuer learns only about its own credentials, which it knows already. It does learn **when** a wallet asks, from which
  address, and which of its credentials are in one wallet. This is **no herd privacy**: a Token Status List would hide which credential is looked up
  (Decision 013, future work).
- **Public:** whoever knows a credential's id may ask. There is no proof of holding, as with the GET endpoint.
- **Replay:** stopped by the nonce: an earlier answer, however recent, has another one. What remains is delay: someone on the way can hold back the answer to
  the open request for as long as the wallet waits (10 s), or withhold it; a wallet without an answer keeps its last status and its age.
- **The phone's clock** may be wrong by 10 minutes; beyond that every answer is refused. It does not decide freshness: `serverTime` is the issuer's clock.
- **The nonce does not identify the wallet:** it is random and new for every request.
- Every request costs the server one RSA signature; the rate limit bounds it.
- `univault_status_endpoint` and the `typ` are UniVault's own: other vendors' wallets and issuers do not know them.

**When to ask:** an open wallet is told by the live channel ([status-events-api.md](status-events-api.md), Decision 034); its messages carry no status, so this answer stays the only source.

### 11.8 Evidence

```
powershell -ExecutionPolicy Bypass -File scripts/evidence/s2-status-batch.ps1
```

Self-contained (own database, keys, port 4211); issues through the real OpenID4VCI flow, and checks the answers with the wallet's own client. Only the
expired credential uses the development route `simulate-expiry`.
