# Verifier Identity

**Sprint:** S3 · **Requirements:** FR-VER-01, NFR-01, NFR-06, NFR-08 · **Decision:**
[039](../dev-log/decisions.md#decision-039-verifier-identity-platform-verified-profiles-verifier-signing-keys-and-signed-request-objects)
**Code:** `claims-validation/src/names.ts` (name rule), `backend/src/routes/verifier.routes.ts` (`verifierProfileBody`), `backend/src/services/verifier-profile.service.ts`, `verifier-keys.service.ts`, `verifier-metadata.service.ts`, `request-object.ts`;
`backend/src/keys/key-store.ts`; `wallet/src/verifier/verifier-identity.ts`, `wallet/src/components/VerifierIdentityCard.tsx`
**Migration:** `0014_verifier_identity.sql` · **Tests:** `backend/test/verifier-identity.test.ts`, `wallet-verifier.test.ts`, `org-verify-cli.test.ts`,
`wallet/test/verifier-identity.test.tsx`, `verifier-portal/test/profile.test.tsx`

## 1. The threat

A QR code says nothing about who made it. Somebody puts up "Show your employment to win" with the name and look of a bank, and the holder shares data
with a stranger. If the wallet showed a name from the request, anybody could choose that name.

| Attack                                                   | What stops it                                                                                                                       |
| -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| A request with a made-up name                            | The wallet shows no name from a request. Names come only from the statement that the platform signed                                |
| A request in the name of a real verifier                 | It must be signed by one of the keys in that verifier's statement (kid match)                                                       |
| Tampered or replayed statement                           | ES256 signature, `typ`, `iss`, `sub` = the verifier asked about, 15 minutes                                                         |
| A statement of another kind used as one (or the reverse) | `typ` is required on both: `univault-verifier+jwt` and `oauth-authz-req+jwt` (RFC 8725 §3.11)                                       |
| A verifier is verified, then calls itself something else | Re-verification rule (section 3): the badge goes in the same transaction                                                            |
| A look-alike organisation registers with UniVault        | It is **unverified**: the holder sees a warning, not a badge. Verifying is the operator's decision, with the registration documents |
| A code that names another "platform"                     | The wallet's platform is its own configuration. Another origin is refused before anything is sent                                   |
| HTML, hidden or reordering characters in a name          | Refused by the API and the database, removed by the wallet (`displayText()`)                                                        |
| A name with look-alike letters of another alphabet       | Refused by the API (section 1.1); the wallet adds a caution line to any such name it is shown                                       |
| A purpose text that lures ("Share your NIC to win")      | No free text: the request names a template, the wallet shows its own words for it (Decision 046, section 1.2)                       |
| A stolen verifier key                                    | Rotation: only the active key is published, so requests of the old one are refused (caches: 60 s)                                   |
| A member of staff at the verifier who edits the profile  | Only administrators may; every edit is recorded (field names, staff, time); names take the badge away                               |

**Not stopped:** a verified verifier that asks for more than it needs, or misuses what it gets; an operator who verifies the wrong organisation; a compromised platform (section 6); a look-alike name in ONE alphabet (section 1.1).

### 1.1 Look-alike names: the name rule (3 Dec 2026)

A Cyrillic "С" or "о", or a Greek "ο", looks like the Latin letter. "Сeylon Bank" with a Cyrillic С is another name than "Ceylon Bank", but the holder cannot see it.

- **Rule** (`mixesScripts()`, `claims-validation/src/names.ts`; the wallet's copy `wallet/src/lib/scripts.ts`, compared by `wallet/test/purpose.test.ts`): take the Unicode script of every character, ignoring Common (digits, spaces,
  punctuation, symbols) and Inherited (combining marks, ZWJ, ZWNJ). A name is accepted when at most one script is left, **or every script left is Latin, Sinhala or Tamil** (Sri Lankan names use them alone and together: "ලංකා Bank", "இலங்கை Bank").
  Anything else is a mixed name: Latin with Cyrillic, Greek, Armenian …; Sinhala with Cyrillic; Cyrillic with Greek; a script the rule does not list (`Other`) together with any other.
- **Where:** `PATCH /verifier/profile` refuses `displayName`, `displayNameSi` and `legalName` that break it (`400 VALIDATION_ERROR`, the field and a clear message; [verifier-api.md](../api/verifier-api.md) §4.1); the verifier portal shows its own words on the field.
  Issuers have no profile to save (their names come from the seed and the operator); a test checks that every organisation, display, Sinhala and legal name of the seed passes.
- **Wallet:** whatever it is shown (a name signed before the rule, or by a platform that does not have it) gets an extra **caution line** in the identity card ("Check this name carefully: it mixes different alphabets …", expired colours, announced as an alert). The badge stays
  what the platform said.
- **Not covered:** a whole name in one other alphabet that looks Latin ("Рау" in Cyrillic only), confusable letters within one script (rn / m, l / I), and look-alike website hosts (only the host is shown; IDN hosts are not checked). The operator's check before `org:verify`
  is the defence there (section 3).

### 1.2 Where each value on the holder's screen comes from

| Shown on the review screen (`app/(tabs)/scan/request.tsx`) | Source                                                                                        | Never from          |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------- | ------------------- |
| Display name (large), Sinhala name                         | The attestation, signed by the **platform** key (`verifyAttestedRequest()`)                   | The QR code         |
| Legal name, website host, verified / unverified            | The same attestation                                                                          | The QR code         |
| "We can't confirm who is asking" / "can't check"           | A failed check (no name), or no platform configured in the wallet                             |                     |
| Purpose                                                    | `univault_purpose` of the **verifier-signed** request → the wallet's own words (Decision 046) | Any text of anybody |
| Credential type, claim names                               | The signed request's DCQL → the wallet's own labels (`credentialTypes.*`, `claimLabel()`)     | The request's words |
| Time left                                                  | The request's lifetime (`exp − iat`), counted from the fetch on the phone                     | The phone's clock   |

The QR code gives only `client_id` and `request_uri`, which say where to fetch; nothing of it is displayed. The profile's own `purpose` (free text of the verifier, in the metadata and attestation) is **not shown** by the wallet since Decision 046.

## 2. How it works

```mermaid
flowchart LR
    A["Operator<br/>npm run org:verify"] -->|verified| P[("Verifier profile<br/>+ verifier keys")]
    V["Verifier portal<br/>profile, key rotation"] -->|"a new name → unverified"| P
    P --> M["Verifier metadata<br/>name, website, status,<br/>the verifier's own jwks"]
    PK["Platform key (ES256)"] -->|signs| S["Signed metadata<br/>typ univault-verifier+jwt"]
    M --> S
    VK["Verifier key (ES256)"] -->|signs| R["Request object<br/>typ oauth-authz-req+jwt"]
    W1["Wallet: platform keys from<br/>/.well-known/univault-platform"] --> W2{"Platform signature,<br/>typ, iss, sub, time"}
    S --> W2
    W2 -->|valid| W3["Identity + verifier keys"]
    W2 -->|anything else| X["Error. Never a name"]
    W3 --> W4{"Request signed by one of<br/>these keys? client_id?"}
    R --> W4
    W3 --> C["VerifierIdentityCard<br/>badge or warning"]
    W4 -->|no| X
```

1. The wallet takes the verifier's identifier (`client_id` of a request without its prefix). It must be exactly `<its platform>/api/v1/verifiers/<id>`.
2. It fetches the request, then the platform's keys from the fixed address, both with `safeFetch()`. **The keys are cached in memory for an hour** (`PLATFORM_KEYS_TTL_MS`, phone clock; a clock that went backwards fetches again; gone when the
   app ends); a statement whose `kid` the cached keys do not know (a rotated platform key) fetches them **once** more, anything else (a bad signature) is not retried. A failed fetch is never cached. The statement about the verifier is the **attestation** in the request's header (`verifyAttestedRequest()`). (`fetchVerifierIdentity()` reads the same from the signed metadata; no screen uses it.)
3. It checks the platform's signature, `typ`, `iss`, `sub`, the key in `cnf`, the addresses in `redirect_uris`, the time (phone's clock ± 10 minutes, at most an hour long) and every member.
4. It checks the request object with the key of that statement: `typ`, kid, signature, `client_id`, `aud`, time, `response_mode`, nonce, query; the `response_uri` must be on the platform and one of the attested addresses ([mobile-wallet.md](../frontend/mobile-wallet.md) section 30).
5. The card shows the identity. Without a valid one there is an error and no name.

## 3. Verified and unverified

- **Verified** means: an operator of UniVault compared the profile with the organisation's documents and decided so. There is no national register of verifiers to ask, so somebody has to; section 6 says what that is worth.
- **Re-verification rule:** a change of `display_name`, `display_name_si`, `legal_name` or `website` sets `unverified`, under a row lock, in the transaction of the change. Changing it back does not bring it back.
  Purpose, privacy policy, registration number and contact do not.
- **Commands** (development and production; the backend stopped with PGlite, which is single-process):

  ```
  npm run org:verify -- <organisationId> [--by <name>]
  npm run org:unverify -- <organisationId> [--by <name>]
  ```

  They print what was decided about (as it was under the lock: compare it with the documents), who and when, and record it in the append-only
  `verifier_verification_events` (`--by`, else the operating system's user). Verifying needs a saved profile with a registration number and a website. Anybody who can run them
  has the database anyway: there is no API for it.

- **Audit:** `verifier_profile_change_events` has field **names**, staff and time, never a value; append-only. Staff see both kinds in the portal, without the operator's name.

## 4. Keys

|            | Verifier key                                                | Platform key                                  |
| ---------- | ----------------------------------------------------------- | --------------------------------------------- |
| Algorithm  | ES256                                                       | ES256                                         |
| Signs      | Request objects                                             | Metadata of verifiers                         |
| Owner      | `verifier:<organisation id>`                                | `platform:univault`                           |
| Made by    | `npm run keys:init`, `POST /verifier/keys` (administrators) | `npm run keys:init`                           |
| Rotated by | Verifier portal                                             | `npm run keys:rotate-platform`                |
| Published  | In the verifier's metadata, **the active one only**         | `/.well-known/univault-platform`, active only |

Private keys are the key store's alone (Decision 014): encrypted PKCS#8 files or the env bundle, decrypted once, checked at start-up (strict in production), never in a log, the database or an
answer. A bank has an RS256 issuer key **and** an ES256 verifier key; neither can be used for the other (owner, algorithm and `typ` differ). **The bundle must be made again** (`npm run keys:bundle`) after
the first `keys:init` with verifiers. A key in a retired state verifies nothing: a request lives minutes, and a key that was given up must not be accepted.

## 5. Public documents

`GET /.well-known/univault-verifier/api/v1/verifiers/<id>` (as for issuers, the well-known part goes between host and path):

```json
{
  "verifier_id": "https://…/api/v1/verifiers/agency-a",
  "display_name": "Lanka Talent Bridge (Demo)",
  "display_name_si": "ලංකා ටැලන්ට් බ්‍රිජ් (ආදර්ශන)",
  "legal_name": "Lanka Talent Bridge Recruitment (Private) Limited (Demo)",
  "website": "https://lanka-talent-bridge.example/",
  "privacy_policy_url": "https://lanka-talent-bridge.example/privacy",
  "purpose": "To check where you work before a job interview.",
  "verification_status": "verified",
  "jwks": {
    "keys": [
      { "kty": "EC", "crv": "P-256", "x": "…", "y": "…", "kid": "…", "alg": "ES256", "use": "sig" }
    ]
  }
}
```

- With `Accept: application/jwt`: the same members plus `iss` (the platform), `sub` (= `verifier_id`), `iat` and `exp` (15 minutes), signed by the **platform** key, `typ` `univault-verifier+jwt`. Wallets use this form only.
- `GET /.well-known/univault-platform`: `{ platform, jwks }`.
- `Cache-Control: public, max-age=60`, `Vary: Accept`. 404 `VERIFIER_NOT_FOUND` for an organisation that does not verify. No staff, contact email or registration number.
- **Why the platform signs, not the verifier:** a verifier can sign any name with its own key. What the holder needs is somebody else's word for it, and the verifier's keys bound to that word.

**Request objects** (`signRequestObject()`, Decision 041, [verification-sessions-api.md](../api/verification-sessions-api.md) section 3): `typ` `oauth-authz-req+jwt` (OpenID4VP 1.0 §5), kid, `client_id` = `verifier_attestation:` + the verifier identifier, `aud`
`https://self-issued.me/v2` (§5.8), `iat`, `exp`. The helper sets these itself and refuses a payload that does. In the `jwt` header: the platform's **attestation** (`typ` `verifier-attestation+jwt`, §12) with the key that signed (`cnf`), the one address for the answer
(`redirect_uris`) and the profile above. Keys in `client_metadata` must not verify a request (§5.1), and are not looked at. No `iss` (§5: wallets ignore it).

## 6. Verification sessions: what staff see (Decision 042)

- The waiting screen's endpoints (`GET /verifier/sessions`, `GET /verifier/sessions/:id/status`, cancel; [verification-sessions-api.md](../api/verification-sessions-api.md) §3) return the lifecycle state, version, times, the template and a fixed outcome code. **Never claims or
  secrets:** no nonce or its hash, no OpenID4VP `state`, no handle, request_uri or response_uri, no request object, no `vp_token`, disclosures, KB-JWT or claim values, no wallet `error_description`, no staff ids or e-mail addresses (a test checks a deny-list of keys at
  any depth). `Cache-Control: no-store` on every answer.
- **Another organisation's session is `404`, the same answer as an unknown id, never `403`:** a 403 would confirm that the id exists. Only verifier portal tokens count (an issuer portal token is 401).
- The wallet's answer is not stored or logged; of an error answer only an OpenID4VP error code from a whitelist is kept (`wallet_error` otherwise). The audit (`verification_session_events`) has ids, states, that code and the time.
- The status endpoint is rate limited per staff member (120 a minute).
- **Scope (Decision 045):** an administrator sees every session of the organisation, an officer only the sessions they started; every staff endpoint of a session (lists, history, status, result, events, cancel) applies it through one condition
  (`visibleTo()`), and a colleague's session is the same 404 as another organisation's. Least privilege: officers at a counter need their own verifications only.
- **History** (`GET /verifier/sessions/history`, `/:id/events`): states, times, template, credential type, who started it and fixed reason codes. **Never a claim or disclosure** (the result endpoint is the only place for claims, for 24 hours, and its views are
  audited), never the nonce, state, request object or a wallet's text. Its cursor is not secret; it is read strictly and the scope applies to every page.

## 7. Checking presentations (Decisions 043 and 044)

[presentation-verification.md](../verification/presentation-verification.md) has every check; the security properties:

- **Replay protection:** every key-binding JWT must carry the session's newest nonce (stored only as a hash; compared after the signature by crypto-core) and the verifier's whole `client_id` as `aud`, and be at most 5 minutes old. A presentation made for one
  session fails `wrong_nonce` in any other (tested end to end). A session takes one answer: the lifecycle refuses a second one (Decision 042).
- **Fail closed:** accepted only if all five checks passed (`computeOutcome()`, and a database CHECK on `verification_results`). An exception inside a check fails it (`internal_error`); a status lookup that fails is `status_unavailable`; claims that failed signature
  or integrity are never compared with the template (`policy` not checked).
- **No issuer-visible tracking:** the revocation status is looked up inside the backend (the status service, one issuer, one id): no request to a status endpoint, no record, no log line. The issuer cannot learn where, when or by whom its credentials are
  verified. The wallet is told `200 {}` whatever the outcome.
- **What is kept:** the result as codes only; the template's claims of an accepted result for `VERIFICATION_RESULT_RETENTION_HOURS` (24); nothing of a rejected one; over-disclosure is refused (Decision 044). Every view of a result is recorded with claim names,
  never values. Claims, tokens, KB-JWTs and nonces are never logged (tests capture the logs).
- **Algorithms:** issuer `RS256` only (an allow-list; `none` and symmetric algorithms refused), key-binding `ES256` only; `typ` `dc+sd-jwt` and `kb+jwt` required.

## 8. Limitations

- **UniVault is the trust anchor.** One organisation decides, without a legal framework, published criteria, appeal, or audit. EU wallets are to rely on trust lists and access certificates of relying parties, kept by states; see
  [comparison-notes.md](../thesis/comparison-notes.md) §2.16.
- **The wallet gets the platform's key over TLS** from the address in its build. Whoever controls that address can replace the key: the signature does not protect against a compromised platform, only against everybody else (and makes the statement checkable wherever it comes from). Pinning the
  key in the wallet's build would be stronger, and needs a way to rotate it.
- Every request makes the wallet ask the platform about that verifier: **the platform learns which verifier a wallet is dealing with, and when** (not the holder, no credential, no request). Since Decision 041 the request carries a verifier attestation (§12) and the wallet asks for no metadata; but the platform **hosts the request**, so it still learns that some wallet fetched one of that verifier.
- UniVault's own types (`univault-verifier+jwt`, the well-known names) are not registered, and other wallets do not know them. The `verifier_attestation` prefix (§5.9.3, §12), the standard way to say nearly the same, is used for requests (Decision 041).
- The registration number is not checked against anything by software, and may change without a new verification.
- The name rule (section 1.1) catches mixed alphabets only, not a look-alike in one alphabet; it is applied when a profile is saved, so names saved before 3 Dec 2026 are not re-checked (the seed's pass; the wallet's caution line covers the rest).
- The operator's name in the events is what was typed; access to the server is what counts.
- A profile has no version: two administrators who save at once do not notice.
- Disclosed claims are kept in plain JSONB for the retention period: encryption at rest is future work (§7).
