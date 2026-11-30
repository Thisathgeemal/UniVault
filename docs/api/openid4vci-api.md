# Wallet Issuance API (OpenID4VCI 1.0)

**Sprint:** 2 · **Requirements:** FR-ISS-01, FR-ISS-02, NFR-01, NFR-06, NFR-08
**Code:** `backend/src/routes/openid4vci.routes.ts`, `services/openid4vci.service.ts` (token, nonce, credential),
`services/openid4vci-metadata.service.ts`, `services/credential-proof.ts`, `services/dpop-proof.ts`, `lib/issuer-identifier.ts`,
`lib/oauth-error.ts` · **Migrations:** `0009_openid4vci_tokens.sql`, `0010_dpop.sql`, `0011_credential_redelivery.sql`
**Tests:** `backend/test/openid4vci.test.ts` (175) · **Evidence:** `scripts/evidence/s2-openid4vci.ps1`
**Decisions:** 010, 011, 014, 021, 029, 031, 032 · **Threats:** [token-binding.md](../security/token-binding.md) · **Offers:** [credential-offers-api.md](credential-offers-api.md)

Specification: [OpenID for Verifiable Credential Issuance 1.0](https://openid.net/specs/openid-4-verifiable-credential-issuance-1_0.html)
(Final, 16 September 2025), read on 29 Nov 2026; "§" below is a section of it. Every field name was checked against
that text. SD-JWT VC issuer metadata:
[draft-ietf-oauth-sd-jwt-vc](https://datatracker.ietf.org/doc/html/draft-ietf-oauth-sd-jwt-vc) section 4 (read in version 27).
DPoP: [RFC 9449](https://www.rfc-editor.org/rfc/rfc9449), read on 30 Nov 2026, cited as "RFC 9449 §".

## 1. Purpose

A wallet that has read a credential offer (QR code) uses these endpoints to receive the signed credential,
bound to a key that only the wallet has. There is no staff login here: the one-time code in the offer is the
authorisation (pre-authorised code flow, §3.5).

## 2. Issuer identifier (Decision 029)

Every issuer organisation has its own **Credential Issuer Identifier** (§12.2.1):

```
<PUBLIC_BASE_URL>/api/v1/issuers/<issuerId>      e.g. https://api.example.lk/api/v1/issuers/employer-a
```

- It is the value the offers already contained (`credential_issuer`) and the `iss` of every SD-JWT, so one string is
  used for the offer, the issuer metadata, the authorization server, the `aud` of key proofs, `jwt-vc-issuer` and
  `iss`. `issuerIdentifier()` is the only place that builds it.
- Wallets compare it as a plain string (§12.2.4): no trailing slash, no other spelling.
- Every endpoint of an issuer is below its identifier. The well-known string goes **between host and path**
  (§12.2.2, RFC 8414 section 3, SD-JWT VC section 4.1).
- `https` in production (`loadConfig()` refuses anything else). Development over the LAN uses `http`, which the
  specification does not allow; the wallet accepts it only in development builds, on private addresses.
- `PUBLIC_BASE_URL` should be an origin without a path: the well-known routes are served at the root of the host.

## 3. Flow

```mermaid
sequenceDiagram
    participant W as Wallet
    participant B as Backend (issuer)
    participant DB as Database
    Note over W: QR code scanned: credential_issuer, configuration id, pre-authorized_code
    W->>B: GET /.well-known/openid-credential-issuer/api/v1/issuers/:id
    B-->>W: endpoints, display, credential configuration
    W->>B: GET /.well-known/oauth-authorization-server/api/v1/issuers/:id
    B-->>W: token_endpoint, anonymous access, dpop_signing_alg_values_supported
    Note over W: holder accepts and authenticates, new key pair K for this credential
    W->>B: POST …/token (code) + DPoP proof signed by K
    B->>DB: INSERT hash of a DPoP nonce
    B-->>W: 400 use_dpop_nonce, DPoP-Nonce: N1 (the code is not used)
    W->>B: POST …/token (code) + DPoP proof signed by K with nonce N1
    B->>DB: INSERT hash of the proof (refused if it is there)
    B->>DB: UPDATE offer SET code_redeemed_at WHERE unused, unexpired, not invalidated, credential pending
    B->>DB: INSERT hash of the access token with the thumbprint of K (jkt)
    B-->>W: access_token, token_type DPoP (300 s)
    W->>B: POST …/nonce (no token, no DPoP)
    B->>DB: INSERT hashes of both nonces
    B-->>W: c_nonce, DPoP-Nonce: N2 (300 s)
    Note over W: key proof signed by K (c_nonce), DPoP proof signed by K (N2, ath)
    W->>B: POST …/credential (Authorization: DPoP token, DPoP proof, proofs.jwt)
    B->>B: token known? DPoP proof valid? its key = jkt?
    B->>DB: nonce known? INSERT hash of the proof
    B->>B: key proof valid? its key = jkt? (UniVault rule)
    B->>DB: DELETE the c_nonce (single use)
    B->>DB: one transaction: pending → valid, event, token used, offer redeemed
    B-->>W: credentials: [ { credential: SD-JWT with cnf = K } ]
    Note over B: the SD-JWT is not stored or logged
    opt the answer is lost (at most 3 deliveries per token, 300 s)
        W->>B: POST …/nonce, POST …/credential again: same token and key, fresh proofs
        B->>DB: one transaction: deliveries + 1, event "redelivered" (no status change)
        B-->>W: the same credential, signed again (same jti, iat, exp, claims, cnf, new salts)
    end
```

## 4. Metadata (public, `Cache-Control: public, max-age=300`)

`application/json`, unsigned (§12.2.2 allows signed metadata; not offered). An unknown issuer is
`404 ISSUER_NOT_FOUND`, a malformed id `400 VALIDATION_ERROR`, in the API's usual error format.

### 4.1 GET `/.well-known/openid-credential-issuer/api/v1/issuers/:issuerId` (§12.2.4)

```json
{
  "credential_issuer": "https://api.example.lk/api/v1/issuers/employer-a",
  "credential_endpoint": "https://api.example.lk/api/v1/issuers/employer-a/credential",
  "nonce_endpoint": "https://api.example.lk/api/v1/issuers/employer-a/nonce",
  "univault_status_endpoint": "https://api.example.lk/api/v1/issuers/employer-a/status",
  "univault_events_endpoint": "wss://api.example.lk/api/v1/issuers/employer-a/events",
  "display": [{ "name": "Serendib Trading Company (Demo)", "locale": "en" }],
  "credential_configurations_supported": {
    "EmploymentCredential": {
      "format": "dc+sd-jwt",
      "scope": "EmploymentCredential",
      "vct": "urn:univault:vct:EmploymentCredential:1",
      "cryptographic_binding_methods_supported": ["jwk"],
      "credential_signing_alg_values_supported": ["RS256"],
      "proof_types_supported": { "jwt": { "proof_signing_alg_values_supported": ["ES256"] } },
      "credential_metadata": {
        "display": [
          { "name": "Employment credential", "locale": "en" },
          { "name": "රැකියා අක්තපත්‍රය", "locale": "si" }
        ],
        "claims": [
          {
            "path": ["employee_id"],
            "mandatory": true,
            "display": [
              { "name": "Employee ID", "locale": "en" },
              { "name": "සේවක අංකය", "locale": "si" }
            ]
          }
        ]
      }
    }
  }
}
```

- One configuration, for the issuer's type: `EmploymentCredential` (employer) or `KYCCredential` (bank). Its id is
  what offers name in `credential_configuration_ids`.
- `display` and `claims` are inside `credential_metadata` (§12.2.4; claims description objects: Appendix B.2).
  `format` and `vct`: Appendix A.3.
- Claims and their names come from the schema file (`properties`, `required`, `x-univault.display`); no values.
  `mandatory` is the schema's `required` list: an optional claim may be missing from a credential.
- `display` has `en` only: the issuer record has one name. A Sinhala name needs a column (backlog).
- No `authorization_servers`: the issuer is its own authorization server (§12.2.4).
- `scope`: without it §12.2.4 says the only way to request the credential is `authorization_details` (section 8).

`univault_status_endpoint` is UniVault's own parameter (§12.2.4: "Additional Credential Issuer metadata parameters MAY be defined and used", and wallets
ignore those they do not know): where a wallet asks for statuses ([status-api.md](status-api.md) §11). So is `univault_events_endpoint`: where it is told that one changed
([status-events-api.md](status-events-api.md)).

### 4.2 GET `/.well-known/oauth-authorization-server/api/v1/issuers/:issuerId` (RFC 8414, §12.3)

```json
{
  "issuer": "https://api.example.lk/api/v1/issuers/employer-a",
  "token_endpoint": "https://api.example.lk/api/v1/issuers/employer-a/token",
  "token_endpoint_auth_methods_supported": ["none"],
  "scopes_supported": ["EmploymentCredential"],
  "grant_types_supported": ["urn:ietf:params:oauth:grant-type:pre-authorized_code"],
  "pre-authorized_grant_anonymous_access_supported": true,
  "dpop_signing_alg_values_supported": ["ES256"]
}
```

`dpop_signing_alg_values_supported` is authorization server metadata (RFC 9449 §5.1), so it is here and not in the issuer
metadata. `response_types_supported` is omitted: §12.3 allows it for a server with only this grant.

### 4.3 GET `/.well-known/jwt-vc-issuer/api/v1/issuers/:issuerId` (SD-JWT VC section 4)

```json
{
  "issuer": "https://api.example.lk/api/v1/issuers/employer-a",
  "jwks_uri": "https://api.example.lk/api/v1/issuers/employer-a/keys"
}
```

`jwks_uri` is the existing JWKS ([issuer-keys-api.md](issuer-keys-api.md)): the active key and retired ones, which
older credentials still need. A verifier finds the key by the `kid` of the SD-JWT header.

## 5. Token endpoint: POST `/api/v1/issuers/:issuerId/token` (§6)

Request (`application/x-www-form-urlencoded`, at most 8 KB), with a **`DPoP` header** (section 5.1):

```
grant_type=urn:ietf:params:oauth:grant-type:pre-authorized_code&pre-authorized_code=<code>
```

Response `200`, `Cache-Control: no-store` (§6.2, RFC 6749 section 5.1):

```json
{
  "access_token": "<43 characters>",
  "token_type": "DPoP",
  "expires_in": 300,
  "scope": "EmploymentCredential"
}
```

- The code is looked up by its SHA-256 hash and redeemed by **one conditional UPDATE** (unused, not invalidated,
  not expired, this issuer, credential pending and unexpired). Of several simultaneous requests exactly one
  gets the row; the token is inserted in the same transaction.
- The access token is 256 random bits, opaque, bound to the offer and so to one credential (§6.1 recommends a token
  valid only for the offered credential). Only its hash is stored, one per offer (UNIQUE).
- **Bound to the wallet's key:** the RFC 7638 thumbprint of the DPoP proof's key (`jkt`) is stored with the token;
  `token_type` is `DPoP` (RFC 9449 §5, §6).
- Redeeming the code is **not** "offer redeemed": the offer stays `active` in the portal until the credential is
  collected.
- `tx_code`, `authorization_details` and a bad DPoP proof are refused **before** the code is used (and not counted); unknown parameters (and
  `client_id`) are ignored; an empty parameter counts as omitted.

| Error (400)              | When                                                                                                                          |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| `invalid_request`        | no `grant_type` or code, a repeated parameter, not a form, `tx_code` sent (§6.3), `authorization_details` sent (413: too big) |
| `invalid_dpop_proof`     | no DPoP header, or any failed check of section 5.1, a replayed proof included (RFC 9449 §5); `use_dpop_nonce`: see there      |
| `unsupported_grant_type` | any other grant type                                                                                                          |
| `invalid_grant`          | the code is unknown, used, expired, cancelled, replaced, of another issuer, or its credential is not pending                  |

`invalid_grant` is the same answer for every reason. A **known** code adds one to `failed_attempts` and one warning
with ids and the reason to the log; the count blocks nothing (a 256-bit code cannot be guessed).

### 5.1 DPoP proof (RFC 9449 §4.2, checks of §4.3)

```
header   { "typ": "dpop+jwt", "alg": "ES256", "jwk": { "kty": "EC", "crv": "P-256", "x": "…", "y": "…" } }
payload  { "jti": "…", "htm": "POST", "htu": "<endpoint URL>", "iat": <seconds>, "nonce": "<DPoP-Nonce>" }
         credential endpoint also: "ath": base64url(SHA-256(access token))
```

| Check     | Rule                                                                                                                                                                                              |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Header    | exactly one `DPoP` header with one compact JWS, at most 4 KB (§4.3 items 1, 2)                                                                                                                    |
| `typ`     | exactly `dpop+jwt`                                                                                                                                                                                |
| `alg`     | exactly `ES256`; `crit` and `b64` refused, other header members ignored                                                                                                                           |
| Key       | `jwk`: a public P-256 point on the curve; `d` or any other private or symmetric member is refused (§4.3 item 7)                                                                                   |
| Signature | valid for that key                                                                                                                                                                                |
| `htm`     | `POST`                                                                                                                                                                                            |
| `htu`     | the endpoint's URL from `PUBLIC_BASE_URL`, compared after the normalisation §4.3 recommends (case of scheme and host, default port, dot segments); one with a query or fragment is refused (§4.2) |
| `iat`     | within 60 seconds of the server's clock, both ways (§11.1)                                                                                                                                        |
| `ath`     | credential endpoint: the hash of exactly this token (§7)                                                                                                                                          |
| `nonce`   | one this issuer gave out within the last 300 seconds                                                                                                                                              |
| `jti`     | 1 to 256 characters, never used before with this key; stored as a hash until the proof's `iat` is too old (§11.1). One atomic INSERT                                                              |

**Server-provided nonce (RFC 9449 §8, §9): required, always** (so there is no downgrade, §11.3). A proof that is correct
except for a missing, unknown or expired nonce gets `use_dpop_nonce` and a fresh `DPoP-Nonce` header: `400` at the token
endpoint, `401` with a challenge at the credential endpoint. A nonce may be used for several proofs until it expires, which
§11.1 allows because every `jti` is tracked. The nonce endpoint also sends one (OpenID4VCI §7.2), so a normal redemption has
one extra round trip. Reasons: Decision 031.

## 6. Nonce endpoint: POST `/api/v1/issuers/:issuerId/nonce` (§7)

No body, no token, **no DPoP proof**: "not a protected resource" (§7.1). `200`, `no-store`, with a `DPoP-Nonce` header for the
credential request (§7.2):

```json
{ "c_nonce": "<43 characters>" }
```

256 random bits, valid 300 seconds, **single use**, for this issuer only; stored as a hash and deleted when used.
Each call also deletes expired nonces. Unknown issuer: `404 invalid_request`.

## 7. Credential endpoint: POST `/api/v1/issuers/:issuerId/credential` (§8)

Request (`Authorization: DPoP <access_token>`, `DPoP: <proof with ath>`, JSON, at most 16 KB, §8.2, RFC 9449 §7.1):

```json
{
  "credential_configuration_id": "EmploymentCredential",
  "proofs": { "jwt": ["<exactly one key proof>"] }
}
```

Key proof (Appendix F.1, checks of F.4):

```
header   { "typ": "openid4vci-proof+jwt", "alg": "ES256", "jwk": { "kty": "EC", "crv": "P-256", "x": "…", "y": "…" } }
payload  { "aud": "<issuer identifier>", "iat": <seconds>, "nonce": "<c_nonce>" }
```

| Check     | Rule                                                                                                                        |
| --------- | --------------------------------------------------------------------------------------------------------------------------- |
| `typ`     | exactly `openid4vci-proof+jwt`                                                                                              |
| `alg`     | exactly `ES256`                                                                                                             |
| Key       | `jwk`: a public P-256 point on the curve, without `d`; `kid`, `x5c`, `x5u`, `x5t`, `x5t#S256`, `jku`, `crit`, `b64` refused |
| Signature | valid for that key                                                                                                          |
| `aud`     | the issuer identifier, a string, character by character                                                                     |
| `iat`     | within 60 seconds of the server's clock, both ways                                                                          |
| `iss`     | absent (F.1: anonymous access at the token endpoint)                                                                        |
| `nonce`   | a nonce of this issuer, unexpired, unused; consumed after all other checks passed                                           |

**Same key (UniVault rule, stricter than RFC 9449 and OpenID4VCI 1.0):** the key of the key proof must have the thumbprint
of the DPoP key, or `invalid_proof`. So the credential can only be bound to the key that redeemed the offer (Decision 031).

Then, for the first delivery, `signCredential()` signs with the issuer's active key and, **in one transaction**:
`pending → valid` (`WHERE status = 'pending'`), the status event (no staff member), the access token used, the
offer redeemed with the wallet key's thumbprint. If any of it is no longer possible (a cancel or a revoke came
first), all of it is rolled back and the SD-JWT is discarded.

### 7.1 Response

`200`, `Content-Type: application/json`, `Cache-Control: no-store` (§8.3; Appendix A.3.4: the SD-JWT as a string):

```json
{ "credentials": [{ "credential": "<SD-JWT>" }] }
```

Exactly one entry, with the member `credential` only. **Deferred issuance is not supported** (§8.3: `202` with a
`transaction_id`; §9): no `transaction_id`, no `interval`, no deferred endpoint, none in the metadata. A request either gets its
credential now or an error. `notification_id` and response encryption are not supported either.

### 7.2 The credential

| Part           | Value                                                                                                                                                                    |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Header         | `alg` `RS256`, `typ` `dc+sd-jwt`, `kid` = the issuer's active key in its JWKS                                                                                            |
| `iss`          | The credential issuer identifier (section 2)                                                                                                                             |
| `vct`          | That of the credential configuration                                                                                                                                     |
| `jti`          | The credential id (status lookups)                                                                                                                                       |
| `iat`, `exp`   | `issued_at` (first delivery) and `expires_at` of the record, in seconds                                                                                                  |
| `cnf`          | `{ "jwk": { "kty", "crv", "x", "y" } }`: the wallet's **public** key (SD-JWT VC draft 27 section 2.2.2.3; RFC 9901 section 4.1.2; RFC 7800 section 3.2), no other member |
| Subject claims | Selectively disclosable (Decision 003)                                                                                                                                   |

`cnf` is built by crypto-core's `createSdJwt()` from the key-proof key, checked with `validateHolderPublicJwk()` (the one check of
a holder key): four public members, a `jwk` with a private member is refused. By the same-key rule the RFC 7638 thumbprint of `cnf.jwk` is the token's `jkt` and the record's `holder_key_thumbprint`.

### 7.3 Safe re-delivery (Decision 032)

A wallet whose answer was lost sends the request again: **same access token, same key, everything else fresh** (`c_nonce`,
DPoP proof, key proof). All checks of this section are made again. Then the same credential is **signed again** from the
stored record (never from a stored SD-JWT): same `jti`, `iat`, `exp`, claims (the snapshot of issuance) and `cnf`; new salts, so
the disclosures, digests and signature differ. Both copies verify.

| Rule                  | Detail                                                                                                                                            |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| How often             | **3 deliveries per token**, the first included (`issuance_access_tokens.deliveries`); the 4th request is `401 invalid_token`                      |
| How long              | Until the token expires (300 s from the token request)                                                                                            |
| To whom               | The token's key only: DPoP proof, key proof and the record's `holder_key_thumbprint` must agree                                                   |
| Credential status     | Must still be `valid` and unexpired when the delivery is committed (row locked): revoked, superseded or expired → `400 credential_request_denied` |
| Counting              | One conditional UPDATE in the transaction that records the event; a refused or failed request (503, rollback) is not counted                      |
| History               | A status event `valid → valid`, reason `redelivered`, no staff member; status, `issued_at`, `redeemed_at` and the dashboard counts do not change  |
| Concurrent requests   | One of them signs first; the others become re-deliveries, at most 3 together                                                                      |
| Key rotated meanwhile | Signed with the **active** key: the copies have different `kid`s, both in the JWKS. `issuer_kid` of the record stays the first                    |

**Why it adds little risk:** a re-delivery gives the holder of the bound key what it was entitled to seconds before. Someone with the
token alone gets nothing. A second copy is not a second credential: all copies have one `jti`, one status and one revocation.

### 7.4 Errors

| Status | Error                              | When                                                                                                                                                                                                                                                                                                              |
| ------ | ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 401    | `invalid_token`                    | no token; unknown or expired token; a token used up by 3 deliveries; another issuer's; its offer was cancelled, replaced or revoked; **bound to another key; sent as `Bearer`** (RFC 9449 §7.2). `WWW-Authenticate: DPoP …, algs="ES256"` (§8.3.1.1, RFC 9449 §7.1; without an error code when no token was sent) |
| 401    | `invalid_dpop_proof`               | no proof, or a failed check of section 5.1; the same challenge                                                                                                                                                                                                                                                    |
| 401    | `use_dpop_nonce`                   | the proof needs the nonce of the `DPoP-Nonce` header (RFC 9449 §9)                                                                                                                                                                                                                                                |
| 400    | `invalid_request`                  | two `Authorization` headers                                                                                                                                                                                                                                                                                       |
| 400    | `invalid_credential_request`       | malformed body, no configuration id, both ids, two proofs or proof types, an empty proof list (413: too big)                                                                                                                                                                                                      |
| 400    | `unknown_credential_configuration` | not the offered configuration                                                                                                                                                                                                                                                                                     |
| 400    | `unknown_credential_identifier`    | `credential_identifier` (none are ever returned)                                                                                                                                                                                                                                                                  |
| 400    | `invalid_encryption_parameters`    | `credential_response_encryption` (not supported)                                                                                                                                                                                                                                                                  |
| 400    | `invalid_proof`                    | no `proofs`, another proof type, any failed check above, a missing nonce included, or another key than the DPoP proof's                                                                                                                                                                                           |
| 400    | `invalid_nonce`                    | the nonce is unknown, used, expired or another issuer's                                                                                                                                                                                                                                                           |
| 400    | `credential_request_denied`        | the credential is expired, or was revoked or reissued after its delivery: final                                                                                                                                                                                                                                   |
| 503    | `temporarily_unavailable`          | the issuer key is not available; the token stays usable                                                                                                                                                                                                                                                           |
| 500    | `server_error`                     | unexpected                                                                                                                                                                                                                                                                                                        |

- All errors are `{ "error", "error_description" }` with fixed ASCII descriptions, `no-store`. An error never
  carries a nonce: in 1.0 Final the wallet gets a new one from the nonce endpoint (§8.3.1.2).
- A refused request does not use up a delivery of the access token; after `invalid_nonce` or a server error the wallet asks for a
  new nonce and tries again until the token expires.
- `ISSUANCE_RATE_LIMIT_MAX` (30) per `ISSUANCE_RATE_LIMIT_WINDOW_MINUTES` (1), per IP address and endpoint:
  `429 temporarily_unavailable`. The limits of metadata routes are the JWKS's (none, cacheable).

## 8. Where the specification leaves a choice

| Question                                                                                                                                                                                                                                                                                               | Choice                                                                                                                                                                  |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| §8.2 requires `credential_configuration_id` when no `credential_identifiers` were returned, but says its configuration must contain a `scope` used in the _Authorization Request_; the pre-authorised flow has none. §12.2.4: without `scope`, only `authorization_details` can request the credential | Configurations have a `scope` (equal to their id) and the token response names it, so the configuration id is the request form. Our reading, not a sentence of the text |
| `tx_code` sent but not expected                                                                                                                                                                                                                                                                        | `invalid_request` (§6.3 says so)                                                                                                                                        |
| Several proofs                                                                                                                                                                                                                                                                                         | No `batch_credential_issuance` in the metadata, so more than one is `invalid_credential_request`                                                                        |
| HTTP status of `server_error`, `temporarily_unavailable`                                                                                                                                                                                                                                               | Not defined by the specification for these endpoints; 500, 503 and 429                                                                                                  |
| Which nonce space (RFC 9449 §9: the authorization server's and the resource server's nonces differ)                                                                                                                                                                                                    | One issuer is both here, so its nonces work at both its endpoints; the wallet keeps them apart                                                                          |
| DPoP status at the credential endpoint before the request is read                                                                                                                                                                                                                                      | Token, proof and key first; nothing is parsed or written for a caller without them                                                                                      |
| `iat` window                                                                                                                                                                                                                                                                                           | F.4 and §13.8 leave it to the issuer: ±60 s                                                                                                                             |

**Not implemented:** signed metadata, `tx_code`, authorization code flow, batch and deferred issuance, notification
endpoint, request/response encryption, key or wallet attestation, `dpop_jkt` (RFC 9449 §10 is for authorization codes).

**HAIP 1.0** ([OpenID4VC High Assurance Interoperability Profile, Final, 24 December 2025](https://openid.net/specs/openid4vc-high-assurance-interoperability-profile-1_0.html),
read on 30 Nov 2026), section 4: "Sender-constrained access token: MUST support DPoP as defined in RFC 9449", with wallets
prepared for `DPoP-Nonce` from the nonce endpoint and others. This part is met. UniVault is **not** a HAIP implementation:
section 4 also requires the authorization code flow, for example.

## 9. Security and privacy

| Measure                  | Detail                                                                                                                                                                                      |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Hashes only              | Codes, access tokens, nonces and used DPoP proofs (key thumbprint and `jti`) are stored as SHA-256; key proofs and the SD-JWT not at all                                                    |
| Nothing secret in logs   | Offer, credential and issuer ids only; wallet endpoints are logged without a query string; a 5xx logs the error's name and stack frames, not its message; `REDACT_PATHS` as the second line |
| Single use               | Code and `c_nonce`, each by one atomic statement; the access token signs once and delivers at most 3 times (7.3)                                                                            |
| Token theft              | DPoP-bound tokens and the same-key rule: [token-binding.md](../security/token-binding.md)                                                                                                   |
| Issuer isolation         | Code, token and nonce work only at their own issuer's endpoints                                                                                                                             |
| Ending an offer          | Cancel, replace, revoke and reissue also end its access token. A new offer ends an expired one whose code was used                                                                          |
| Only pending credentials | First delivery: checked when the code is redeemed and again by `signCredential()` (`WHERE status = 'pending'`)                                                                              |
| Own parsers              | Mounted before the API's JSON parser: form body 8 KB, JSON body 16 KB                                                                                                                       |
| CORS                     | Not needed (native wallet): the browser allow-list is unchanged                                                                                                                             |

**Limitations**

- **A lost response loses the credential only after the token expires** (300 s) or its 3 deliveries are used: until then the
  issuer delivers it again (7.3). After that the credential is `valid` but nobody has it; staff reissue it. The UniVault wallet asks
  again **once**, by itself: the token and the key live in memory for one attempt, so if that also fails, or the app is locked or
  closed, it has nothing to ask with and the credential must be reissued although the issuer would still deliver it.
- **A delivery is not an acknowledgement:** the issuer cannot see whether an answer arrived (no notification endpoint, §11).
- **Responses are not encrypted** beyond TLS (`credential_response_encryption`, §10): future work.
- A wallet that used the code and then stopped cannot start again with the same QR code; staff create a new offer.
- A stolen QR code can be redeemed by the thief first (no `tx_code`, Decision 021). The holder's wallet then gets
  `invalid_grant`, and staff see the offer as collected: revoke the credential.
- The portal shows the offer as expired while a token from its last minutes is still valid; it becomes `redeemed`
  when the wallet collects it.
- The rate limit sees the proxy's address if one is in front (no `trust proxy` yet); counters are in memory.

## 10. Evidence

```
powershell -ExecutionPolicy Bypass -File scripts/evidence/s2-openid4vci.ps1
```

Self-contained (own database, keys, passphrase, port 4210). Sections: METADATA, TOKEN WITH DPOP OK, TOKEN WITHOUT DPOP,
EXPIRED CODE, REUSED CODE, NONCE, NO TOKEN, STOLEN TOKEN - DIFFERENT KEY / WRONG KEY, BEARER INSTEAD OF DPOP, KEY MISMATCH
CREDENTIAL PROOF / PROOF KEY MISMATCH, BAD PROOF, CREDENTIAL OK (header, payload, `cnf` thumbprint = DPoP `jkt`, signature),
REDELIVERY SAME KEY, REDELIVERY LIMIT, REVOKED THEN REQUEST, OFFER STATUS REDEEMED, LEAK CHECK. Codes, tokens, nonces and proofs
are never printed; the SD-JWT is cut to 20 characters.

## 11. Acceptance points and their tests

In `backend/test/openid4vci.test.ts` unless another file is named.

| Point                  | Test                                                                                                                                                                                                                   |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Code looked up by hash | "looks the code up by its SHA-256 hash, and by nothing else"                                                                                                                                                           |
| Offer active           | "refuses a cancelled, a replaced and a revoked offer, and a reissued credential"                                                                                                                                       |
| Unexpired              | "refuses an expired code (exactly at its expiry)"                                                                                                                                                                      |
| Credential pending     | "refuses a credential that is not pending even if its offer still looks active"; "… past its own expiry"                                                                                                               |
| Atomic single use      | "of concurrent requests with one code exactly one succeeds" (8 requests); "concurrent redemptions of one code by two keys"; "concurrent requests with one token: signed once, delivered three times, the rest refused" |
| OAuth error format     | `expectOAuthError()` in every refusal (members, characters of RFC 6749 §5.2, `no-store`)                                                                                                                               |
| Rate limit             | "is limited per IP address and endpoint"                                                                                                                                                                               |
| Nothing secret logged  | "the logs of every test above hold none of them"; `REDACT_PATHS` test; LEAK CHECK of the evidence script                                                                                                               |
| Nothing secret stored  | "the database holds none of them" (seven tables)                                                                                                                                                                       |
| DPoP                   | the three "DPoP (RFC 9449)" groups; `wallet/test/receive-flow.test.ts` "DPoP (RFC 9449)"; `backend/test/wallet-receive.test.ts` (the wallet's code against the real backend)                                           |

**Delivery** (groups "delivery: the response and the credential" and "re-delivery (Decision 032)" unless another is named):

| Point                                          | Test                                                                                                                                                                                                             |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Authorised delivery; response format           | "employer-a / bank-a: format, header, claims and cnf"                                                                                                                                                            |
| No deferred issuance                           | "deferred issuance does not exist (§8.3, §9): no endpoint, no metadata, no transaction_id"                                                                                                                       |
| `cnf` present, correct, public members only    | "… format, header, claims and cnf"; "private members in the proof’s jwk never reach cnf: the request is refused"                                                                                                 |
| `cnf` = DPoP key (`jkt`) = key-proof key       | "… format, header, claims and cnf"; "the token is bound to the thumbprint of the proof’s key; cnf is that key"                                                                                                   |
| Signature verifies with the JWKS (crypto-core) | "… format, header, claims and cnf"                                                                                                                                                                               |
| `iss`, `vct`, `exp`                            | "… format, header, claims and cnf" (against the metadata and the record)                                                                                                                                         |
| No token                                       | "no token: 401 with a DPoP challenge without an error (RFC 9449 §7.2)"                                                                                                                                           |
| Expired token                                  | "an expired token (exactly at its expiry)"; "refused once the access token has expired (exactly at its expiry)"                                                                                                  |
| Bearer instead of DPoP                         | "the Bearer / bearer scheme is refused for a DPoP-bound token (§7.2), with or without a proof"                                                                                                                   |
| Wrong or missing `ath`                         | "the credential endpoint needs a proof with the ath of this token"                                                                                                                                               |
| Different DPoP key                             | "a stolen token with another key’s proof is refused, and stays usable for its owner"; "another key always fails: DPoP, key proof, and the record’s own key"                                                      |
| Bad, missing or stale proof                    | groups "DPoP (RFC 9449): the proof" and "credential endpoint: key proof"; "every proof must be fresh: an old c_nonce, an old DPoP proof"                                                                         |
| Reused nonce                                   | "every proof must be fresh: an old c_nonce, an old DPoP proof"; "nonce endpoint" → "is single use"                                                                                                               |
| Proof key ≠ DPoP key                           | "key proof of another key: refused; the c_nonce and the token stay usable"                                                                                                                                       |
| Wrong configuration id                         | "credential endpoint: request" → "an unknown configuration" and the rows next to it                                                                                                                              |
| Revoked credential                             | "a credential revoked before the first delivery is not delivered"; "refused after a revocation, and after a reissue (superseded)"; "a revocation that comes while signing wins: nothing is delivered or counted" |
| Superseded credential                          | "refused after a revocation, and after a reissue (superseded)"                                                                                                                                                   |
| Re-delivery: same credential                   | "the same credential again: same id, dates, claims and cnf, new salts; both verify"; "the claims are those of the first signing, also if the holder record changed"                                              |
| Re-delivery: limit, time, event                | "the 4th request is refused"; "refused once the credential itself has expired"; "is recorded as an event without a status change; the record and the counts stay"                                                |
| Wallet asks again once                         | `wallet/test/receive-flow.test.ts` "a lost credential response (Decision 032)"; `backend/test/wallet-receive.test.ts` "the credential response is lost: …"                                                       |
| Schema                                         | `backend/test/db/schema.test.ts` "migration 0011 (re-delivery)"                                                                                                                                                  |

The concurrency tests run on PGlite (one connection), so requests interleave but statements do not overlap. Exactly-once rests on
single conditional statements (`UPDATE … WHERE code_redeemed_at IS NULL`, `INSERT … ON CONFLICT DO NOTHING`), which PostgreSQL also
guarantees across connections; that has not been run against a multi-connection PostgreSQL server.
