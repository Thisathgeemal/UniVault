# Evidence guide: one `createPresentation()` in crypto-core (S3, Decision 065)

How to take each screenshot for the single, tested presentation builder ([crypto-core README](../../../crypto-core/README.md)
"createPresentation(input)", [verification-test-matrix.md](../../verification/verification-test-matrix.md) §9,
[holder-keys.md](../../security/holder-keys.md) §11, [mobile-wallet.md](../../frontend/mobile-wallet.md) §30.2 and §31). Save
each one in this folder under the file name given. Run every command in **PowerShell** from the repository root unless a
`cd` is shown (Vitest fails under Git Bash, Sprint 1 Issue 6).

## Before you start

1. `npm install` in `crypto-core/` and `backend/` (fast-check 4.11.0 is a new dev dependency of both).
2. Nothing here needs a running backend, a database, `.env` or real keys, except screenshot 6 (the phone).
3. Every key is made at run time and every claim is synthetic. Never show a private key, a token or a password.

## Screenshots

| #   | File name                  | What to do                                                                                                                                                                                                     | What must be visible                                                                                                                                                                                                                         |
| --- | -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `s3-cp-api-doc.png`        | Open `crypto-core/README.md` in the editor's Markdown preview at "createPresentation(input) – THE presentation builder"                                                                                        | The input table, the rules, the error-code table, "From the Jira signature" and "Why holderKey is a signer"                                                                                                                                  |
| 2   | `s3-cp-demo.png`           | `npm run evidence:create-presentation`                                                                                                                                                                         | Presentations 1 and 2 "backend verdict accepted" and "@meeco/sd-jwt verdict valid", "sd_hash (node:crypto) matches", 3 SKIPPED with its note, 4 "REFUSED PRESENTATION_UNKNOWN_CLAIM", the last line "every presentation behaved as expected" |
| 3   | `s3-cp-property-tests.png` | `cd crypto-core; npx vitest run test/presentation.test.ts -t property` then `cd ..\backend; npx vitest run test/create-presentation-property.test.ts`                                                          | The test names with "200 random credentials and subsets (seed 20261206)" for both packages, all passed                                                                                                                                       |
| 4   | `s3-cp-interop-tests.png`  | `cd backend; npx vitest run test/presentation-interop.test.ts -t "createPresentation"`                                                                                                                         | Section D: "Meeco verifies what createPresentation() makes" (4 cases), "presents a Meeco-issued SD-JWT", nested and array cases, all passed                                                                                                  |
| 5   | `s3-cp-single-impl.png`    | The `git grep` commands below                                                                                                                                                                                  | One KB-JWT header builder in product code (`crypto-core/src/common/presentation.ts`), the evidence forger named as such, no `createKeyBindingJwt` anywhere, every caller going through `createPresentation`                                  |
| 6   | `s3-cp-phone-share.png`    | Phone: follow [s3-share-auth-guide.md](s3-share-auth-guide.md) "Before you start", then share an Employment credential with the fingerprint or PIN                                                             | "Accepted by …" on the wallet; the portal's result page "Verification successful". The share now goes through `createPresentation()`: same screens as before                                                                                 |
| 7   | `s3-cp-benchmark.png`      | `npm run evidence:benchmark-create` (and, for comparison, `npm run evidence:benchmark`)                                                                                                                        | min / median / p95 / max of `createPresentation()` for N = 200, the machine line, "every run: the KB-JWT verified"                                                                                                                           |
| 8   | `s3-cp-privacy-notice.png` | Wallet (Expo Go, after `npx expo start -c`): the first start shows onboarding again (`privacy-v4`). Privacy → Privacy details; scroll to "What is recorded when you share". Optional second picture in Sinhala | The new section, and "Privacy text version: privacy-v4" at the bottom. Your PIN and credentials are still there after onboarding                                                                                                             |
| 9   | `s3-cp-coverage.png`       | `cd crypto-core; npm run test:coverage` (and `cd ..\backend; npm run test:coverage`)                                                                                                                           | The coverage table with `presentation.ts` and `testing-signer.ts` rows (branches ≥ 90 %) and the thresholds passing                                                                                                                          |

### Screenshot 5: one implementation

```powershell
# 1. Who writes a key-binding JWT header (typ kb+jwt) outside the tests? Expected: crypto-core/src/common/presentation.ts
#    (THE builder) and scripts/evidence/s3-engine-fixtures.mjs (forgeKeyBindingJwt: the ATTACKS of evidence:attacks only)
git grep --untracked -n -E "typ: (KB_JWT_TYP|'kb\+jwt')" -- ':!docs' ':!*.md' ':!**/test/**'

# 2. The old two-step API is gone. Expected: no output
git grep --untracked -n "createKeyBindingJwt" -- ':!docs' ':!*.md'

# 3. Every caller: the wallet (share.ts), the backend's tests, the evidence scripts, crypto-core's bench and demo
git grep --untracked -n -E "createPresentation(WithDetails)?\(" -- ':!docs' ':!*.md'
```

(`--untracked` until the change is committed.) In the tests, the attacks that `createPresentation()` refuses to make
(another key than `cnf`, `sd_hash` over other text, a foreign or doubled disclosure) are forged on purpose:
`forgeKeyBindingJwt()` in `backend/test/presentations.ts`, the negative matrix's own `kbJwt()`, and the crypto-core and
wallet tests' `forgedKb`. They are never used for a presentation that a test expects to pass.

## Notes

- **The phone's share flow did not change in behaviour** (consent, claim sets, AuthProof, outcomes, history). The only new
  step is that the wallet reads the credential key's public JWK from the key index before it signs.
- **The privacy text changed** (`privacy-v4`), so every holder sees onboarding's privacy step once more on the first start;
  PIN, keys and credentials stay. The new Sinhala text needs native-speaker review (sprint-3.md, Sinhala review list).
- **Nested / array claims:** today's schemas are flat, so the demo skips that case and says so. The selection itself is
  tested with hand-made nested credentials (crypto-core) and with Meeco-issued nested and array credentials (backend
  section D).
- **Decision 063 (network hint)** was reviewed in the same task: the per-day key is already derived from the master key
  and the UTC date, and two tests prove same day → same hint, next day → another. No screenshot needed beyond the
  existing `s3-verification-events-guide.md`.
