# Verification engine: test matrix

**Sprint:** S3 · **Task:** 10 (verification engine) · **Decisions:** 056–059 · **Engine:** [presentation-verification.md](presentation-verification.md)

What proves that `verifyPresentation()` refuses every attack and edge case it should, and accepts what RFC 9901 / SD-JWT VC allow. Every row below is a test that asserts **the check and sub-check that fail, the reason code, and the status of all five checks**.

## 1. Where the tests are

| File                                                                             | What                                                                                                                                                                                          | Count                                                                 |
| -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `backend/test/presentation-negative-matrix.test.ts`                              | §2 and §3: tokens built by hand with `node:crypto` (alg none / HS256 / ES256 / PS256, `crit`, short salts, nested and array disclosures, a bad `cnf.jwk`, KB-JWTs with another `typ` / `alg`) | 54 negative rows, 6 accepted edge cases, 27 boundary cases (88 tests) |
| `backend/test/presentation-verification.test.ts`                                 | Every check, sub-check and rule with crypto-core fixtures; `computeOutcome()` for all 3⁵ combinations; claim sets; fail closed                                                                | 78                                                                    |
| `backend/test/presentation-interop.test.ts`                                      | §4: against `@meeco/sd-jwt` 1.3.2                                                                                                                                                             | 17                                                                    |
| `backend/test/verification-issuer-keys.test.ts`, `issuer-key-compromise.test.ts` | Key rotation and compromise through the real backend, the CLI's service, the JWKS, migration 0022's rules                                                                                     | 2 + 11                                                                |
| `backend/test/verification-response-limits.test.ts`                              | Size, depth and time limits (Decision 053)                                                                                                                                                    | (unchanged)                                                           |
| `crypto-core/test/sd-jwt-claims.test.ts`                                         | `processDisclosures()`: every accepted form and every refusal code                                                                                                                            | 42                                                                    |

Run: `cd backend && npx vitest run test/presentation-negative-matrix.test.ts test/presentation-interop.test.ts test/presentation-verification.test.ts` (PowerShell).

## 2. Negative matrix

Statuses in check order: issuer_signature, credential_integrity, holder_binding, revocation_status, policy (P passed, F failed, N not checked). When signature or integrity fails, the policy is not checked (the claims are not trusted).

| #   | Case                                                              | Fails at (check / sub-check)               | Reason                          | Statuses  |
| --- | ----------------------------------------------------------------- | ------------------------------------------ | ------------------------------- | --------- |
| 1   | alg none                                                          | `issuer_signature` / `algorithm`           | `unsupported_algorithm`         | F P P P N |
| 2   | HS256 keyed with the issuer’s public key                          | `issuer_signature` / `algorithm`           | `unsupported_algorithm`         | F P P P N |
| 3   | ES256 issuer signature                                            | `issuer_signature` / `algorithm`           | `unsupported_algorithm`         | F P P P N |
| 4   | PS256 issuer signature                                            | `issuer_signature` / `algorithm`           | `unsupported_algorithm`         | F P P P N |
| 5   | RS256 header, an EC key under the kid (alg confusion)             | `issuer_signature` / `issuer_key`          | `unsupported_algorithm`         | F P P P N |
| 6   | RS256 header, a key that names PS256                              | `issuer_signature` / `issuer_key`          | `unsupported_algorithm`         | F P P P N |
| 7   | a crit header                                                     | `issuer_signature` / `algorithm`           | `unsupported_algorithm`         | F P P P N |
| 8   | no kid                                                            | `issuer_signature` / `issuer_key`          | `unknown_issuer_key`            | F P P P N |
| 9   | an empty kid                                                      | `issuer_signature` / `issuer_key`          | `unknown_issuer_key`            | F P P P N |
| 10  | a kid nobody published                                            | `issuer_signature` / `issuer_key`          | `unknown_issuer_key`            | F P P P N |
| 11  | a compromised key, iat inside its active period                   | `issuer_signature` / `issuer_key`          | `issuer_key_revoked`            | F P P P N |
| 12  | a retired key, iat after it was retired                           | `issuer_signature` / `issuer_key`          | `issuer_key_not_active`         | F P P P N |
| 13  | an issuer UniVault does not know                                  | `issuer_signature` / `issuer`              | `unknown_issuer`                | F P P N N |
| 14  | a payload changed after signing                                   | `issuer_signature` / `signature`           | `invalid_signature`             | F P P P N |
| 15  | typ JWT                                                           | `credential_integrity` / `type`            | `invalid_typ`                   | P F P P N |
| 16  | typ vc+sd-jwt (the old name)                                      | `credential_integrity` / `type`            | `invalid_typ`                   | P F P P N |
| 17  | _sd_alg sha-512                                                   | `credential_integrity` / `disclosures`     | `invalid_disclosure`            | P F F P N |
| 18  | a disclosure that is not base64url                                | `credential_integrity` / `disclosures`     | `invalid_disclosure`            | P F F P N |
| 19  | a disclosure of 4 elements                                        | `credential_integrity` / `disclosures`     | `invalid_disclosure`            | P F P P N |
| 20  | a salt of 8 characters                                            | `credential_integrity` / `disclosures`     | `invalid_disclosure`            | P F P P N |
| 21  | a disclosure named _sd                                            | `credential_integrity` / `disclosures`     | `invalid_disclosure`            | P F P P N |
| 22  | a disclosure named ...                                            | `credential_integrity` / `disclosures`     | `invalid_disclosure`            | P F P P N |
| 23  | a claim both plain and disclosed                                  | `credential_integrity` / `disclosures`     | `duplicate_disclosure`          | P F P P N |
| 24  | the same disclosure twice                                         | `credential_integrity` / `disclosures`     | `duplicate_disclosure`          | P F P P N |
| 25  | a digest twice in _sd                                             | `credential_integrity` / `disclosures`     | `duplicate_disclosure`          | P F P P N |
| 26  | a disclosure no digest references (a changed value)               | `credential_integrity` / `disclosures`     | `invalid_disclosure`            | P F P P N |
| 27  | an array-element disclosure referenced from _sd                   | `credential_integrity` / `disclosures`     | `invalid_disclosure`            | P F P P N |
| 28  | a tampered array element                                          | `credential_integrity` / `disclosures`     | `invalid_disclosure`            | P F P P N |
| 29  | vct disclosed selectively (SD-JWT VC forbids it)                  | `credential_integrity` / `disclosures`     | `invalid_disclosure`            | P F P P N |
| 30  | cnf disclosed selectively                                         | `credential_integrity` / `disclosures`     | `invalid_disclosure`            | P F F P N |
| 31  | no vct                                                            | `credential_integrity` / `vct`             | `missing_vct`                   | P F P P N |
| 32  | expired more than 60 s ago                                        | `credential_integrity` / `validity_period` | `credential_expired`            | P F P P N |
| 33  | iat more than 60 s in the future                                  | `credential_integrity` / `validity_period` | `invalid_issued_at`             | P F P P N |
| 34  | nbf more than 60 s in the future                                  | `credential_integrity` / `validity_period` | `credential_not_yet_valid`      | P F P P N |
| 35  | cnf.jwk with a private member d                                   | `holder_binding` / `holder_key`            | `holder_key_missing`            | P P F P P |
| 36  | cnf.jwk of kty RSA                                                | `holder_binding` / `holder_key`            | `holder_key_missing`            | P P F P P |
| 37  | cnf.jwk on P-384                                                  | `holder_binding` / `holder_key`            | `holder_key_missing`            | P P F P P |
| 38  | no KB-JWT                                                         | `holder_binding` / `key_binding`           | `key_binding_missing`           | P P F P P |
| 39  | the KB-JWT not last (something after it)                          | `credential_integrity` / `disclosures`     | `invalid_disclosure`            | P F F P N |
| 40  | KB-JWT typ JWT                                                    | `holder_binding` / `key_binding_header`    | `wrong_key_binding_type`        | P P F P P |
| 41  | KB-JWT alg HS256                                                  | `holder_binding` / `key_binding_header`    | `unsupported_algorithm`         | P P F P P |
| 42  | KB-JWT alg none                                                   | `holder_binding` / `key_binding_header`    | `unsupported_algorithm`         | P P F P P |
| 43  | KB-JWT signed by another key                                      | `holder_binding` / `key_binding_signature` | `invalid_key_binding_signature` | P P F P P |
| 44  | KB-JWT for another audience                                       | `holder_binding` / `audience`              | `wrong_audience`                | P P F P P |
| 45  | KB-JWT with an older nonce (replay)                               | `holder_binding` / `nonce`                 | `wrong_nonce`                   | P P F P P |
| 46  | KB-JWT 301 s old (+60 s skew)                                     | `holder_binding` / `freshness`             | `key_binding_stale`             | P P F P P |
| 47  | KB-JWT 61 s in the future                                         | `holder_binding` / `freshness`             | `key_binding_from_future`       | P P F P P |
| 48  | KB-JWT sd_hash over other disclosures                             | `holder_binding` / `sd_hash`               | `sd_hash_mismatch`              | P P F P P |
| 49  | a cached status 301 s old                                         | `revocation_status` / `status_fresh`       | `status_stale`                  | P P P F P |
| 50  | a signed-list status dated 2 min in the future                    | `revocation_status` / `status_fresh`       | `status_stale`                  | P P P F P |
| 51  | a revoked credential (even with a stale status: revoked is final) | `revocation_status` / `status`             | `credential_revoked`            | P P P F P |
| 52  | a disclosure nested under a claim not asked for                   | `policy` / `no_extra_claims`               | `extra_claim`                   | P P P P F |
| 53  | an array element disclosed under a claim not asked for            | `policy` / `no_extra_claims`               | `extra_claim`                   | P P P P F |
| 54  | a required claim not disclosed                                    | `policy` / `required_claims`               | `missing_claim`                 | P P P P F |

Notes:

- **Unreadable disclosures** (`_sd_alg` other than sha-256, a disclosure that is not base64url, anything after the KB-JWT) also fail `holder_binding` (`invalid_key_binding`): crypto-core's `verifyKeyBinding()` refuses a presentation whose disclosures it cannot read. The first failure is still `credential_integrity`.
- **A disclosed `cnf`** also fails `holder_binding`: there is then no holder key in the signed payload.
- **An unknown issuer** leaves the status `not_checked`: there is nobody to ask.
- The KB-JWT "exactly one, last" rule: a second KB-JWT (or anything after it) is read as a disclosure and fails `credential_integrity`; the empty last part is no KB-JWT.

## 3. Accepted edge cases (must NOT fail)

| Case                                      | Why accepted                                                       |
| ----------------------------------------- | ------------------------------------------------------------------ |
| Decoy digests in `_sd`                    | RFC 9901 §4.2.5                                                    |
| `_sd_alg` absent                          | Means sha-256 (§4.1.1)                                             |
| A retired key, `iat` while it was active  | Decision 058: older credentials survive a rotation                 |
| A cached status 299 s old                 | Within `STATUS_MAX_AGE_SECONDS` (Decision 057)                     |
| A nested disclosure inside an asked claim | Part of that claim (§4.2.6); the policy counts its top-level claim |
| UniVault's own flat credentials           | Unchanged (every existing test)                                    |

### 3.1 Boundaries (added after the first mutation run)

Exactly at each limit (accepted) and one step beyond (refused, with check, sub-check and the five statuses asserted), in the same file:

| Accepted at the limit                                                     | Refused one step beyond                                                                                                                                                                                                                    |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| cached status exactly 300 s old                                           | — (301 s is in §2)                                                                                                                                                                                                                         |
| signed-list status exactly 60 s ahead                                     | 61 s ahead → `status_stale`; a `checkedAt` that is no time → `status_stale`                                                                                                                                                                |
| a live status, whatever its `checkedAt`                                   | —                                                                                                                                                                                                                                          |
| `iat` exactly 60 s ahead; `nbf` exactly 60 s ahead                        | `iat` a string → `invalid_issued_at`                                                                                                                                                                                                       |
| `exp` 59 s past                                                           | `exp` exactly 60 s past → `credential_expired`; `exp` a string → `credential_expired`                                                                                                                                                      |
| a retired key, `iat` = `retired_at` + 60 s                                | + 61 s → `issuer_key_not_active`; `iat` missing → `issuer_key_not_active` (integrity fails too)                                                                                                                                            |
| a NESTED claim named `exp` (only top-level envelope claims are protected) | `iss`, `exp`, `nbf`, `status`, `vct#integrity` disclosed selectively → `invalid_disclosure` (`iss`: `unknown_issuer` first, the signed payload has none)                                                                                   |
| —                                                                         | `vct` empty or a number → `missing_vct`; `iss` a number, with a path after the id, or of another host → `unknown_issuer`; `alg` a number → `unsupported_algorithm`; KB-JWT `nonce` a number → `invalid_key_binding` (`key_binding_claims`) |

## 4. Cross-implementation (`@meeco/sd-jwt` 1.3.2)

| Direction                       | Vectors                                                                                                                                                                                                            | Result                                                    |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------- |
| Meeco issues, UniVault verifies | flat + 3 decoys; nested inside an asked claim; array elements under a claim not asked for (→ `extra_claim`, after the four other checks passed); undisclosed array elements; Meeco's default salts                 | Same claims on both sides; all as expected                |
| UniVault issues, Meeco verifies | an Employment credential, 3 of 4 claims shown                                                                                                                                                                      | Both accept, same claims, the hidden claim absent in both |
| Tampered, both verify           | control, changed disclosure, same disclosure twice, payload changed, alg none, KB-JWT by another key, `sd_hash` over other disclosures, another `aud`, another nonce, no KB-JWT, a disclosure no digest references | Both refuse all 10, both accept the control               |

**Disagreements: none.** Observations (no change made):

- Meeco leaves **`aud` and `nonce`** to its caller (its options have no such fields) and calls the caller's issuer-signature callback **whatever `alg` the header says**: a verifier built on Meeco must check the algorithm itself (the test's callback accepts RS256 only). UniVault does both inside the engine.
- Meeco's **default salts are 16 characters** from a 62-letter alphabet drawn with `Math.random()` (about 95 bits, not a CSPRNG); they pass UniVault's `MIN_SALT_LENGTH` = 16 exactly. Length is no measure of entropy.
- Meeco checks the KB-JWT `iat` against the real clock (±600 s by default); the test fixes the clock (`vi.setSystemTime`).

## 5. Mutation testing (Stryker, optional)

Stryker 10.1.1 (`@stryker-mutator/vitest-runner`), installed with `--no-save` for the run only and **not in any test script**. Mutated: `backend/src/services/presentation-verification.ts`; tests: the three in-process files (`presentation-verification`, `presentation-negative-matrix`,
`presentation-interop`); `coverageAnalysis: perTest`, 4 workers, on the development laptop (3 Dec 2026).

| Run                                | Mutants | Killed | Timeout | Survived | No coverage | Score (all) | Score (covered) | Time    |
| ---------------------------------- | ------- | ------ | ------- | -------- | ----------- | ----------- | --------------- | ------- |
| 1                                  | 828     | 644    | 1       | 159      | 24          | 77.90 %     | 80.22 %         | 6.7 min |
| 2 (after the boundary tests, §3.1) | 828     | 669    | 1       | 134      | 24          | **80.92 %** | **83.33 %**     | 7.0 min |

What survives, and why it is left:

- **About 80 mutants in the size and time limits** (`jsonDepthWithin()`, `presentationWithinLimits()`, `parseVpToken()`, `verifyPresentationWithin()`). Their tests are `verification-response-limits.test.ts`, which needs a database and was not in the run; they are covered there (each limit at and over its value).
- **Equivalent or defensive mutants:** the `v8 ignore` catch of `credentialIntegrity()` (no coverage by design: crypto-core does not throw), the `failed`-without-reason branch of `check()`, and conditions that a later sub-check also refuses (for example the issuer `alg` test, when crypto-core's `verifySdJwt()` refuses a non-RS256 signature anyway).
- Run 1 found **real gaps** that run 2 closed: exact limits of status age and skew, the envelope claims other than `vct` / `cnf`, `iss` parsing, an empty `vct`, KB-JWT claim types.

Run 1 also showed a hazard of Stryker's `inPlace` mode: with its temp folder on another drive (C: vs D:) the final restore failed (`EXDEV`) and every source and test file was left with a `// @ts-nocheck` header (`disableTypeChecks`). Everything was restored from Stryker's own backup and checked byte for byte; run 2 used `disableTypeChecks: false` and a temp folder on the same drive.

## 6. Coverage

`npm run test:coverage` on 3 Dec 2026 (v8; statements / branches / functions / lines).

| Package         | Tests           | Statements | Branches | Functions | Lines   |
| --------------- | --------------- | ---------- | -------- | --------- | ------- |
| backend         | 1742 (49 files) | 94.51 %    | 92.27 %  | 97.13 %   | 94.61 % |
| crypto-core     | 867 (16 files)  | 99.6 %     | 98.44 %  | 100 %     | 99.77 % |
| verifier-portal | 246 (10 files)  | 99.73 %    | 99.53 %  | 99.2 %    | 99.85 % |

Files changed by this task (branches; target ≥ 90 %):

| File                                                    | Statements | Branches          | Not covered, and why                                                                                                                                                        |
| ------------------------------------------------------- | ---------- | ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `backend/src/services/presentation-verification.ts`     | 99.65 %    | 98.03 % (249/254) | defensive `v8 ignore` paths (crypto-core does not throw)                                                                                                                    |
| `backend/src/services/disclosure-purge.ts`              | 100 %      | 100 %             | –                                                                                                                                                                           |
| `backend/src/services/data-key-rotation.ts`             | 97.36 %    | 91.66 %           | a stored value without a kid (migration 0021 refuses one)                                                                                                                   |
| `backend/src/services/disclosure-cipher.ts`             | 100 %      | 100 %             | –                                                                                                                                                                           |
| `backend/src/services/issuer-keys.service.ts`           | 100 %      | 100 %             | –                                                                                                                                                                           |
| `backend/src/services/verification-sessions.service.ts` | 98.5 %     | 92.1 %            | race paths of the request-object hand-out                                                                                                                                   |
| `backend/src/services/verification-results.service.ts`  | 100 %      | 100 %             | –                                                                                                                                                                           |
| `backend/src/keys/key-store.ts`                         | 97.46 %    | 91.3 %            | file-system errors other than "missing" or "exists"                                                                                                                         |
| `backend/src/config/env.ts`                             | 100 %      | 97.14 %           | –                                                                                                                                                                           |
| `backend/src/app.ts`                                    | 100 %      | 98.05 %           | –                                                                                                                                                                           |
| `crypto-core/src/common/sd-jwt-claims.ts`               | 100 %      | 100 %             | –                                                                                                                                                                           |
| `crypto-core/src/common/disclosures.ts`                 | 100 %      | 98 %              | –                                                                                                                                                                           |
| `crypto-core/src/common/sd-jwt-verifier.ts`             | 99 %       | 95.83 %           | the `v8 ignore` catch around `getClaims()` (crypto-core's own claims never throw)                                                                                           |
| `backend/src/db/cli.ts`                                 | 0 %        | 0 %               | the CLI entry point: its commands are tested through the services they call (`data-key-rotation.test.ts`, `issuer-key-compromise.test.ts`); v8 does not see the CLI process |

Closing the last gaps found two unreachable branches, which were removed rather than tested: the short-ciphertext check in `openClaims()` (the stored-value pattern already asks for more than the tag), and the `stopped` flag of the purge timer (a cleared interval never fires).

## 7. Evidence scripts

- `scripts/evidence/s3-attack-demo.mjs`: a valid presentation and 8 attacks (changed value, forged signature, alg none, replay, another audience, stolen credential, over-disclosure, revoked), as a table. Control accepted, 8/8 rejected.
- `scripts/evidence/s3-verify-benchmark.mjs`: N = 200 after 20 warm-up runs, lookups injected (no database). On the development laptop (i7-13620H, Windows 11, Node.js 26.13.1): min 2.45 ms, median 2.82 ms, p95 3.96 ms, max 6.73 ms.

Screenshots: [s3-verification-engine-guide.md](../dev-log/evidence/s3-verification-engine-guide.md).
