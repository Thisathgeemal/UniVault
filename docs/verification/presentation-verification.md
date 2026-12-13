# Checking a presentation (crypto-core `verifyPresentation`, backend `verifyPresentationForSession`)

**Sprint:** S3 · **Requirements:** FR-VER-02, FR-VER-03, NFR-01, NFR-08 · **Decisions:**
[043](../dev-log/decisions.md#decision-043-disclosed-attributes-are-stored-only-for-accepted-results-for-a-limited-retention-period),
[044](../dev-log/decisions.md#decision-044-over-disclosure-fails-policy), [047](../dev-log/decisions.md#decision-047-optional-claims-via-dcql-claim_sets-max-3-default-off-in-wallet) (optional claims; also 040, 042),
[056](../dev-log/decisions.md#decision-056-issuer-signatures-are-rs256-only-the-algorithm-is-bound-to-the-key-type-haip-es256-is-future-work) (algorithms),
[057](../dev-log/decisions.md#decision-057-a-credential-status-must-be-fresh-live-or-at-most-status_max_age_seconds-old) (status freshness),
[058](../dev-log/decisions.md#decision-058-issuer-key-validity-windows-and-compromised-keys) (key windows, compromised keys),
[059](../dev-log/decisions.md#decision-059-full-rfc-9901-disclosure-processing-in-the-verifier-and-a-16-character-minimum-salt) (RFC 9901 disclosure processing),
[060](../dev-log/decisions.md#decision-060-a-per-template-status-age-limit-stricter-than-the-platform-never-looser) (per-template status age limit),
[061](../dev-log/decisions.md#decision-061-the-status-evidence-is-stored-with-every-verification-result-no-soft-fail-mode) (status evidence stored; no soft-fail),
[066](../dev-log/decisions.md#decision-066-cryptographic-presentation-verification-lives-in-crypto-core-platform-checks-stay-in-the-backend) (the two layers)
**Code:** `crypto-core/src/common/presentation-verifier.ts` (`verifyPresentation()`: the cryptographic checks 1–3; README "Verifying presentations"), `backend/src/services/presentation-verification.ts` (THE check of a session's answer: `verifyPresentationForSession()`), `verification-results.service.ts` (storage, retention, result view), `verification-sessions.service.ts` (`receiveResponse()`), `claims-validation/src/templates.ts` (`expected`)
**Migrations:** `0019_verification_results.sql`, `0022_issuer_key_compromise.sql`, `0023_verification_status_evidence.sql` · **Tests:** `backend/test/presentation-verification.test.ts` (every check, sub-check and rule with real crypto-core fixtures), `presentation-negative-matrix.test.ts` (every attack and edge case: check, sub-check,
reason, the other four statuses), `presentation-interop.test.ts` (against `@meeco/sd-jwt`), `verification-issuer-keys.test.ts` and `issuer-key-compromise.test.ts` (key windows, compromise), `verification-results.test.ts` (end to end, database rules, result endpoint);
crypto-core `test/sd-jwt-claims.test.ts` (`processDisclosures()`), `test/presentation-verifier.test.ts` (checks 1–3 on their own, round trip, tamper fuzz), backend `presentation-layering.test.ts` (the backend goes through crypto-core) · **Test matrix:** [verification-test-matrix.md](verification-test-matrix.md)
**API:** [verification-sessions-api.md](../api/verification-sessions-api.md) §3.1, §4.3

A wallet answers a verification request with a `vp_token` (OpenID4VP 1.0 §8.1, the DCQL form: a JSON object of credential query ids, each with a list of presentations). Each presentation is an SD-JWT VC with the disclosures the holder chose and a
key-binding JWT (RFC 9901, SD-JWT+KB). `verifyPresentationForSession()` checks it in the request that brings it, then the session becomes `verified` or `rejected` with the first failure's reason.

## 0. The ten pipeline steps (Jira) and where each is done

The verification story lists ten steps. All ten are done by `verifyPresentationForSession()` (`backend/src/services/presentation-verification.ts`), which since 6 Dec 2026 hands steps 1–6 to crypto-core `verifyPresentation()` (§0.1, Decision 066). The
**Layer** column says which: **A** = crypto-core (pure: the presentation, a key resolver, the expected nonce and audience, the clock), **B** = the backend (database, session, template, time limit). The audit of 3 Dec 2026 (Task 10) found the gaps in the last
column, all fixed that day.

| #   | Layer            | Jira step                                                       | Check / sub-check                                                                                                | Function                                                                                                                                                                        | Reason codes                                                                                                                                         | Gap found → fixed (3 Dec)                                                                           |
| --- | ---------------- | --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| 1   | A + B            | Parse the presentation                                          | `issuer_signature/algorithm`, `credential_integrity/format` (limits §2.1)                                        | crypto-core `readUnverifiedPresentation()`, `presentationWithinLimits()`; backend `parseVpToken()` (the vp_token: JSON, queries, presentations)                                 | `malformed_presentation`, `malformed_credential`                                                                                                     | none                                                                                                |
| 2   | B → A            | Retrieve the issuer key                                         | `issuer_signature/issuer`, `/issuer_key`                                                                         | backend: `findIssuer` (`issuers` view), the resolver → `findIssuerKey`; crypto-core `verifyPresentation()` applies its answer (`UNKNOWN_ISSUER`, null, `revoked`, `validUntil`) | `unknown_issuer`, `unknown_issuer_key`, `issuer_key_revoked`, `issuer_key_not_active`                                                                | no key window, no compromise state → Decision 058, migration 0022                                   |
| 3   | A                | Verify the signature (RS256 only; none / HS\* / others refused) | `issuer_signature/algorithm`, `/issuer_key`, `/signature`                                                        | crypto-core `verifyPresentation()` → `verifySdJwtWith()` (OpenSSL on Node, pure JS in the wallet)                                                                               | `unsupported_algorithm`, `invalid_signature`                                                                                                         | `crit` not refused, no alg / key-type binding → Decision 056                                        |
| 4   | A                | Disclosure digests against `_sd`                                | `credential_integrity/disclosures`                                                                               | crypto-core `verifyPresentation()` → `processDisclosures()`                                                                                                                     | `invalid_disclosure`, `duplicate_disclosure`                                                                                                         | top level only, salts of 1 character, `_sd_alg` rules, envelope claims disclosable → Decision 059   |
| 5   | A                | KB-JWT verification                                             | `holder_binding/key_binding`, `/key_binding_header`, `/key_binding_signature`, `/key_binding_claims`, `/sd_hash` | crypto-core `verifyPresentation()` → `verifyKeyBinding()`                                                                                                                       | `key_binding_missing`, `invalid_key_binding`, `unsupported_algorithm`, `wrong_key_binding_type`, `invalid_key_binding_signature`, `sd_hash_mismatch` | none                                                                                                |
| 6   | A (B: the nonce) | Holder key, nonce, audience, freshness                          | `holder_binding/holder_key`, `/nonce`, `/audience`, `/freshness`                                                 | crypto-core `verifyPresentation()` → `verifyKeyBinding()`; backend: the KB-JWT's nonce is the expected one only if its hash is the session's                                    | `holder_key_missing`, `wrong_nonce`, `wrong_audience`, `key_binding_stale`, `key_binding_from_future`                                                | none                                                                                                |
| 7   | B                | Revocation                                                      | `revocation_status/status`                                                                                       | backend `revocationStatus()`, `deps.lookupStatus` (`credentialStatus.lookupForVerification()`)                                                                                  | `credential_revoked`, `credential_superseded`, `credential_expired`, `credential_status_unknown`, `status_unavailable`                               | none                                                                                                |
| 8   | B                | Status-data freshness                                           | `revocation_status/status` (clock), `/status_fresh`                                                              | backend `revocationStatus()`, `effectiveStatusMaxAge()`                                                                                                                         | `status_stale`, `status_unavailable` (dated in the future)                                                                                           | missing → Decision 057; live exempt, future = stale, nothing stored → Decisions 060, 061 (4 Dec)    |
| 9   | B                | Disclosure policy                                               | `policy/*`                                                                                                       | backend `policyOf()` (on crypto-core's `vct` and `disclosedClaims`)                                                                                                             | `unexpected_query`, `too_many_presentations`, `wrong_vct`, `issuer_not_accepted`, `missing_claim`, `extra_claim`, `claim_value_not_accepted`         | read flat disclosures only → now the processed claims (nested ones count for their top-level claim) |
| 10  | B                | Accepted / Rejected                                             | the five checks                                                                                                  | backend `computeOutcome()`, `recordResult()`; 5 s limit                                                                                                                         | first failure in check order; `internal_error` if a check threw                                                                                      | none                                                                                                |

**Issuer key rotation:** a rotated (retired) key stays published and trusted for the credentials it signed while active; a credential whose `iat` is after `retired_at` (+60 s) is refused (`issuer_key_not_active`); a key marked compromised (`npm run keys:compromise`) is refused
for every credential (`issuer_key_revoked`) and left out of the JWKS (§3.1).

### 0.1 Two layers (Decision 066)

```mermaid
flowchart LR
    W["wallet: vp_token"] --> R["backend: receiveResponse()"]
    R --> S["backend: verifyPresentationForSession()<br/>5 s time limit · vp_token envelope and limits"]
    S -- "each presentation" --> C["crypto-core: verifyPresentation()<br/>A: issuer_signature · credential_integrity · holder_binding"]
    S -. "resolveIssuerKey(iss, kid, alg)" .-> DB[("issuers view, issuer_keys:<br/>active / retired_at / compromised_at")]
    C -- "checks 1–3, vct, disclosedClaims (trusted only)" --> S
    S --> ST["B: revocation_status<br/>(status lookup, freshness, evidence)"]
    S --> P["B: policy<br/>(the session's template)"]
    ST --> O["computeOutcome() → recordResult()"]
    P --> O
```

**A, crypto-core `verifyPresentation()`** (`@univault/crypto-core`, also in the wallet's bundle; README "Verifying presentations"): everything that needs only the presentation, a key, the expected nonce and audience and the clock. It never throws for a
presentation, returns the three checks with the same sub-checks and reason codes as before, and hands out `disclosedClaims`, `vct`, `issuer` and `statusReference` ONLY when `issuer_signature` and `credential_integrity` passed. Key windows and revoked keys
are enforced here when the resolver supplies `validFrom` / `validUntil` / `revoked`.

**B, backend `verifyPresentationForSession()`**: what only the platform knows or does: the vp_token (OpenID4VP envelope and its limits), the 5 s time limit, WHICH issuers and keys are trusted (the resolver: the `issuers` view, `findIssuerKey`, migration
0022's compromise, `retired_at`), the session's nonce (only its hash is stored), the status and its freshness, the template's policy, the outcome and storage. The behaviour did not change: every backend test passed unedited (only the function's name), and
`npm run evidence:attacks` printed the same table before and after.

| Check / step                                                                     | Reason code(s)                                                                                                                                                             | Layer                                                       |
| -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| vp_token: JSON, ≤ 5 queries, ≤ 10 presentations, 200 000 characters, depth 16    | `malformed_presentation`                                                                                                                                                   | B (`parseVpToken()`)                                        |
| one presentation: length, ≤ 64 disclosures, depth 16 of every decoded part       | `malformed_presentation`                                                                                                                                                   | A (`presentationWithinLimits()`; B applies it to all first) |
| issuer JWT readable                                                              | `malformed_credential`                                                                                                                                                     | A                                                           |
| issuer `alg` on the allow-list (RS256), no `crit`                                | `unsupported_algorithm`                                                                                                                                                    | A                                                           |
| `iss` names a trusted issuer (an active organisation with `can_issue`)           | `unknown_issuer`                                                                                                                                                           | B decides (resolver: `UNKNOWN_ISSUER`), A applies           |
| the key by `kid`                                                                 | `unknown_issuer_key`                                                                                                                                                       | B looks it up (resolver: null), A requires a kid            |
| a compromised key                                                                | `issuer_key_revoked`                                                                                                                                                       | B knows (migration 0022), A enforces (`revoked`)            |
| key type and alg bound to the header's alg                                       | `unsupported_algorithm`                                                                                                                                                    | A                                                           |
| a retired key's window                                                           | `issuer_key_not_active`                                                                                                                                                    | B knows (`retired_at`), A enforces (`validUntil` + skew)    |
| the signature (and the key's kid = the header's)                                 | `invalid_signature`                                                                                                                                                        | A                                                           |
| `typ` dc+sd-jwt                                                                  | `invalid_typ`                                                                                                                                                              | A                                                           |
| `_sd_alg`, digests, nested / array disclosures, each once, salts, reserved names | `invalid_disclosure`, `duplicate_disclosure`                                                                                                                               | A                                                           |
| an envelope claim disclosed                                                      | `invalid_disclosure`                                                                                                                                                       | A                                                           |
| `vct`                                                                            | `missing_vct`                                                                                                                                                              | A                                                           |
| `iat` / `nbf` / `exp` (60 s skew)                                                | `invalid_issued_at`, `credential_not_yet_valid`, `credential_expired`                                                                                                      | A                                                           |
| KB-JWT placement, `cnf.jwk`, header, signature, claims, `sd_hash`                | `key_binding_missing`, `invalid_key_binding`, `holder_key_missing`, `unsupported_algorithm`, `wrong_key_binding_type`, `invalid_key_binding_signature`, `sd_hash_mismatch` | A                                                           |
| `aud`, `nonce`, `iat` freshness (300 s, 60 s skew)                               | `wrong_audience`, `wrong_nonce`, `key_binding_stale`, `key_binding_from_future`                                                                                            | A (B: which nonce is expected, from the stored hash)        |
| status and its freshness, the evidence                                           | `credential_revoked`, `credential_superseded`, `credential_expired`, `credential_status_unknown`, `status_unavailable`, `status_stale`                                     | B                                                           |
| the template's policy                                                            | `unexpected_query`, `too_many_presentations`, `wrong_vct`, `issuer_not_accepted`, `missing_claim`, `extra_claim`, `claim_value_not_accepted`                               | B                                                           |
| 5 s time limit                                                                   | `internal_error`                                                                                                                                                           | B                                                           |
| an exception inside a check (fail closed)                                        | `internal_error`                                                                                                                                                           | A and B, each for its own checks                            |
| outcome and storage                                                              | first failure                                                                                                                                                              | B (`computeOutcome()`, `recordResult()`)                    |

The status is looked up by the credential's `jti`, read from the UNVERIFIED payload, because the status check runs even when the signature fails (§2, "Dependency"); crypto-core's `statusReference` (the `status` claim, only for a trusted credential) is
for callers that need nothing else.

## 1. Input and output

| Input            | From                                                                                                                                                                                                                                                            |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `vp_token`       | The wallet's form (never stored, never logged)                                                                                                                                                                                                                  |
| `template`       | The session's template id and version (`findTemplate()`)                                                                                                                                                                                                        |
| `clientId`       | `verifierClientId()`: `verifier_attestation:<verifier identifier>`, the KB-JWT's `aud`                                                                                                                                                                          |
| `nonceHash`      | The session's hash of the newest nonce (the nonce itself is only in the signed request)                                                                                                                                                                         |
| `now`            | The injected clock                                                                                                                                                                                                                                              |
| lookups (`deps`) | `findIssuer` (the `issuers` view), `findIssuerKey` (published keys with `activeUntil` = `retired_at` and `compromised`), `lookupStatus` (the status service: `{ status, source, checkedAt, statusUpdatedAt? }`), `statusMaxAgeSeconds`, `statusLookupTimeoutMs` |

Output: `{ outcome: "accepted" | "rejected", checks: [5], disclosedClaims, credentialType, issuerOrgId, firstFailureCode, status }`. `status` = the status evidence (§3.4) or null when the status was not checked. Each check: `{ id, status: "passed" | "failed" | "not_checked", reasonCode, subChecks: [{ id, status, reasonCode }] }`.
`disclosedClaims` only when accepted (the template's claims and their values); `credentialType` only once signature and integrity held; `firstFailureCode` = the reason of the first failed check in the order below. **Never a part of a token.**

## 2. Rules

- **Outcome:** ONE pure function, `computeOutcome(checks)`: `accepted` only if each of the five checks is there exactly once and `passed` (tested for all 3⁵ combinations and for missing, doubled or unknown checks).
- **Dependency:** if `issuer_signature` or `credential_integrity` fails, the claims are not trusted and `policy` is `not_checked`. `holder_binding` and `revocation_status` still run where their input can be read (the status needs an issuer that `iss` names).
- **Fail closed:** an exception inside a check fails that check with `internal_error` (never its message). A status lookup that fails, times out or answers no known status, source or time is `status_unavailable` (until 4 Dec 2026 an answer that was no known
  status left the check `not_checked`; Decision 061 made it a failure with a reason).
- **Several presentations:** each one is checked; per check the worst counts (failed > not_checked > passed). The policy allows exactly one per query.
- **Sub-checks** are evaluated in order: those before the failing one `passed`, it `failed` with the reason, those after `not_checked`.
- **Clock skew: `CLOCK_SKEW_SECONDS` = 60 s** on every time comparison: credential `iat` / `nbf` / `exp`, KB-JWT `iat` (5 min past / 60 s future), a retired key's end, a status's `checkedAt`. RFC 9901 §7.3 leaves the value to the verifier; a minute covers phones whose clocks are a
  few seconds off and is small next to every lifetime it is applied to.

### 2.1 Limits (Decision 053)

Checked by `parseVpToken()` (the vp_token) and crypto-core `presentationWithinLimits()` (each presentation, also inside crypto-core `verifyPresentation()`) BEFORE any signature, in one pass over the text (the depth by `jsonDepthWithin()`, which skips brackets inside strings, before `JSON.parse`). Beyond any limit the answer is **`malformed_presentation`** (`issuer_signature` and
`credential_integrity` failed, the rest `not_checked`), never a crash or a long computation. No new reason code.

| Constant              | Value   | What                                                                                                                  |
| --------------------- | ------- | --------------------------------------------------------------------------------------------------------------------- |
| `MAX_VP_TOKEN_LENGTH` | 200 000 | Characters of the `vp_token` (a real Employment answer: ~3 KB; with a 40 KB photo: ~60 000)                           |
| `MAX_QUERIES`         | 5       | Query ids in the DCQL answer (UniVault's queries have one)                                                            |
| `MAX_PRESENTATIONS`   | 10      | Presentations of one query (the policy then allows exactly one)                                                       |
| `MAX_DISCLOSURES`     | 64      | Disclosures of one presented credential (the largest schema has fewer than 25 claims)                                 |
| `MAX_JSON_DEPTH`      | 16      | Nesting in the `vp_token` and in each decoded issuer-JWT header and payload, disclosure and KB-JWT header and payload |

The body itself is capped by the route at 256 KB (API doc §4.3: `413`, nothing changes).

### 2.2 Time limit (Decision 053)

`verifyPresentationForSession()` (called by `receiveResponse()`; until 6 Dec 2026 a separate `verifyPresentationWithin()`) gives a check `VERIFICATION_TIMEOUT_MS` = **5 s**. When it has not finished, the answer is **rejected with `internal_error`** on `issuer_signature` (the rest `not_checked`): fail closed. JavaScript cannot
stop the check half-way: its lookups still finish and their result is dropped. Tests inject a slow lookup (`AppDependencies.verification`, `presentationDeps`) and a shorter limit.

## 3. The five checks

### 3.1 `issuer_signature`

| Sub-check    | Rule                                                                                                                                                                                                                                   | Reason on failure                                                                            |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `algorithm`  | Header `alg` on the allow-list: **`RS256` only** (Decision 056; `CLIENT_METADATA.sd-jwt_alg_values`): `none`, `HS*`, `ES*`, `PS*` refused; **no `crit`** header (RFC 7515 §4.1.11). A presentation that cannot be parsed fails here    | `unsupported_algorithm`, `malformed_credential`                                              |
| `issuer`     | `iss` is exactly `issuerIdentifier(PUBLIC_BASE_URL, id)` and `id` is in the `issuers` view (an organisation with `can_issue`)                                                                                                          | `unknown_issuer`                                                                             |
| `issuer_key` | A non-empty header `kid` is a published key of that issuer; **not compromised** (Decision 058); **`kty` RSA and, if the key names one, `alg` RS256** (no alg confusion); a **retired** key only for an `iat` up to `retired_at` + 60 s | `unknown_issuer_key`, `issuer_key_revoked`, `unsupported_algorithm`, `issuer_key_not_active` |
| `signature`  | crypto-core `verifySdJwt()` with that JWK: RS256 signature and `kid` match                                                                                                                                                             | `invalid_signature`                                                                          |

**Keys:** active and retired keys stay published (older credentials stay valid after a rotation). A retired key signed only until it was retired; there is no lower bound (`iat` before `created_at`): whoever holds a key chooses `iat`, so it would protect nothing. A stolen key is
handled by `npm run keys:compromise -- <issuerId> <kid>` (only a retired key: rotate first): every credential it signed is refused and the key leaves the JWKS.

The issuer is resolved before the algorithm is judged, so that the status can still be asked for (check 4). There is no "inactive" flag on organisations: one that may not issue (`can_issue = false`) is not in the `issuers` view and is as unknown as any other
(the backend rule "look an issuer up in `issuers`").

### 3.2 `credential_integrity`

| Sub-check         | Rule                                                                                                                                                                                                                        | Reason on failure                                                     |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `format`          | `<issuer JWT>~<disclosure>~…~<KB-JWT>`, header and payload JSON objects                                                                                                                                                     | `malformed_credential`                                                |
| `type`            | Header `typ` = **`dc+sd-jwt` only** (what UniVault issues, the SD-JWT VC media type since draft -06; the older `vc+sd-jwt` is refused; one issuer key also signs status JWTs, so a verifier of credentials must require it) | `invalid_typ`                                                         |
| `disclosures`     | crypto-core **`processDisclosures()`** (RFC 9901 §7.1, Decision 059), see below                                                                                                                                             | `invalid_disclosure`, `duplicate_disclosure`                          |
| `vct`             | A non-empty string                                                                                                                                                                                                          | `missing_vct`                                                         |
| `validity_period` | `iat` a number, at most 60 s ahead; `nbf` (if any) at most 60 s ahead; `exp` (if any) not more than 60 s past                                                                                                               | `invalid_issued_at`, `credential_not_yet_valid`, `credential_expired` |

**Disclosure processing** (`crypto-core/src/common/sd-jwt-claims.ts`):

- each disclosure valid base64url of strict UTF-8 JSON: `[salt, name, value]` (object property) or `[salt, value]` (array element); the salt a string of at least **`MIN_SALT_LENGTH` = 16** characters (UniVault makes 22: 16 random bytes);
- `_sd_alg` absent (= sha-256) or `"sha-256"`, at the top level only;
- property disclosures are found from `_sd` arrays at any level, also inside a disclosed value (nested); array elements from `{"...": digest}` (only that one member); digests nobody discloses are decoys (allowed);
- refused: a name `_sd`, `...` or `_sd_alg`; a disclosed name that is a plain claim of the same object; two disclosures of one name in one object; the same disclosure twice; a digest twice anywhere; a disclosure referenced by no digest or from the wrong kind of place;
- **SD-JWT VC:** `iss`, `nbf`, `exp`, `cnf`, `vct`, `vct#integrity`, `status` must never be disclosed selectively (`NEVER_DISCLOSED_CLAIMS`);
- the duplicates are `duplicate_disclosure`, every other refusal `invalid_disclosure`. The processed claims (every disclosure in place, `_sd` gone) are what the policy reads.

### 3.3 `holder_binding`

crypto-core `verifyKeyBinding()` (RFC 9901 §7.3) on the same text. The key is the credential's `cnf.jwk` and nothing else.

| Sub-check               | Rule                                                                                                                                                                                                                                                                                                                                                                     | Reason on failure                                 |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------- |
| `key_binding`           | Exactly one KB-JWT, the last part, a JWS (a second one is read as a disclosure and fails `credential_integrity`)                                                                                                                                                                                                                                                         | `key_binding_missing`, `invalid_key_binding`      |
| `holder_key`            | The credential has a usable `cnf.jwk`: EC P-256 public key on the curve, no private member (`d`), no other `kty` / `crv`                                                                                                                                                                                                                                                 | `holder_key_missing`                              |
| `key_binding_header`    | `alg` ES256, `typ` `kb+jwt`, no `crit`                                                                                                                                                                                                                                                                                                                                   | `unsupported_algorithm`, `wrong_key_binding_type` |
| `key_binding_signature` | Signed by `cnf.jwk`                                                                                                                                                                                                                                                                                                                                                      | `invalid_key_binding_signature`                   |
| `key_binding_claims`    | `iat`, `aud`, `nonce`, `sd_hash` of the right types                                                                                                                                                                                                                                                                                                                      | `invalid_key_binding`                             |
| `sd_hash`               | SHA-256 of exactly the bytes sent up to and including the last `~` before the KB-JWT                                                                                                                                                                                                                                                                                     | `sd_hash_mismatch`                                |
| `audience`              | `aud` = the session's whole `client_id` (with its prefix)                                                                                                                                                                                                                                                                                                                | `wrong_audience`                                  |
| `nonce`                 | `nonce` = the session's newest nonce                                                                                                                                                                                                                                                                                                                                     | `wrong_nonce`                                     |
| `freshness`             | `iat` at most 5 minutes old and at most 60 s ahead                                                                                                                                                                                                                                                                                                                       | `key_binding_stale`, `key_binding_from_future`    |
| `holder_key_active`     | **The platform's own (backend, Decision 086):** `cnf.jwk`'s RFC 7638 thumbprint is not in `holder_key_deactivations` of the issuer `iss` names. Asked only when the nine above passed AND the status is not `credential_revoked` / `credential_superseded` (then `not_checked`, Decision 087); without a UniVault issuer: passed; a lookup that throws: `internal_error` | `holder_key_deactivated`                          |

**A lost device (13 Dec 2026, Decisions 085–087).** A recovery case deactivates the old phone's holder keys and revokes its
credentials. A verifier sees `credential_revoked`; holder_binding is then `not_checked` (its last sub-check is not asked), so no result
says why. Only a credential whose status still passes (a cache, a race) fails `holder_key_active` / `holder_key_deactivated`
([device-recovery.md](../security/device-recovery.md)).

**The nonce is stored only as a hash.** The KB-JWT's own `nonce` is passed to `verifyKeyBinding()` as the expected one if (and only if) its SHA-256 equals the session's hash (constant-time); otherwise a random value that matches nothing. The comparison itself
therefore still happens after the signature, inside crypto-core.

**Replay:** a presentation made for one session carries that session's nonce (and `aud`); sent to any other session it fails `nonce`. Nonces are per fetch of the request (at most 3, the newest counts), and a session takes one answer: a second one is refused
by the lifecycle (Decision 042). Tested end to end ("replay" in `verification-results.test.ts`).

### 3.4 `revocation_status`

`lookupStatus(issuerId, jti)` = the status service's `lookupForVerification()` for that one issuer: the same rule as the public status endpoints (`effectiveStatus()`, only signed credentials), one SELECT. **Inside the backend: no request, no record, no log line, no event.**
The issuer cannot learn who verified which credential, or when (tested: every issuer table and the issuer's view of the credential are unchanged by a verification). It answers `{ status, source: "live", checkedAt: <when the read happened>, statusUpdatedAt }`.

**The rules (Decisions 057, 060, 061).** All fail closed; no configuration can soften them and there is **no soft-fail mode**: only a `valid` status that is fresh passes. Evaluated in this order:

| Situation                                                                                                   | Sub-check      | Result                              | Stored `status_result` |
| ----------------------------------------------------------------------------------------------------------- | -------------- | ----------------------------------- | ---------------------- |
| `iss` names no UniVault issuer                                                                              | –              | not_checked                         | (none)                 |
| `jti` is no UUID (no lookup is made)                                                                        | `status`       | failed: `credential_status_unknown` | `unknown`              |
| Lookup error, or no answer within `STATUS_LOOKUP_TIMEOUT_MS` (2 s)                                          | `status`       | failed: `status_unavailable`        | `unavailable`          |
| Answer with no known status, no known source, or a `checkedAt` that is no time                              | `status`       | failed: `status_unavailable`        | `unavailable`          |
| `checkedAt` more than 60 s (`CLOCK_SKEW_SECONDS`) in the future: a clock problem, checked before the status | `status`       | failed: `status_unavailable`        | `unavailable`          |
| `revoked`                                                                                                   | `status`       | failed: `credential_revoked`        | `revoked`              |
| `superseded` (replaced)                                                                                     | `status`       | failed: `credential_superseded`     | `superseded`           |
| `expired`                                                                                                   | `status`       | failed: `credential_expired`        | `expired`              |
| `unknown` (no record: never signed, another issuer's, no such id)                                           | `status`       | failed: `credential_status_unknown` | `unknown`              |
| `valid`, `now − checkedAt` > the limit                                                                      | `status_fresh` | failed: `status_stale`              | `stale`                |
| `valid`, within the limit                                                                                   | both passed    | passed                              | `active`               |

- **The limit** = `effectiveStatusMaxAge(STATUS_MAX_AGE_SECONDS, template)`: the platform's `STATUS_MAX_AGE_SECONDS` (config, default 300 s, 1–86400) or the template's `maxStatusAgeSeconds` when that is stricter (Decision 060; `kyc-verification` = 60 s). A template can never loosen it. Exactly at the limit passes, one second (even one millisecond) beyond is stale.
- **Every source is held to the age.** UniVault's own lookup is `live` and seconds old at most, so it passes; the rule matters as soon as a status comes from a cache or a signed list (IETF Token Status List, future work). Until 4 Dec 2026 a `live` status passed whatever its `checkedAt`, and a future `checkedAt` was `status_stale`.
- **A revoked or superseded status is final** and needs no freshness: a stale "revoked" still fails with `credential_revoked`. Only `valid` must be fresh.
- **`unknown` is never treated as valid** and neither is `unavailable`; there is no setting, flag or fallback that would accept them (why: §3.4.2 and [verification-status.md](../security/verification-status.md)).
- UniVault has no "suspended" status; `superseded` is its closest equivalent.

#### 3.4.1 The status evidence (Decision 061)

`verifyPresentationForSession()` returns `status: { result, source, checkedAt, ageSeconds, maxAgeSeconds }` (null when the check did not run), and `recordResult()` stores it with the result (migration 0023, §6):

| Field           | Column                   | Meaning                                                                                                   |
| --------------- | ------------------------ | --------------------------------------------------------------------------------------------------------- |
| `result`        | `status_result`          | `active` \| `revoked` \| `superseded` \| `expired` \| `unknown` \| `unavailable` \| `stale` (table above) |
| `source`        | `status_source`          | `live` \| `cached` \| `signed_list`; null when no lookup answered                                         |
| `checkedAt`     | `status_checked_at`      | When the status was true (live: when the read happened); null when no lookup answered                     |
| `ageSeconds`    | `status_age_seconds`     | `now − checkedAt`, whole seconds rounded **up** (0 at or after now); null without `checkedAt`             |
| `maxAgeSeconds` | `status_max_age_seconds` | The limit applied (platform or template, the smaller)                                                     |

**Not stored:** the credential id (`jti`) and `statusUpdatedAt` (when the issuer last issued, revoked or replaced it). Both are near-unique per credential: storing them would let one verifier link two sessions of the same holder, beyond what a verifier already
stores (Decision 043: the template's claims of an accepted result, for 24 hours). `status_checked_at` is the verifier's own clock, seconds from `verified_at`; `status_age_seconds` is a small integer; the rest are fixed codes. A result records the status **at the time of
verification**: the table is append-only, so a later revocation never changes it (tested).

With several presentations, the evidence is that of the presentation whose status check counts (the worst, §2).

#### 3.4.2 Why there is no soft-fail mode

A soft-fail mode accepts a credential whose status cannot be checked. It turns every outage, timeout or blocked lookup into an acceptance of a possibly revoked credential, and an attacker who can delay or block the lookup chooses that outcome; revocation that can be
skipped protects nobody. Browsers' soft-fail OCSP is the well-known example. For a verifier, accepting a revoked employment or KYC credential is a wrong decision about a person, made on data the verifier cannot later justify (PDPA No. 9 of 2022: the verifier is
accountable for the personal data it processes and the decisions it bases on them). The cost is availability: when the status source is down, verifications fail with "The credential’s status could not be checked. Try again later." instead of passing.

### 3.5 `policy` (the session's template)

| Sub-check         | Rule                                                                                                                                                                                                                                                                         | Reason on failure                            |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| `presentations`   | Only the template's query id (`toDcqlQuery()`: the template id); exactly one presentation for it                                                                                                                                                                             | `unexpected_query`, `too_many_presentations` |
| `credential_type` | `vct` is one of the template's `credentialTypes`                                                                                                                                                                                                                             | `wrong_vct`                                  |
| `accepted_issuer` | `acceptedIssuers` is `any`, or names the issuer                                                                                                                                                                                                                              | `issuer_not_accepted`                        |
| `required_claims` | Every required attribute is disclosed (optional ones may be missing)                                                                                                                                                                                                         | `missing_claim`                              |
| `no_extra_claims` | **No disclosed claim beyond the template** (Decision 044): over-disclosure is refused, the extras discarded; optional attributes are the template's. A disclosure counts for its top-level claim (a nested or array-element disclosure under a claim not asked for is extra) | `extra_claim`                                |
| `claim_values`    | An attribute's `expected` value, if any: `age-verification` requires `age_over_18 === true`                                                                                                                                                                                  | `claim_value_not_accepted`                   |

`expected` is a member of a template attribute (claims-validation `templates.ts`). It is not in the DCQL query: it changes what is accepted, never what is asked for, so it is stated for the released version 1 of age verification. An optional attribute that is left out
has no value to check.

**Optional claims and claim sets (Decision 047).** For a template with optional attributes (today `kyc-verification` v2: `nationality`), the query lists `claim_sets`, and the presented claims must (a) include every required claim, (b) contain only the template's
claims and (c) match exactly one listed set. (a) is `required_claims`, (b) is `no_extra_claims`. **(c) has no sub-check and no reason code of its own (`claim_set_not_matched` was not added)** because it cannot fail on its own: `toDcqlQuery()` lists EVERY
combination of optional claims, each with all required claims, so a set of claims that passes (a) and (b) is the required claims plus some combination of optional ones, which is exactly one listed set (the sets are all different). A reason code that can never be
the first failure would only be dead code. `backend/test/presentation-verification.test.ts` goes through every subset of a two-optional template's claims plus one claim beyond it (31 presentations): accepted exactly for the 4 listed sets, else `missing_claim` (23)
or `extra_claim` (4). Should claim sets ever be written by hand (not every combination), (c) would need its own sub-check and code. The sub-checks are checked in the table's order with an early end; the stored result has no claim that was left out.

## 4. Reason codes

A fixed whitelist (`REASON_CODES`) of **39 codes** (35 until 3 Dec 2026; Task 10 added `issuer_key_revoked`, `issuer_key_not_active`, `status_stale`; 13 Dec 2026 added `holder_key_deactivated`, Decision 086); each fits `^[a-z][a-z0-9_]{1,39}$` (the CHECKs of `outcome_reason_code` and `verification_results`). Optional claims (Decision 047) added none: a presentation that matches no listed claim set always fails `missing_claim` or
`extra_claim` first (§3.5).

| Code                            | Check                            | Meaning                                                                                                                                          |
| ------------------------------- | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `malformed_presentation`        | issuer_signature, integrity      | The `vp_token` is no DCQL answer (no JSON object of query ids with 1–10 strings)                                                                 |
| `malformed_credential`          | issuer_signature, integrity      | A presentation is no SD-JWT                                                                                                                      |
| `unsupported_algorithm`         | issuer_signature, holder_binding | `alg` not allowed (issuer: RS256; KB-JWT: ES256), a `crit` header, or a key of another type                                                      |
| `unknown_issuer`                | issuer_signature                 | `iss` names no UniVault issuer                                                                                                                   |
| `unknown_issuer_key`            | issuer_signature                 | The issuer never published the `kid` (or there is none)                                                                                          |
| `issuer_key_revoked`            | issuer_signature                 | The key was marked compromised (Decision 058)                                                                                                    |
| `issuer_key_not_active`         | issuer_signature                 | Signed by a retired key after it was retired (`iat` > `retired_at` + 60 s)                                                                       |
| `invalid_signature`             | issuer_signature                 | The issuer's signature does not hold                                                                                                             |
| `invalid_typ`                   | integrity                        | `typ` is not `dc+sd-jwt`                                                                                                                         |
| `invalid_disclosure`            | integrity                        | A disclosure is malformed, too short a salt, a reserved or envelope name, not signed by the issuer (modified, foreign), or `_sd_alg` not sha-256 |
| `duplicate_disclosure`          | integrity                        | A disclosure, claim name or digest twice, or a plain claim disclosed again                                                                       |
| `missing_vct`                   | integrity                        | No `vct`                                                                                                                                         |
| `credential_expired`            | integrity, revocation_status     | `exp` past (60 s skew), or the status service says expired                                                                                       |
| `credential_not_yet_valid`      | integrity                        | `nbf` ahead                                                                                                                                      |
| `invalid_issued_at`             | integrity                        | `iat` missing or ahead                                                                                                                           |
| `key_binding_missing`           | holder_binding                   | No KB-JWT                                                                                                                                        |
| `invalid_key_binding`           | holder_binding                   | The KB-JWT or its claims cannot be read                                                                                                          |
| `holder_key_missing`            | holder_binding                   | No usable `cnf.jwk`                                                                                                                              |
| `wrong_key_binding_type`        | holder_binding                   | `typ` is not `kb+jwt`                                                                                                                            |
| `invalid_key_binding_signature` | holder_binding                   | Not signed by the credential's holder key                                                                                                        |
| `sd_hash_mismatch`              | holder_binding                   | Made for other disclosures                                                                                                                       |
| `wrong_audience`                | holder_binding                   | Made for another verifier                                                                                                                        |
| `wrong_nonce`                   | holder_binding                   | Made for another session (replay)                                                                                                                |
| `key_binding_stale`             | holder_binding                   | More than 5 minutes old                                                                                                                          |
| `key_binding_from_future`       | holder_binding                   | More than 60 s ahead                                                                                                                             |
| `holder_key_deactivated`        | holder_binding                   | The holder key was deactivated by its issuer (lost device, a recovery case); not reported for a revoked or replaced credential                   |
| `credential_revoked`            | revocation_status                | Revoked by its issuer                                                                                                                            |
| `credential_superseded`         | revocation_status                | Replaced by a reissue                                                                                                                            |
| `credential_status_unknown`     | revocation_status                | No status (unknown, never signed, another issuer's, `jti` no id)                                                                                 |
| `status_unavailable`            | revocation_status                | The lookup failed, timed out (2 s) or answered nothing usable, or the status is dated more than 60 s in the future (Decision 061)                |
| `status_stale`                  | revocation_status                | The status is older than the limit: `STATUS_MAX_AGE_SECONDS` or the template's stricter `maxStatusAgeSeconds` (Decisions 057, 060)               |
| `unexpected_query`              | policy                           | An answer to a query the request did not have                                                                                                    |
| `too_many_presentations`        | policy                           | More than one presentation for the query                                                                                                         |
| `wrong_vct`                     | policy                           | Another credential type than the template's                                                                                                      |
| `issuer_not_accepted`           | policy                           | The template does not accept this issuer                                                                                                         |
| `missing_claim`                 | policy                           | A required claim was not disclosed (a missing optional one is no failure)                                                                        |
| `extra_claim`                   | policy                           | A claim beyond the template, optional ones included, was disclosed (Decision 044)                                                                |
| `claim_value_not_accepted`      | policy                           | A value is not the template's `expected` one (e.g. `age_over_18` false)                                                                          |
| `internal_error`                | any                              | The check threw (fail closed)                                                                                                                    |

**The verifier portal has words for every code**, in English and Sinhala, in ONE module (`verifier-portal/src/verify/reason-texts.ts` + `reasons.*` in the locales), grouped by the check that uses it first (`internal_error` under `any`), used by the result page,
the live screen and the history timeline (verifier-portal.md §6.6). An unknown code shows the generic words. `verifier-portal/test/reason-texts.test.ts` reads this file's `REASON_CODES` and fails for a code without words: a new code needs a line in all three places.
The limits and the time limit (§2.1–§2.2) added no code; the three of Task 10 have words in both languages (Sinhala to be reviewed), and `status_fresh` has a sub-check name.

## 5. In the request (`receiveResponse()`)

1. The form is read (`state` plus exactly one of `vp_token` / `error`); a malformed form is `400 invalid_request` and changes nothing.
2. Transaction 1: the session (locked, after lazy expiry) must match `state` and be `request_retrieved` → `response_received`.
3. `verifyPresentationForSession()` **outside** a transaction (its lookups use the database; PGlite has one connection).
4. Transaction 2: `response_received` → `verified` or `rejected` (`reasonCode` = `firstFailureCode`) and the result through `recordResult()`. If the session was cancelled or expired in between, that stays and nothing is kept.
5. The wallet gets `200 { "univault_outcome": "accepted" }` (now `verified`) or `200 { "univault_outcome": "rejected" }` (now `rejected`), built from the session state alone by `responseBody()` (Decision 049, amending 043; API doc §4.3).
   Never a reason code or a check: which check failed is the verifier's business, and telling the sender would be an oracle for forged presentations. `{}` if the session was cancelled or expired meanwhile.

## 6. What is stored

| Table                       | What                                                                                                                                                     | Rules (migration 0019)                                                                                                                                                                                                                                                                                    |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `verification_results`      | Outcome, checks (ids, statuses, reason codes), first failure, credential type, issuer, time, retention end; the status evidence (§3.4.1, migration 0023) | CHECK: `accepted` ⇔ all five `passed` ⇔ no first failure ⇔ a retention end; the checks hold nothing but `id`, `status`, `reasonCode`, `subChecks`; append-only. 0023: the evidence complete or absent, stale ⇒ age > limit, active ⇒ age ≤ limit, accepted ⇒ `active` (`NOT VALID`: older rows have none) |
| `verification_disclosures`  | The template's claims of an accepted result, **encrypted** (`ciphertext`, Decision 050)                                                                  | Composite key `(session_id, outcome = 'accepted')` → only accepted results; deleted after `expires_at`; migration 0021: CHECK `v1.<kid>.<iv>.<ct>`, no plaintext                                                                                                                                          |
| `verification_result_views` | Staff member, session, NAMES of the claims shown, what was shown (`disclosures`), time                                                                   | Names only (a CHECK); append-only                                                                                                                                                                                                                                                                         |

Never stored or logged: the `vp_token`, a presentation, a disclosure, the KB-JWT, the nonce, claim values in logs. Logs: session id, organisation, from / to, reason code; for a result view, ids, outcome and the number of claims.

## 7. Retention

`VERIFICATION_RESULT_RETENTION_HOURS` (default 24, 1–720): how long the disclosed claims of an accepted result are kept. They are deleted lazily: by every read of a result (`purgeExpiredDisclosures()` before the read) and when the backend starts
(`server.ts`), and every `VERIFICATION_PURGE_INTERVAL_MINUTES` (default 60) by `startDisclosurePurge()` (Decision 054; stopped cleanly on shutdown). The result without claims stays (`disclosuresExpired: true`). Rejected results never had claims.

**Encrypted at rest (Decision 050):** AES-256-GCM with the key store's data key, a random IV per value, the session id as associated data; decrypted only by the result endpoint. Design, key handling and threat model:
[verification-data-encryption.md](../security/verification-data-encryption.md). The purge is unchanged.

## 8. Limitations

- **Cross-implementation (backend):** `backend/test/presentation-interop.test.ts` runs credentials ISSUED by `@meeco/sd-jwt` 1.3.2 (flat, decoys, nested, array elements, Meeco's own salts) through `verifyPresentationForSession()`, UniVault's credentials through Meeco, and 10 tampered
  presentations through both: **no disagreement**. Section E puts crypto-core `verifyPresentation()` alone next to Meeco on 13 valid and tampered samples: they agree on 12; the one disagreement is a KB-JWT 10 minutes old (crypto-core
  `key_binding_stale` after 300 s; Meeco accepts within its default ±600 s `iat` window; at 11 minutes both refuse; matrix §4). Meeco leaves `aud`, `nonce` and the issuer `alg` to its caller (the test checks them as a Meeco verifier would have to). Details: [verification-test-matrix.md](verification-test-matrix.md) §4.
- **The holder's side (Decision 065):** every presentation the engine is tested with that is meant to pass, and every one the wallet sends, is built by crypto-core `createPresentation()`; a property test feeds it random credentials and
  subsets and checks this engine's verdict (accepted exactly when the template is satisfied, else `missing_claim` / `extra_claim`), and Meeco verifies its output ([verification-test-matrix.md](verification-test-matrix.md) §9). The attacks of
  the negative tests are forged by hand on purpose: `createPresentation()` refuses to make them.
- **HAIP:** issuer signatures are RS256 (Decision 056); the OpenID4VC High Assurance Interoperability Profile asks for ES256. Future work.
- **Checked against an independent implementation:** the wallet's presentations are verified by `@meeco/sd-jwt` 1.3.2 (a wallet dev dependency, not in the app) as well as by crypto-core, and both refuse the same 13 forgeries (`wallet/test/presentation-interop.test.ts`; script
  `scripts/evidence/s3-decode-presentation.mjs`). No disagreement found. Meeco does not check `aud` or `nonce` itself: a verifier using it compares them from `decodeSDJWT()`. `@sd-jwt/core` was not used for this: crypto-core depends on it, so it is not independent.
- No encrypted answer (`direct_post.jwt`), no `wallet_nonce` (see the API doc §7).
- Issuer trust is "a UniVault issuer" (`acceptedIssuers: any` in every template); no trust lists, no X.509.
- The status is UniVault's own per-credential status (Decision 013); IETF Token Status List is future work.
- Results and sessions are not deleted; only the claims are.
