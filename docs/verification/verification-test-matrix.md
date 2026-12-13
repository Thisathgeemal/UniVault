# Verification engine: test matrix

**Sprint:** S3 · **Task:** 10 (verification engine), status freshness and evidence (4 Dec) · **Decisions:** 056–061 · **Engine:** [presentation-verification.md](presentation-verification.md)

What proves that `verifyPresentationForSession()` refuses every attack and edge case it should, and accepts what RFC 9901 / SD-JWT VC allow. Every row below is a test that asserts **the check and sub-check that fail, the reason code, and the status of all five checks**.

## 1. Where the tests are

| File                                                                                                                                                     | What                                                                                                                                                                                          | Count                                                                 |
| -------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `backend/test/presentation-negative-matrix.test.ts`                                                                                                      | §2 and §3: tokens built by hand with `node:crypto` (alg none / HS256 / ES256 / PS256, `crit`, short salts, nested and array disclosures, a bad `cnf.jwk`, KB-JWTs with another `typ` / `alg`) | 54 negative rows, 6 accepted edge cases, 27 boundary cases (88 tests) |
| `backend/test/presentation-verification.test.ts`                                                                                                         | Every check, sub-check and rule with crypto-core fixtures; `computeOutcome()` for all 3⁵ combinations; claim sets; fail closed                                                                | 78                                                                    |
| `backend/test/presentation-interop.test.ts`                                                                                                              | §4: against `@meeco/sd-jwt` 1.3.2                                                                                                                                                             | 17                                                                    |
| `backend/test/verification-issuer-keys.test.ts`, `issuer-key-compromise.test.ts`                                                                         | Key rotation and compromise through the real backend, the CLI's service, the JWKS, migration 0022's rules                                                                                     | 2 + 11                                                                |
| `backend/test/verification-response-limits.test.ts`                                                                                                      | Size, depth and time limits (Decision 053)                                                                                                                                                    | (unchanged)                                                           |
| `crypto-core/test/sd-jwt-claims.test.ts`                                                                                                                 | `processDisclosures()`: every accepted form and every refusal code                                                                                                                            | 42                                                                    |
| `crypto-core/test/presentation.test.ts`                                                                                                                  | §9: `createPresentation()` (Decision 065), every rule and error code, the KB-JWT exactly, two property tests (200 runs each, seed 20261206)                                                   | see §9                                                                |
| `backend/test/create-presentation-property.test.ts`                                                                                                      | §9: `createPresentation()` → `verifyPresentationForSession()` for random credentials and subsets (2 templates × 200 runs, seed 20261206)                                                      | 2                                                                     |
| `crypto-core/test/security-presentation.test.ts`, `backend/test/security-presentation-engine.test.ts`, `backend/test/security-presentation-http.test.ts` | §11: the named security scenarios (`SEC-…`) on three layers: crypto-core, the engine and lifecycle, HTTP end to end (`npm run test:security`)                                                 |
| `verifier-portal/e2e/employment-verification.spec.ts`                                                                                                    | §12: the whole Employment flow through the portal with a programmatic wallet (E2E-EMP-01, -03, -06)                                                                                           | 3                                                                     |

Run: `cd backend && npx vitest run test/presentation-negative-matrix.test.ts test/presentation-interop.test.ts test/presentation-verification.test.ts` (PowerShell).

## 2. Negative matrix

Statuses in check order: issuer_signature, credential_integrity, holder_binding, revocation_status, policy (P passed, F failed, N not checked). When signature or integrity fails, the policy is not checked (the claims are not trusted).

| #   | Case                                                              | Fails at (check / sub-check)               | Reason                                                              | Statuses  |
| --- | ----------------------------------------------------------------- | ------------------------------------------ | ------------------------------------------------------------------- | --------- |
| 1   | alg none                                                          | `issuer_signature` / `algorithm`           | `unsupported_algorithm`                                             | F P P P N |
| 2   | HS256 keyed with the issuer’s public key                          | `issuer_signature` / `algorithm`           | `unsupported_algorithm`                                             | F P P P N |
| 3   | ES256 issuer signature                                            | `issuer_signature` / `algorithm`           | `unsupported_algorithm`                                             | F P P P N |
| 4   | PS256 issuer signature                                            | `issuer_signature` / `algorithm`           | `unsupported_algorithm`                                             | F P P P N |
| 5   | RS256 header, an EC key under the kid (alg confusion)             | `issuer_signature` / `issuer_key`          | `unsupported_algorithm`                                             | F P P P N |
| 6   | RS256 header, a key that names PS256                              | `issuer_signature` / `issuer_key`          | `unsupported_algorithm`                                             | F P P P N |
| 7   | a crit header                                                     | `issuer_signature` / `algorithm`           | `unsupported_algorithm`                                             | F P P P N |
| 8   | no kid                                                            | `issuer_signature` / `issuer_key`          | `unknown_issuer_key`                                                | F P P P N |
| 9   | an empty kid                                                      | `issuer_signature` / `issuer_key`          | `unknown_issuer_key`                                                | F P P P N |
| 10  | a kid nobody published                                            | `issuer_signature` / `issuer_key`          | `unknown_issuer_key`                                                | F P P P N |
| 11  | a compromised key, iat inside its active period                   | `issuer_signature` / `issuer_key`          | `issuer_key_revoked`                                                | F P P P N |
| 12  | a retired key, iat after it was retired                           | `issuer_signature` / `issuer_key`          | `issuer_key_not_active`                                             | F P P P N |
| 13  | an issuer UniVault does not know                                  | `issuer_signature` / `issuer`              | `unknown_issuer`                                                    | F P P N N |
| 14  | a payload changed after signing                                   | `issuer_signature` / `signature`           | `invalid_signature`                                                 | F P P P N |
| 15  | typ JWT                                                           | `credential_integrity` / `type`            | `invalid_typ`                                                       | P F P P N |
| 16  | typ vc+sd-jwt (the old name)                                      | `credential_integrity` / `type`            | `invalid_typ`                                                       | P F P P N |
| 17  | _sd_alg sha-512                                                   | `credential_integrity` / `disclosures`     | `invalid_disclosure`                                                | P F F P N |
| 18  | a disclosure that is not base64url                                | `credential_integrity` / `disclosures`     | `invalid_disclosure`                                                | P F F P N |
| 19  | a disclosure of 4 elements                                        | `credential_integrity` / `disclosures`     | `invalid_disclosure`                                                | P F P P N |
| 20  | a salt of 8 characters                                            | `credential_integrity` / `disclosures`     | `invalid_disclosure`                                                | P F P P N |
| 21  | a disclosure named _sd                                            | `credential_integrity` / `disclosures`     | `invalid_disclosure`                                                | P F P P N |
| 22  | a disclosure named ...                                            | `credential_integrity` / `disclosures`     | `invalid_disclosure`                                                | P F P P N |
| 23  | a claim both plain and disclosed                                  | `credential_integrity` / `disclosures`     | `duplicate_disclosure`                                              | P F P P N |
| 24  | the same disclosure twice                                         | `credential_integrity` / `disclosures`     | `duplicate_disclosure`                                              | P F P P N |
| 25  | a digest twice in _sd                                             | `credential_integrity` / `disclosures`     | `duplicate_disclosure`                                              | P F P P N |
| 26  | a disclosure no digest references (a changed value)               | `credential_integrity` / `disclosures`     | `invalid_disclosure`                                                | P F P P N |
| 27  | an array-element disclosure referenced from _sd                   | `credential_integrity` / `disclosures`     | `invalid_disclosure`                                                | P F P P N |
| 28  | a tampered array element                                          | `credential_integrity` / `disclosures`     | `invalid_disclosure`                                                | P F P P N |
| 29  | vct disclosed selectively (SD-JWT VC forbids it)                  | `credential_integrity` / `disclosures`     | `invalid_disclosure`                                                | P F P P N |
| 30  | cnf disclosed selectively                                         | `credential_integrity` / `disclosures`     | `invalid_disclosure`                                                | P F F P N |
| 31  | no vct                                                            | `credential_integrity` / `vct`             | `missing_vct`                                                       | P F P P N |
| 32  | expired more than 60 s ago                                        | `credential_integrity` / `validity_period` | `credential_expired`                                                | P F P P N |
| 33  | iat more than 60 s in the future                                  | `credential_integrity` / `validity_period` | `invalid_issued_at`                                                 | P F P P N |
| 34  | nbf more than 60 s in the future                                  | `credential_integrity` / `validity_period` | `credential_not_yet_valid`                                          | P F P P N |
| 35  | cnf.jwk with a private member d                                   | `holder_binding` / `holder_key`            | `holder_key_missing`                                                | P P F P P |
| 36  | cnf.jwk of kty RSA                                                | `holder_binding` / `holder_key`            | `holder_key_missing`                                                | P P F P P |
| 37  | cnf.jwk on P-384                                                  | `holder_binding` / `holder_key`            | `holder_key_missing`                                                | P P F P P |
| 38  | no KB-JWT                                                         | `holder_binding` / `key_binding`           | `key_binding_missing`                                               | P P F P P |
| 39  | the KB-JWT not last (something after it)                          | `credential_integrity` / `disclosures`     | `invalid_disclosure`                                                | P F F P N |
| 40  | KB-JWT typ JWT                                                    | `holder_binding` / `key_binding_header`    | `wrong_key_binding_type`                                            | P P F P P |
| 41  | KB-JWT alg HS256                                                  | `holder_binding` / `key_binding_header`    | `unsupported_algorithm`                                             | P P F P P |
| 42  | KB-JWT alg none                                                   | `holder_binding` / `key_binding_header`    | `unsupported_algorithm`                                             | P P F P P |
| 43  | KB-JWT signed by another key                                      | `holder_binding` / `key_binding_signature` | `invalid_key_binding_signature`                                     | P P F P P |
| 44  | KB-JWT for another audience                                       | `holder_binding` / `audience`              | `wrong_audience`                                                    | P P F P P |
| 45  | KB-JWT with an older nonce (replay)                               | `holder_binding` / `nonce`                 | `wrong_nonce`                                                       | P P F P P |
| 46  | KB-JWT 301 s old (+60 s skew)                                     | `holder_binding` / `freshness`             | `key_binding_stale`                                                 | P P F P P |
| 47  | KB-JWT 61 s in the future                                         | `holder_binding` / `freshness`             | `key_binding_from_future`                                           | P P F P P |
| 48  | KB-JWT sd_hash over other disclosures                             | `holder_binding` / `sd_hash`               | `sd_hash_mismatch`                                                  | P P F P P |
| 49  | a cached status 301 s old                                         | `revocation_status` / `status_fresh`       | `status_stale`                                                      | P P P F P |
| 50  | a signed-list status dated 2 min in the future (clock problem)    | `revocation_status` / `status`             | `status_unavailable` (was `status_stale` until 4 Dec, Decision 061) | P P P F P |
| 51  | a revoked credential (even with a stale status: revoked is final) | `revocation_status` / `status`             | `credential_revoked`                                                | P P P F P |
| 52  | a disclosure nested under a claim not asked for                   | `policy` / `no_extra_claims`               | `extra_claim`                                                       | P P P P F |
| 53  | an array element disclosed under a claim not asked for            | `policy` / `no_extra_claims`               | `extra_claim`                                                       | P P P P F |
| 54  | a required claim not disclosed                                    | `policy` / `required_claims`               | `missing_claim`                                                     | P P P P F |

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
| signed-list status exactly 60 s ahead                                     | 61 s ahead → `status_unavailable`; a `checkedAt` that is no time → `status_unavailable` (both `status_stale` until 4 Dec 2026, Decision 061)                                                                                               |
| a live status exactly 300 s old (live is no longer exempt, Decision 061)  | a live status 301 s old → `status_stale`                                                                                                                                                                                                   |
| `iat` exactly 60 s ahead; `nbf` exactly 60 s ahead                        | `iat` a string → `invalid_issued_at`                                                                                                                                                                                                       |
| `exp` 59 s past                                                           | `exp` exactly 60 s past → `credential_expired`; `exp` a string → `credential_expired`                                                                                                                                                      |
| a retired key, `iat` = `retired_at` + 60 s                                | + 61 s → `issuer_key_not_active`; `iat` missing → `issuer_key_not_active` (integrity fails too)                                                                                                                                            |
| a NESTED claim named `exp` (only top-level envelope claims are protected) | `iss`, `exp`, `nbf`, `status`, `vct#integrity` disclosed selectively → `invalid_disclosure` (`iss`: `unknown_issuer` first, the signed payload has none)                                                                                   |
| —                                                                         | `vct` empty or a number → `missing_vct`; `iss` a number, with a path after the id, or of another host → `unknown_issuer`; `alg` a number → `unsupported_algorithm`; KB-JWT `nonce` a number → `invalid_key_binding` (`key_binding_claims`) |

## 4. Cross-implementation (`@meeco/sd-jwt` 1.3.2)

| Direction                       | Vectors                                                                                                                                                                                                                                                                  | Result                                                                                                                                |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| Meeco issues, UniVault verifies | flat + 3 decoys; nested inside an asked claim; array elements under a claim not asked for (→ `extra_claim`, after the four other checks passed); undisclosed array elements; Meeco's default salts                                                                       | Same claims on both sides; all as expected                                                                                            |
| UniVault issues, Meeco verifies | an Employment credential, 3 of 4 claims shown                                                                                                                                                                                                                            | Both accept, same claims, the hidden claim absent in both                                                                             |
| Tampered, both verify           | control, changed disclosure, same disclosure twice, payload changed, alg none, KB-JWT by another key, `sd_hash` over other disclosures, another `aud`, another nonce, no KB-JWT, a disclosure no digest references                                                       | Both refuse all 10, both accept the control                                                                                           |
| `createPresentation()` ↔ Meeco  | Meeco verifies `createPresentation()` output (template claims, one fewer, one more, none); `createPresentation()` presents Meeco-issued SD-JWTs: flat + decoys, a nested member (`designation.grade`, parent added), the parent alone, an array element (`languages[2]`) | Both accept every well-formed presentation and read the same claims; UniVault's policy decides as expected (6 Dec 2026, Decision 065) |

| crypto-core `verifyPresentation()` ↔ Meeco (section E, 6 Dec 2026, Decision 066) | Meeco-issued flat + decoys, a nested member, an array element, presented with `createPresentation()`; 14 valid and tampered samples (a disclosure changed / removed / doubled, issuer signature or payload changed, KB-JWT signature changed or by another key, `sd_hash` over other disclosures, another `aud` / nonce, a KB-JWT 10 and 11 min old, no KB-JWT) | Valid, the same claims; the same verdict on 13 of 14 samples: **one disagreement** (below) |

**Disagreements: one (6 Dec 2026), recorded as it is, no test bent:**

- **A KB-JWT 10 minutes old** (`iat` = now − 600 s): crypto-core refuses it (`holder_binding` / `freshness` / `key_binding_stale`: UniVault's `maxKeyBindingAgeSeconds` 300), Meeco 1.3.2 accepts it (its default KB-JWT `iat` window is ±600 s,
  `DEFAULT_KB_IAT_SKEW_SECONDS`, configurable with `kb.iat.skewSeconds`; the sample sits on its boundary). At 11 minutes both refuse. A policy difference (RFC 9901 leaves the acceptable age to the verifier), not a cryptographic one: UniVault's
  stricter window stays (`backend/test/presentation-interop.test.ts` E, "they agree on every sample but one").

Observations (no change made):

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

Run 1 also showed a hazard of Stryker's `inPlace` mode: with its temp folder on another drive (C: vs D:) the final restore failed (`EXDEV`) and every source and test file was left with a TypeScript "no check" comment header (the one `disableTypeChecks` adds). Everything was restored from Stryker's own backup and checked byte for byte; run 2 used `disableTypeChecks: false` and a temp folder on the same drive. Checked again on 4 Dec 2026: `git grep` finds no such header anywhere in the repository, and Stryker's sandbox (`.stryker-tmp/`), reports (`reports/mutation/`) and log are git-ignored (`git check-ignore -v`).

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

**4 Dec 2026 (status evidence and freshness, Decisions 060 and 061):**

| Package           | Tests           | Statements | Branches | Functions | Lines   |
| ----------------- | --------------- | ---------- | -------- | --------- | ------- |
| backend           | 1879 (50 files) | 94.51 %    | 92.21 %  | 97.15 %   | 94.6 %  |
| claims-validation | 115 (3 files)   | 99.41 %    | 94.91 %  | 100 %     | 99.31 % |
| verifier-portal   | 268 (10 files)  | 99.73 %    | 99.7 %   | 99.2 %    | 99.85 % |

| File (changed on 4 Dec)                                 | Statements | Branches | Not covered, and why                                     |
| ------------------------------------------------------- | ---------- | -------- | -------------------------------------------------------- |
| `backend/src/services/presentation-verification.ts`     | 99.36 %    | 97.04 %  | defensive `v8 ignore` paths (crypto-core does not throw) |
| `backend/src/services/credential-status.ts`             | 97.36 %    | 93.93 %  | older public-lookup branches (unchanged)                 |
| `backend/src/services/verification-results.service.ts`  | 100 %      | 100 %    | –                                                        |
| `backend/src/services/verification-sessions.service.ts` | 98.5 %     | 92.1 %   | race paths of the request-object hand-out (unchanged)    |
| `backend/src/db/seed-verification-history.ts`           | 98.5 %     | 96.73 %  | the seed's guard for a template id that does not exist   |
| `verifier-portal/src/pages/ResultPage.tsx`              | 100 %      | 100 %    | –                                                        |
| `verifier-portal/src/pages/HistoryDetailPage.tsx`       | 100 %      | 97.82 %  | –                                                        |
| `verifier-portal/src/verify/result-checks.ts`           | 100 %      | 100 %    | –                                                        |
| `verifier-portal/src/api/results.ts`, `templates.ts`    | 100 %      | 100 %    | –                                                        |
| `verifier-portal/src/templates/TemplateCard.tsx`        | 100 %      | 100 %    | –                                                        |

## 8. Status freshness and evidence (4 Dec 2026, Decisions 060 and 061)

Each acceptance criterion of the task and the tests that prove it. Files: `backend/test/presentation-verification.test.ts` (P, "status rules and evidence"), `backend/test/presentation-negative-matrix.test.ts` (M),
`backend/test/verification-results.test.ts` (R, "status evidence stored with the result" and "the database rules"), `claims-validation/test/templates.test.ts` (T, "maxStatusAgeSeconds"), `verifier-portal/test/result.test.tsx` (PR),
`verifier-portal/test/history.test.tsx` (PH), `verifier-portal/test/templates.test.tsx` (PT).

| Criterion                                                                        | Tests                                                                                                                                                                                        |
| -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| active + fresh → pass                                                            | P "active and fresh"; P boundaries at 300 s (live, cached, signed list) and 60 s (KYC); M §3.1                                                                                               |
| revoked → `credential_revoked` (also when old)                                   | P "revoked", "revoked and old: revoked is final"; M #51; R "rejected (revoked)"                                                                                                              |
| superseded → `credential_superseded`                                             | P "superseded"; R (0019 suite) "a replaced (superseded) credential"                                                                                                                          |
| no record → `credential_status_unknown` (with and without a lookup)              | P "no status record", "a jti that is no id"                                                                                                                                                  |
| lookup error / timeout → `status_unavailable`                                    | P "a lookup error", "a lookup that does not answer in time", "the lookup time limit is 2 s"                                                                                                  |
| age > limit → `status_stale`; exactly the limit passes, limit + 1 s fails        | P "boundaries (injected clock)" (300 / 301 s per source, 60 / 61 s KYC, 300.001 s stored as 301); M #49, §3.1                                                                                |
| checkedAt > 60 s ahead → `status_unavailable` (clock), before the status         | P "checkedAt 60 s ahead / 61 s ahead", "a revoked status dated in the future"; M #50, §3.1                                                                                                   |
| per-template limit stricter than platform; the smaller one applies               | P "a template limit stricter than the platform wins", "a platform limit lower than the template wins too", "a template cannot loosen"; T `effectiveStatusMaxAge`                             |
| template limit above platform rejected by validation                             | T "refuses 301 / 3600 / 0 / −5 / 59.5 / NaN"; T "kyc-verification has 60 s"; T "is policy only: the DCQL query does not change"                                                              |
| a status error never yields pass (property-style)                                | P "a status error never yields a pass": 15 failure kinds × 3 sources × 2 limits = 90 cases                                                                                                   |
| stored fields present and correct (accepted and rejected)                        | R "accepted (employment)", "accepted (KYC): 60 s stored", "rejected (revoked)", "not checked (malformed answer)"                                                                             |
| a later revocation does not change a past result                                 | R "a valid credential revoked AFTER its verification"                                                                                                                                        |
| never a credential id or the issuer's status time stored                         | P "statusUpdatedAt is read but never part of the evidence"; R "never a credential id or an issuer time"                                                                                      |
| result endpoint returns them; list / history / status / events / session do not  | R "accepted (employment) … the result endpoint returns it", "list, history, status, events and the session itself carry none of it"                                                          |
| the lookup creates no issuer-visible record                                      | R "the lookup creates no record an issuer can see" (8 issuer tables byte-identical, the issuer's credential view, logs); 0019 suite's lookup test                                            |
| database rules (migration 0023)                                                  | R "migration 0023: an accepted result needs active, fresh status evidence", "the evidence is complete and consistent, or absent"                                                             |
| portal: status line live / stale / revoked / unknown / unavailable, label, limit | PR "status at the time of verification": live active, stale (age), revoked (signed list), unknown and unavailable (no answer), superseded, expired, not recorded, older backend, not checked |
| portal: Sinhala                                                                  | PR "in Sinhala: the label, the line, the source and the limit"; PH "the status line in Sinhala"                                                                                              |
| portal: history outcome step                                                     | PH "… the outcome step shows the status at the time of verification" (9 cases: verified, 5 status failures, 2 other failures, a decline)                                                     |
| portal: the template's own limit on its card                                     | PT "shows a template’s own status age limit"                                                                                                                                                 |
| evidence                                                                         | `npm run evidence:status-demo` (`scripts/evidence/s3-status-demo.mjs`): 10 cases                                                                                                             |

## 7. Evidence scripts

- `scripts/evidence/s3-attack-demo.mjs`: a valid presentation and 8 attacks (changed value, forged signature, alg none, replay, another audience, stolen credential, over-disclosure, revoked), as a table. Control accepted, 8/8 rejected.
- `scripts/evidence/s3-status-demo.mjs` (`npm run evidence:status-demo`): one valid presentation against active, revoked, superseded, unknown, unavailable (error and timeout), at the limit, stale and future-dated statuses and a 60 s template limit: case → outcome →
  reason → status, source, checkedAt, age, limit. 10/10 as expected.
- `scripts/evidence/s3-create-presentation-demo.mjs` (`npm run evidence:create-presentation`, Decision 065): four presentations of a synthetic KYC credential (required only, required + optional, nested/array skipped with a note: the schemas are flat, an
  unknown claim refused with `PRESENTATION_UNKNOWN_CLAIM`), each with the disclosed names, KB-JWT header and payload, `sd_hash` recomputed, the backend's and Meeco's verdict. `scripts/evidence/s3-create-presentation-benchmark.mjs`
  (`npm run evidence:benchmark-create`): `createPresentation()` N = 200 after 20 warm-up runs.
- All engine scripts run from the repository root through npm (`evidence:attacks`, `evidence:benchmark`, `evidence:status-demo`, `evidence:create-presentation`, `evidence:benchmark-create`): they import the engine's TypeScript, which plain `node` cannot (`ERR_MODULE_NOT_FOUND`), so they run under the backend's tsx.
- `scripts/evidence/s3-verify-benchmark.mjs`: N = 200 after 20 warm-up runs, lookups injected (no database). On the development laptop (i7-13620H, Windows 11, Node.js 26.13.1): min 2.45 ms, median 2.82 ms, p95 3.96 ms, max 6.73 ms.

Screenshots: [s3-verification-engine-guide.md](../dev-log/evidence/s3-verification-engine-guide.md).

## 9. `createPresentation()` (6 Dec 2026, Decision 065)

THE builder of presentations (crypto-core `src/common/presentation.ts`). Files: `crypto-core/test/presentation.test.ts` (C), `crypto-core/test/key-binding.test.ts` (K), `backend/test/create-presentation-property.test.ts` (B),
`backend/test/presentation-interop.test.ts` section D (I), `wallet/test/share-signer.test.ts` (W), `wallet/test/keys.test.ts` (WK), the wallet's existing share tests (`share.test.ts`, `presentation-conformance.test.ts`,
`presentation-interop.test.ts`, `share-auth.test.tsx`, `verification-request-ui.test.tsx`: unchanged, passing).

| Criterion                                                                           | Tests                                                                                                                                                             |
| ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| exactly the selected disclosures, nothing else                                      | C "exactly the selected disclosures…", "all of them, none of them"; C property (flat, 200 runs); B (a)                                                            |
| original encoding and order kept                                                    | C "…in the credential’s order and encoding", "{ disclosures }…", "a parent selected as well…"; B (a) byte for byte                                                |
| nested and array selection includes the parents (reported)                          | C "nested: a member of a disclosed object…", "array elements…", "the object alone"; C property (nested, 200 runs); I "a nested claim of a Meeco-issued SD-JWT"    |
| unknown claim / foreign disclosure / duplicates                                     | C refusals `PRESENTATION_UNKNOWN_CLAIM` (6 forms), `PRESENTATION_NOT_DISCLOSABLE` (3), `DISCLOSURE_NOT_IN_SDJWT` (2); "duplicates are removed"                    |
| every disclosure must hash to a digest of the issuer JWT (sha-256 only)             | C "a disclosure the issuer JWT does not reference", "another _sd_alg", "a disclosure twice", "a disclosure with a short salt"                                     |
| holder key mismatch / missing                                                       | C `HOLDER_KEY_MISMATCH`, `HOLDER_KEY_MISSING` (2); WK "another credential's key: crypto-core refuses before signing"                                              |
| nonce / audience validation                                                         | C `INVALID_NONCE` (3), `INVALID_AUDIENCE` (3), "nonce and audience of the maximum length"                                                                         |
| alg ES256 only; signer checked                                                      | C `UNSUPPORTED_ALG` (2), `INVALID_SIGNER` (5)                                                                                                                     |
| KB-JWT header and payload exactly (no extra claims)                                 | C "header exactly { typ, alg }, payload exactly { iat, aud, nonce, sd_hash }"                                                                                     |
| `sd_hash` correct (recomputed independently)                                        | C (node:crypto over the US-ASCII bytes); B and the demo print "matches"                                                                                           |
| `iat` injectable, now by default                                                    | C "iat is injectable, and now by default"; C `INVALID_ISSUED_AT` (3)                                                                                              |
| malformed SD-JWT                                                                    | C `MALFORMED_SDJWT` (11 forms)                                                                                                                                    |
| decoy digests do not matter                                                         | C "decoy digests in the issuer JWT change nothing"; I "flat + decoys"                                                                                             |
| refused input never reaches the signer; messages quote nothing                      | C "a refused input never reaches the signer…"; W "a claim the credential cannot disclose… the proof is not spent"                                                 |
| accepted by `verifyPresentationForSession()` when the subset satisfies the template | B, 2 templates × 200 runs (employment: 3 required; KYC v2: 5 required + 1 optional), every outcome exercised                                                      |
| rejected with `missing_claim` / `extra_claim` otherwise (only the policy fails)     | B: first four checks passed, `policy` failed with the expected code                                                                                               |
| interop: Meeco verifies our output; we present Meeco-issued SD-JWTs                 | I section D (7 tests): no disagreement                                                                                                                            |
| `@sd-jwt/core` interop still holds                                                  | K "the library accepts our credential, presentation and KB-JWT", "we accept the library’s…, the same selection by us is the same text"                            |
| wallet: share.ts uses it with an AuthProof-backed signer; no raw key leaves keys.ts | W (4 tests: the call and its input, the signer's members, no secure-store value in the input, the proof spent; a proof for another nonce; one builder in the app) |
| one implementation in the code base                                                 | W "the app has ONE presentation builder"; `git grep` of the evidence guide (s3-cp-single-impl)                                                                    |

**Property tests:** fixed seed `20261206` (override with `FC_SEED=<n>`; fast-check prints the seed and the shrunk counterexample on a failure), `endOnFailure`, 200 runs per property: crypto-core flat (random claim names and
JSON values, random subsets: exactly the chosen disclosures, KB-JWT and `verifySdJwt()` valid), crypto-core nested (random subsets of 9 nested / array paths: exactly the subset + its parents), backend (random template-claim values + 0–5
random extra claims, random subsets biased half the time to "required + any optional": accepted / `missing_claim` / `extra_claim` exactly as the template says).

**Disagreements: none** (Meeco, `@sd-jwt/core`, `verifyPresentationForSession()`).

## 10. crypto-core `verifyPresentation()` (6 Dec 2026, Decision 066)

Tests: **V** = `crypto-core/test/presentation-verifier.test.ts` (96), **L** = `backend/test/presentation-layering.test.ts` (5), **I** = `backend/test/presentation-interop.test.ts` section E (18), **R** = every backend verification suite
unedited (negative matrix, `presentation-verification`, limits, key windows and compromise, status, interop A–D, results, wallet-verifier, conformance: 422 tests in 10 files, then the whole backend, 1984).

| Criterion                                                                                                    | Where                                                                                                                                                                                                                                                                                                                                          |
| ------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| every A-check: valid + each failure, exact code and sub-check, the other two checks' statuses                | V "issuer_signature", "credential_integrity", "holder_binding" (one test per case), each asserting check / sub-check / reason, the sequence (before passed, after not_checked) and the three statuses                                                                                                                                          |
| same codes and dependency rules as the backend engine                                                        | R (unedited expectations); L "the three checks ARE crypto-core's result"; `SUB_CHECKS` = `PRESENTATION_SUB_CHECKS` + two; crypto-core's codes typed into `ReasonCode`                                                                                                                                                                          |
| fail closed: an exception inside a check → `internal_error`, never its message                               | V "fail closed: a resolver that throws / throws synchronously / answers no publicJwk", "an empty expected nonce / audience"; L "a call that throws … fails its three checks closed"                                                                                                                                                            |
| never throws for a presentation; throws for a caller's mistake                                               | V "limits and what is never returned" (not a string, empty, too long, too many disclosures, too deep); V "the caller's mistakes are thrown" (13 cases)                                                                                                                                                                                         |
| `disclosedClaims` only when signature AND integrity passed                                                   | V "a failed signature: no claims…", "a failed integrity: the signed issuer only", every credential_integrity case; demo case 3                                                                                                                                                                                                                 |
| resolver: null key, wrong alg, window before / after, revoked; unknown issuer; kid null                      | V "an unknown kid (resolver: null)", "a key the resolver says is for another alg", "…JWK names another alg", "an EC key…", "issued after / before…", "the key windows hold up to the skew", "a revoked key", "revoked wins…", "an iss the resolver does not trust", "a kid of null never gets a key"; L "the resolver is the platform's trust" |
| round trip: `createPresentation()` → `verifyPresentation()` valid, `disclosedClaims` = exactly the selection | V property, 200 runs, seed 20261206                                                                                                                                                                                                                                                                                                            |
| tamper fuzz: every mutant invalid                                                                            | V property, 1 000 runs, seed 20261206, 15 mutation kinds (a bit of the issuer header / payload / signature, of a disclosure, of the KB-JWT header / payload / signature; disclosures swapped / doubled / removed / added; `sd_hash` re-signed by the holder; KB-JWT by another wallet; another nonce / audience expected), all kinds seen      |
| pure JavaScript (wallet) and OpenSSL (Node) agree                                                            | V "…give the same result" (valid + 5 failures)                                                                                                                                                                                                                                                                                                 |
| no Node-only API; in the Expo bundle, dev libraries not                                                      | `src/common/presentation-verifier.ts` imports crypto-core only; Android export: the verifier's codes present, no fast-check, Meeco or testing signer                                                                                                                                                                                           |
| interop: Meeco-issued + `createPresentation()` verified; Meeco agrees on valid and tampered                  | I: 3 Meeco-issued forms valid with Meeco's claims; 14 samples, one disagreement (§4)                                                                                                                                                                                                                                                           |
| the backend uses crypto-core's verifier; a crypto failure surfaces unchanged                                 | L (5 tests: one call per presentation with the session's audience, nonce, limits and skew; a random expected nonce when the hash does not match; the resolver; `wrong_audience` from crypto-core surfaces with its sub-check; a throw fails closed)                                                                                            |
| behaviour unchanged                                                                                          | R; `npm run evidence:attacks` printed the same table before and after (only the title's function name changed)                                                                                                                                                                                                                                 |

**Property tests:** seed `20261206` (`FC_SEED=<n>` overrides; fast-check prints the seed and the shrunk counterexample on a failure). Round trip: random claim names (not envelope names) and JSON values (strings, integers, booleans,
arrays, objects), 1–6 claims, a random subset; issued by `createSdJwt()`, presented by `createPresentation()`. Fuzz: two valid presentations (2 and 3 claims), random kind, position and bit.

## 11. Security scenarios: replay and tampering (7 Dec 2026)

The named, layered suite of [security-test-plan.md](../testing/security-test-plan.md); the dated results are [security-test-report.md](../testing/security-test-report.md) (`npm run test:security-report`).
Tests: **L1** = `crypto-core/test/security-presentation.test.ts`, **L2** = `backend/test/security-presentation-engine.test.ts`, **L3** = `backend/test/security-presentation-http.test.ts`. In each file the test's name STARTS
with the scenario id (the report finds them by it). The attacks: `crypto-core/test/security-mutations.ts` (shared by all three; backend `test/security-scenarios.ts` re-exports it with the backend's verdict helpers).

| Scenario        | Attack                                                             | First failure (check / sub-check / reason) or refusal                                                                              | Statuses L2 / L3 (sig, int, hold, stat, pol)  | Layers     |
| --------------- | ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- | ---------- |
| SEC-REPLAY-01   | same presentation, same session, after it completed                | refused: 400, `submission_refused` / `session_closed`, nothing changes                                                             | (unchanged: the first answer's result)        | L2, L3     |
| SEC-REPLAY-02   | captured from session A, sent to session B                         | holder_binding / nonce / wrong_nonce                                                                                               | P P F P P                                     | L1, L2, L3 |
| SEC-REPLAY-03   | request re-fetched (nonce rotated), old nonce                      | holder_binding / nonce / wrong_nonce                                                                                               | P P F P P                                     | L1, L2, L3 |
| SEC-REPLAY-04   | two identical answers at once                                      | one verified, one refused: 400, `session_closed`                                                                                   | (one result, accepted)                        | L2, L3     |
| SEC-TAMPER-01   | a disclosure's value changed                                       | credential_integrity / disclosures / invalid_disclosure                                                                            | P F F P N (hold: sd_hash_mismatch)            | L1, L2, L3 |
| SEC-TAMPER-02   | a disclosure of another credential inserted, KB-JWT re-signed      | credential_integrity / disclosures / invalid_disclosure                                                                            | P F P P N (not re-signed: P F F P N)          | L1, L2, L3 |
| SEC-TAMPER-03   | a disclosure removed after signing                                 | holder_binding / sd_hash / sd_hash_mismatch                                                                                        | P P F P F (pol: missing_claim)                | L1, L2, L3 |
| SEC-TAMPER-04   | issuer payload altered (exp)                                       | issuer_signature / signature / invalid_signature                                                                                   | F P F P N                                     | L1, L2, L3 |
| SEC-AUD-01      | aud = another verifier's client_id                                 | holder_binding / audience / wrong_audience                                                                                         | P P F P P                                     | L1, L2, L3 |
| SEC-AUD-02      | aud missing; aud ""                                                | key_binding_claims / invalid_key_binding; audience / wrong_audience                                                                | P P F P P                                     | L1, L2, L3 |
| SEC-SIG-01      | KB-JWT by another key                                              | holder_binding / key_binding_signature / invalid_key_binding_signature                                                             | P P F P P                                     | L1, L2, L3 |
| SEC-SIG-02      | KB-JWT signature byte flipped                                      | as SEC-SIG-01                                                                                                                      | P P F P P                                     | L1, L2, L3 |
| SEC-SIG-03      | KB-JWT payload changed after signing                               | as SEC-SIG-01                                                                                                                      | P P F P P                                     | L1, L2, L3 |
| SEC-SIG-04      | KB-JWT alg none; HS256                                             | holder_binding / key_binding_header / unsupported_algorithm                                                                        | P P F P P                                     | L1, L2, L3 |
| SEC-SIG-05      | no KB-JWT                                                          | holder_binding / key_binding / key_binding_missing                                                                                 | P P F P P                                     | L1, L2, L3 |
| SEC-EXP-01      | KB-JWT 301 s old (300 s accepted)                                  | holder_binding / freshness / key_binding_stale                                                                                     | P P F P P                                     | L1, L2, L3 |
| SEC-EXP-02      | KB-JWT 61 s in the future (60 s accepted)                          | holder_binding / freshness / key_binding_from_future                                                                               | P P F P P                                     | L1, L2, L3 |
| SEC-EXP-03      | credential exp 60 s past (59 s accepted)                           | credential_integrity / validity_period / credential_expired                                                                        | L2: P F P P N; L3: P F P F N (status expired) | L1, L2, L3 |
| SEC-EXP-04      | answer after the session expired                                   | refused: 400, `session_closed`; session expired, no result                                                                         | (no result)                                   | L2, L3     |
| SEC-RECOVERY-01 | the lost phone after its recovery case was approved (Decision 086) | revocation_status / status / credential_revoked; status mocked active: holder_binding / holder_key_active / holder_key_deactivated | P P N F P; mocked active: P P F P P           | L2, L3     |

Every L3 rejection also asserts: no disclosure row, the session `rejected` with the reason, the stored result's first failure and sub-check, and the `rejected` event with the reason first.
Run: `npm run test:security` (root, PowerShell); 59 tests (L1 18, L2 21, L3 20), each layer with an accepted control (`SEC-BASELINE`).

## 12. End to end: Employment verification (7 Dec 2026)

The flow as a holder and a verifier see it, on top of the engine tests above: [employment-e2e-test-plan.md](../testing/e2e/employment-e2e-test-plan.md) (cases), [employment-e2e-test-report.md](../testing/e2e/employment-e2e-test-report.md)
(results), [s3-e2e-employment-guide.md](../dev-log/evidence/s3-e2e-employment-guide.md) (what to capture).

| Case       | What                                               | Engine outcome (check / reason)                                          | Manual (phone) | Automated (`verifier-portal/e2e/employment-verification.spec.ts`)           |
| ---------- | -------------------------------------------------- | ------------------------------------------------------------------------ | -------------- | --------------------------------------------------------------------------- |
| E2E-EMP-01 | Happy path, the nine activities; only the 3 claims | verified, five passed                                                    | yes            | yes: request object checked, 3 claims disclosed, result page and result API |
| E2E-EMP-02 | Optional attribute left off                        | –                                                                        | N/A            | N/A (no optional claim in `employment-verification` v1)                     |
| E2E-EMP-03 | Holder declines                                    | declined, `access_denied`; no result                                     | yes            | yes                                                                         |
| E2E-EMP-04 | Authentication cancelled, retried                  | verified after the retry                                                 | yes            | no (wallet unit tests: `share-auth.test.tsx`)                               |
| E2E-EMP-05 | Revoked while the consent is open                  | nothing sent (wallet); if sent: revocation_status / `credential_revoked` | yes            | no (wallet: `verification-request-ui.test.tsx`; engine: §2)                 |
| E2E-EMP-06 | Request expires before scanning                    | expired; request_uri 404                                                 | yes            | yes (requests live 30 s in that run)                                        |
| E2E-EMP-07 | Unverified verifier                                | – (warning only)                                                         | yes            | no (wallet: `verifier-identity` tests)                                      |

## 13. End to end: KYC and age verification (8 Dec 2026)

The KYC credential across the trust triangle (bank issues, holder presents, bank and phone shop verify): [kyc-age-e2e-test-plan.md](../testing/e2e/kyc-age-e2e-test-plan.md) (cases, data minimisation proof §1.1,
the `age_over_18` limitation §8), [kyc-age-e2e-test-report.md](../testing/e2e/kyc-age-e2e-test-report.md) (results), [s3-e2e-kyc-age-guide.md](../dev-log/evidence/s3-e2e-kyc-age-guide.md) (what to capture).

| Case       | What                                                          | Engine outcome (check / reason)                                    | Manual (phone) | Automated (`verifier-portal/e2e/kyc-age-verification.spec.ts`)                                              |
| ---------- | ------------------------------------------------------------- | ------------------------------------------------------------------ | -------------- | ----------------------------------------------------------------------------------------------------------- |
| E2E-KYC-01 | Bank issues a KYC credential; wallet masks the ID number      | – (issuance)                                                       | yes            | issuance through OpenID4VCI in every test (wallet screen: wallet unit tests)                                |
| E2E-KYC-02 | KYC v2, nationality off; four-point data minimisation         | verified, five passed; claims = the five required                  | yes            | yes: claim sets, five disclosed, "Not shared (optional)", API keys = five                                   |
| E2E-KYC-03 | KYC v2, nationality on                                        | verified; claims = the six                                         | yes            | yes                                                                                                         |
| E2E-KYC-04 | KYC v1, all required                                          | –                                                                  | N/A            | N/A (v1 not used for new requests; stored v1 sessions: backend tests)                                       |
| E2E-KYC-05 | Holder declines                                               | declined, `access_denied`; no result                               | yes            | yes                                                                                                         |
| E2E-KYC-06 | Status evidence with the template's 60 s limit (Decision 060) | revocation_status passed, `status_max_age_seconds` 60              | yes            | yes (in the KYC-02 test: page text and `status.maxAgeSeconds`); stale: §8                                   |
| E2E-AGE-01 | Age, adult: only `age_over_18` true                           | verified; claims = `{ age_over_18: true }`                         | yes            | yes: one disclosure; no `date_of_birth`, other claim name or value in the result response                   |
| E2E-AGE-02 | Age, minor: `age_over_18` false                               | rejected, policy / `claim_value_not_accepted` (`claim_values`)     | yes            | yes: issuer computed false and capped `exp` at the 18th birthday; holder told `rejected`                    |
| E2E-AGE-03 | No KYC credential in the wallet                               | wallet: no match (nothing sent); server twin: policy / `wrong_vct` | yes            | server twin: an Employment credential answering the age request is rejected `wrong_vct` (`credential_type`) |
