# Evidence guide: `verifyPresentation()` in crypto-core (S3, Decision 066)

How to take each screenshot for the cryptographic check of a presentation that moved into crypto-core
([crypto-core README](../../../crypto-core/README.md) "Verifying presentations",
[presentation-verification.md](../../verification/presentation-verification.md) §0 and §0.1,
[verification-test-matrix.md](../../verification/verification-test-matrix.md) §10, [decisions.md](../decisions.md)
Decision 066). Save each one in this folder under the file name given. Run every command in **PowerShell** from the
repository root unless a `cd` is shown (Vitest fails under Git Bash, Sprint 1 Issue 6).

## Before you start

1. `npm install` in `crypto-core/` and `backend/` (no new dependency: fast-check and `@meeco/sd-jwt` are already dev
   dependencies).
2. Nothing here needs a running backend, a database, `.env` or real keys, except screenshot 8 (the phone).
3. Every key is made at run time and every claim is synthetic. The demo prints claim NAMES only, never values. Never show a
   private key, a token or a password.

## Screenshots

| #   | File name                      | What to do                                                                                                                                         | What must be visible                                                                                                                                                                                                                                                                                                            |
| --- | ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `s3-vp-api-doc.png`            | Open `crypto-core/README.md` in the editor's Markdown preview at "Verifying presentations (`verifyPresentation`, Decision 066)"                    | The example, the input and option tables, "The resolver contract" table and the sub-check → reason code table                                                                                                                                                                                                                   |
| 2   | `s3-vp-layering.png`           | Open `docs/verification/presentation-verification.md` in the Markdown preview at "0.1 Two layers (Decision 066)"                                   | The mermaid diagram (the backend's `verifyPresentationForSession()` calling crypto-core `verifyPresentation()` for checks 1–3, the resolver over the issuers view and keys, status and policy in the backend, then `computeOutcome()` → `recordResult()`), the A / B table, and, in §0, the 10-step table with its Layer column |
| 3   | `s3-vp-demo.png`               | `npm run evidence:verify-presentation`                                                                                                             | Case 1 `valid` with `disclosedClaims` (names, "not printed"), cases 2–6 with their failed check and reason, case 3 "disclosedClaims absent", the last line "Result: every case as expected"                                                                                                                                     |
| 4   | `s3-vp-fuzz-tests.png`         | `cd crypto-core; npx vitest run test/presentation-verifier.test.ts -t "tamper fuzz"`                                                               | "tamper fuzz: every mutant of a valid presentation is invalid (fast-check, seed 20261206)" and "1 000 mutants (15 kinds, …): not one is valid", passed                                                                                                                                                                          |
| 5   | `s3-vp-roundtrip-tests.png`    | `cd crypto-core; npx vitest run test/presentation-verifier.test.ts -t "round trip"`                                                                | "round trip: createPresentation() → verifyPresentation() (fast-check, seed 20261206)", passed                                                                                                                                                                                                                                   |
| 6   | `s3-vp-interop-tests.png`      | `cd backend; npx vitest run test/presentation-interop.test.ts -t "E. crypto-core"`                                                                 | Section E: three Meeco-issued forms, the 14 samples by name, and "they agree on every sample but one: a KB-JWT inside Meeco's default ±600 s window, older than UniVault's 300 s", all passed                                                                                                                                   |
| 7   | `s3-vp-regression-attacks.png` | `npm run evidence:attacks`                                                                                                                         | Row 0 `accepted` with five PASS; rows 1–8 `rejected` with the failing check / sub-check and reason; "result: control accepted, 8/8 attacks rejected". It is the same table as before the change (only the title names `verifyPresentationForSession()` now)                                                                     |
| 8   | `s3-vp-phone-accepted.png`     | Phone: follow [s3-share-auth-guide.md](s3-share-auth-guide.md) "Before you start", then share an Employment credential with the fingerprint or PIN | "Accepted by …" on the wallet; the portal's result page "Verification successful" with five passed checks. The backend now checks the cryptography through crypto-core: same screens as before                                                                                                                                  |
| 9   | `s3-vp-coverage.png`           | `cd crypto-core; npm run test:coverage` (and `cd ..\backend; npm run test:coverage`)                                                               | The rows `common/presentation-verifier.ts` (branches ≥ 90 %) and `node/presentation-verifier.ts`, and the backend's `presentation-verification.ts`; thresholds passing                                                                                                                                                          |

## Notes

- **Behaviour unchanged:** the backend's function was renamed (`verifyPresentationWithin()` →
  `verifyPresentationForSession()`) and now calls crypto-core for its first three checks. Every verification test passes
  with only the rename, and `evidence:attacks` prints the same table, so screenshot 7 can be compared with
  `s3-eng-attack-demo.png` (verification engine guide, 3 Dec).
- **The one interop disagreement is expected:** a KB-JWT 10 minutes old is `key_binding_stale` for UniVault (300 s) and
  accepted by `@meeco/sd-jwt` with its defaults (±600 s); at 11 minutes both refuse. It is reported by the test, not hidden.
- **Seeds:** the property and fuzz tests use seed 20261206; `$env:FC_SEED = <n>` runs them with another seed (remove it
  afterwards with `Remove-Item Env:FC_SEED`).
- **Mutation testing (Stryker)** was not run: it is not a dependency of the repository. To run it, install it outside the
  repository's scripts and lock file.
