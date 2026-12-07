# Evidence guide: security tests of presentations (replay and tampering, 7 Dec 2026)

How to take each screenshot for the named security suite ([security-test-plan.md](../../testing/security-test-plan.md),
[security-test-report.md](../../testing/security-test-report.md), [verification-test-matrix.md](../../verification/verification-test-matrix.md) §11).
Save each one in this folder under the file name given. Run every command in **PowerShell** from the repository root unless a `cd` is
shown (Vitest fails under Git Bash, Sprint 1 Issue 6).

## Before you start

1. `npm install` in the root, `crypto-core/`, `claims-validation/` and `backend/` (no new dependency).
2. Nothing here needs a running backend, a database, `.env` or real keys: in-memory PGlite, keys made at run time, synthetic claims.
3. The tests never print a claim value, token, nonce or key; the JUnit files and the HTML report stay in `test-results/security/`
   (git-ignored).

## Screenshots

| #   | File name                  | What to do                                                                                               | What must be visible                                                                                                                                                 |
| --- | -------------------------- | -------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `s3-sec-plan.png`          | Open `docs/testing/security-test-plan.md` in the editor's Markdown preview at "2. Threats and scenarios" | The threat column (replay, tampering, audience confusion, key substitution, staleness) and the 19 scenario ids with their exact expected codes                       |
| 2   | `s3-sec-run-verbose.png`   | `npm run test:security`                                                                                  | The three runs (L1 crypto-core, L2 backend engine, L3 HTTP) with test names starting `SEC-…`, each with a tick, and the last line "test:security: 3/3 suites passed" |
| 3   | `s3-sec-report-md.png`     | `npm run test:security-report`, then open `docs/testing/security-test-report.md` in the Markdown preview | Environment (date and time +05:30, commit, Node.js, OS), "19 of 19 scenarios passed", the per-layer totals and the start of the scenario table                       |
| 4   | `s3-sec-report-html.png`   | Open `test-results/security/report.html` in a browser (after screenshot 3)                               | The same report with the green PASS badges per layer                                                                                                                 |
| 5   | `s3-sec-http-replay.png`   | `cd backend; npx vitest run test/security-presentation-http.test.ts -t "SEC-REPLAY" --reporter=verbose`  | SEC-REPLAY-01 … 04 through the real response endpoint, all passed                                                                                                    |
| 6   | `s3-sec-traceability.png`  | Open `docs/verification/verification-test-matrix.md` in the Markdown preview at "11. Security scenarios" | Scenario → attack → first failure → five statuses → layers, and the three test files named above the table                                                           |
| 7   | `s3-sec-ci.png` (optional) | After the branch is pushed: GitHub → Actions → "Security tests" → the latest run                         | The job's steps (Install, Lint, Typecheck, Security tests, Report, Upload) green, and the `security-test-results` artifact. Only once the workflow has run on GitHub |
| 8   | `s3-sec-coverage.png`      | `cd crypto-core; npm run test:coverage` (and `cd ..\backend; npm run test:coverage`)                     | The totals above the thresholds; the new suites add tests, not source (no production file changed)                                                                   |

## Notes

- **Every scenario passes on every planned layer**; no defect was found. The plan's §8 lists what writing the suite showed (missing
  vs empty `aud` give different codes; an event keeps each code once; replay of a completed session is stopped by the lifecycle).
- **Regenerate the report** after any change to the verification code and commit `docs/testing/security-test-report.md` with it.
- **CI:** `.github/workflows/security-tests.yml` was added on 7 Dec 2026 and had not run on GitHub yet when this guide was written.
