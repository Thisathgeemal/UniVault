# Wallet Issuance API (OpenID4VCI 1.0)

**Sprint:** 2 · **Requirements:** FR-ISS-01, FR-ISS-02, NFR-01, NFR-06, NFR-08
**Code:** `backend/src/routes/openid4vci.routes.ts`, `services/openid4vci.service.ts` (token, nonce, credential),
`services/openid4vci-metadata.service.ts`, `services/credential-proof.ts`, `lib/issuer-identifier.ts`,
`lib/oauth-error.ts` · **Migration:** `0009_openid4vci_tokens.sql`
**Tests:** `backend/test/openid4vci.test.ts` (102) · **Evidence:** `scripts/evidence/s2-openid4vci.ps1`
**Decisions:** 010, 011, 014, 021, 029 · **Offers:** [credential-offers-api.md](credential-offers-api.md)

Specification: [OpenID for Verifiable Credential Issuance 1.0](https://openid.net/specs/openid-4-verifiable-credential-issuance-1_0.html)
(Final, 16 September 2025), read on 29 Nov 2026; "§" below is a section of it. Every field name was checked against
that text. SD-JWT VC issuer metadata:
[draft-ietf-oauth-sd-jwt-vc](https://datatracker.ietf.org/doc/html/draft-ietf-oauth-sd-jwt-vc) section 4 (read in version 27).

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
    B-->>W: token_endpoint, anonymous access
    W->>B: POST …/token (form: grant_type, pre-authorized_code)
    B->>DB: UPDATE offer SET code_redeemed_at WHERE unused, unexpired, not invalidated, credential pending
    B->>DB: INSERT hash of the access token
    B-->>W: access_token (300 s)
    W->>B: POST …/nonce
    B->>DB: INSERT hash of the nonce
    B-->>W: c_nonce (300 s)
    Note over W: new key pair for this credential, key proof signed with it
    W->>B: POST …/credential (Bearer, proofs.jwt)
    B->>B: verify the proof
    B->>DB: DELETE the nonce (single use)
    B->>DB: one transaction: pending → valid, event, token used, offer redeemed
    B-->>W: credentials: [ { credential: SD-JWT } ]
    Note over B: the SD-JWT is not stored or logged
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

### 4.2 GET `/.well-known/oauth-authorization-server/api/v1/issuers/:issuerId` (RFC 8414, §12.3)

```json
{
  "issuer": "https://api.example.lk/api/v1/issuers/employer-a",
  "token_endpoint": "https://api.example.lk/api/v1/issuers/employer-a/token",
  "token_endpoint_auth_methods_supported": ["none"],
  "scopes_supported": ["EmploymentCredential"],
  "grant_types_supported": ["urn:ietf:params:oauth:grant-type:pre-authorized_code"],
  "pre-authorized_grant_anonymous_access_supported": true
}
```

`response_types_supported` is omitted: §12.3 allows it for a server with only this grant.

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

Request (`application/x-www-form-urlencoded`, at most 8 KB):

```
grant_type=urn:ietf:params:oauth:grant-type:pre-authorized_code&pre-authorized_code=<code>
```

Response `200`, `Cache-Control: no-store` (§6.2, RFC 6749 section 5.1):

```json
{
  "access_token": "<43 characters>",
  "token_type": "Bearer",
  "expires_in": 300,
  "scope": "EmploymentCredential"
}
```

- The code is looked up by its SHA-256 hash and redeemed by **one conditional UPDATE** (unused, not invalidated,
  not expired, this issuer, credential pending and unexpired). Of several simultaneous requests exactly one
  gets the row; the token is inserted in the same transaction.
- The access token is 256 random bits, opaque, bound to the offer and so to one credential (§6.1 recommends a token
  valid only for the offered credential). Only its hash is stored, one per offer (UNIQUE).
- Redeeming the code is **not** "offer redeemed": the offer stays `active` in the portal until the credential is
  collected.
- `tx_code` and `authorization_details` are refused **before** the code is used; unknown parameters (and
  `client_id`) are ignored; an empty parameter counts as omitted.

| Error (400)              | When                                                                                                                          |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| `invalid_request`        | no `grant_type` or code, a repeated parameter, not a form, `tx_code` sent (§6.3), `authorization_details` sent (413: too big) |
| `unsupported_grant_type` | any other grant type                                                                                                          |
| `invalid_grant`          | the code is unknown, used, expired, cancelled, replaced, of another issuer, or its credential is not pending                  |

`invalid_grant` is the same answer for every reason. A **known** code adds one to `failed_attempts` and one warning
with ids and the reason to the log; the count blocks nothing (a 256-bit code cannot be guessed).

## 6. Nonce endpoint: POST `/api/v1/issuers/:issuerId/nonce` (§7)

No body, no token. `200`, `no-store`:

```json
{ "c_nonce": "<43 characters>" }
```

256 random bits, valid 300 seconds, **single use**, for this issuer only; stored as a hash and deleted when used.
Each call also deletes expired nonces. Unknown issuer: `404 invalid_request`.

## 7. Credential endpoint: POST `/api/v1/issuers/:issuerId/credential` (§8)

Request (`Authorization: Bearer <access_token>`, JSON, at most 16 KB, §8.2):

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

Then `signCredential()` (the only signing path) signs with the issuer's active key and, **in one transaction**:
`pending → valid` (`WHERE status = 'pending'`), the status event (no staff member), the access token used, the
offer redeemed with the wallet key's thumbprint. If any of it is no longer possible (a cancel or a revoke came
first), all of it is rolled back and the SD-JWT is discarded.

Response `200`, `no-store` (§8.3; Appendix A.3.4: the SD-JWT as a string):

```json
{ "credentials": [{ "credential": "<SD-JWT>" }] }
```

| Status | Error                              | When                                                                                                                                                      |
| ------ | ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 401    | `invalid_token`                    | no token; unknown, expired or used token; another issuer's; its offer was cancelled, replaced or revoked. `WWW-Authenticate: Bearer` (§8.3.1.1, RFC 6750) |
| 400    | `invalid_credential_request`       | malformed body, no configuration id, both ids, two proofs or proof types, an empty proof list (413: too big)                                              |
| 400    | `unknown_credential_configuration` | not the offered configuration                                                                                                                             |
| 400    | `unknown_credential_identifier`    | `credential_identifier` (none are ever returned)                                                                                                          |
| 400    | `invalid_encryption_parameters`    | `credential_response_encryption` (not supported)                                                                                                          |
| 400    | `invalid_proof`                    | no `proofs`, another proof type, or any failed check above, a missing nonce included                                                                      |
| 400    | `invalid_nonce`                    | the nonce is unknown, used, expired or another issuer's                                                                                                   |
| 400    | `credential_request_denied`        | the credential is no longer pending, or expired: final                                                                                                    |
| 503    | `temporarily_unavailable`          | the issuer key is not available; the token stays usable                                                                                                   |
| 500    | `server_error`                     | unexpected                                                                                                                                                |

- All errors are `{ "error", "error_description" }` with fixed ASCII descriptions, `no-store`. An error never
  carries a nonce: in 1.0 Final the wallet gets a new one from the nonce endpoint (§8.3.1.2).
- A refused request does not use up the access token; after `invalid_nonce` or a server error the wallet asks for a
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
| `iat` window                                                                                                                                                                                                                                                                                           | F.4 and §13.8 leave it to the issuer: ±60 s                                                                                                                             |

**Not implemented:** signed metadata, `tx_code`, authorization code flow, batch and deferred issuance, notification
endpoint, request/response encryption, key or wallet attestation, DPoP (the access token is a plain bearer token;
it lives 300 s, works once, and the credential is bound to the proof's key).

## 9. Security and privacy

| Measure                  | Detail                                                                                                                                                                                      |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Hashes only              | Codes, access tokens and nonces are stored as SHA-256; proofs and the SD-JWT not at all                                                                                                     |
| Nothing secret in logs   | Offer, credential and issuer ids only; wallet endpoints are logged without a query string; a 5xx logs the error's name and stack frames, not its message; `REDACT_PATHS` as the second line |
| Single use               | Code, nonce and access token, each by one atomic statement                                                                                                                                  |
| Issuer isolation         | Code, token and nonce work only at their own issuer's endpoints                                                                                                                             |
| Ending an offer          | Cancel, replace, revoke and reissue also end its access token. A new offer ends an expired one whose code was used                                                                          |
| Only pending credentials | Checked when the code is redeemed and again by `signCredential()` (`WHERE status = 'pending'`)                                                                                              |
| Own parsers              | Mounted before the API's JSON parser: form body 8 KB, JSON body 16 KB                                                                                                                       |
| CORS                     | Not needed (native wallet): the browser allow-list is unchanged                                                                                                                             |

**Limitations**

- **A lost response loses the credential:** the SD-JWT is not stored, so if the wallet does not receive it, the
  credential is `valid` but nobody has it. Staff reissue it.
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

Self-contained (own database, keys, passphrase, port 4210). Sections: METADATA, TOKEN OK, TOKEN REUSED, NONCE,
CREDENTIAL OK, BAD PROOF, OFFER STATUS REDEEMED, LEAK CHECK. Nothing secret is printed.
