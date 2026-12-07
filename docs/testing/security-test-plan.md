# Security test plan: presentation replay and tampering protection

**Sprint:** S3 (follow-up, 7 Dec 2026) · **Decisions:** 042 (session lifecycle), 049 (outcome only), 052 (newest nonce), 053 (limits), 059 (disclosures), 062 (events), 065
(`createPresentation()`), 066 (`verifyPresentation()`) · **Report:** [security-test-report.md](security-test-report.md) (generated) · **Traceability:**
[verification-test-matrix.md](../verification/verification-test-matrix.md) §11 · **Reason codes:** [presentation-verification.md](../verification/presentation-verification.md) §4

## 1. Purpose

A verifier must accept a presentation only if it is **this** holder's answer to **this** request, **now**, with exactly the claims the issuer signed. This plan names the attacks
against that promise as 19 scenarios with fixed ids (`SEC-…`), tests each one on up to three layers, and produces a dated report with the result of every scenario. Many of these
attacks were already tested before 7 Dec 2026 (§3); this suite makes them explicit, named, layered and reported. It reuses the existing fixtures (the verification world, the
wallet's `createPresentation()`, the engine's deps) and adds no new production code.

## 2. Threats and scenarios

| Threat                                                                                     | Scenario      | Attack                                                                      | Expected (exact)                                                                                     |
| ------------------------------------------------------------------------------------------ | ------------- | --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| **Replay**: an answer used twice, or in another transaction                                | SEC-REPLAY-01 | The same presentation resubmitted to the SAME session after it completed    | Refused: 400, `session_closed` event; session, result and disclosures unchanged                      |
|                                                                                            | SEC-REPLAY-02 | A presentation captured from session A submitted to session B               | Rejected: `holder_binding` / `nonce` / `wrong_nonce`                                                 |
|                                                                                            | SEC-REPLAY-03 | `request_uri` fetched again (nonce rotated), the answer has the OLD nonce   | Rejected: `holder_binding` / `nonce` / `wrong_nonce` (only the newest nonce counts, Decision 052)    |
|                                                                                            | SEC-REPLAY-04 | Two identical submissions at the same time                                  | Exactly one processed; the other refused (400, `session_closed`)                                     |
| **Tampering**: claims changed, added or hidden after issuance or after the holder signed   | SEC-TAMPER-01 | A disclosure's value changed (same salt and name)                           | Rejected: `credential_integrity` / `disclosures` / `invalid_disclosure` (its digest is not in `_sd`) |
|                                                                                            | SEC-TAMPER-02 | A disclosure from another credential inserted                               | Rejected: `credential_integrity` / `disclosures` / `invalid_disclosure`                              |
|                                                                                            | SEC-TAMPER-03 | A disclosure removed after the KB-JWT was signed                            | Rejected: `holder_binding` / `sd_hash` / `sd_hash_mismatch`                                          |
|                                                                                            | SEC-TAMPER-04 | The issuer JWT's payload altered                                            | Rejected: `issuer_signature` / `signature` / `invalid_signature`                                     |
| **Audience confusion**: an answer made for one verifier used at another                    | SEC-AUD-01    | `aud` = another verifier's `client_id`                                      | Rejected: `holder_binding` / `audience` / `wrong_audience`                                           |
|                                                                                            | SEC-AUD-02    | `aud` missing / empty                                                       | Missing: `key_binding_claims` / `invalid_key_binding`; empty: `audience` / `wrong_audience`          |
| **Key substitution**: a stolen credential presented without the holder's key, or a forgery | SEC-SIG-01    | KB-JWT signed by a different key                                            | Rejected: `holder_binding` / `key_binding_signature` / `invalid_key_binding_signature`               |
|                                                                                            | SEC-SIG-02    | KB-JWT signature bytes altered                                              | Rejected: as SEC-SIG-01                                                                              |
|                                                                                            | SEC-SIG-03    | KB-JWT payload changed after signing                                        | Rejected: as SEC-SIG-01 (the signature is checked before any claim)                                  |
|                                                                                            | SEC-SIG-04    | KB-JWT with `alg` none / HS256                                              | Rejected: `holder_binding` / `key_binding_header` / `unsupported_algorithm`                          |
|                                                                                            | SEC-SIG-05    | KB-JWT missing                                                              | Rejected: `holder_binding` / `key_binding` / `key_binding_missing`                                   |
| **Staleness**: an old proof, a proof from the future, an expired credential or session     | SEC-EXP-01    | KB-JWT `iat` older than 300 s (fake clock: exactly 300 s passes, 301 fails) | Rejected: `holder_binding` / `freshness` / `key_binding_stale`                                       |
|                                                                                            | SEC-EXP-02    | KB-JWT `iat` in the future beyond the 60 s skew (60 passes, 61 fails)       | Rejected: `holder_binding` / `freshness` / `key_binding_from_future`                                 |
|                                                                                            | SEC-EXP-03    | The credential's `exp` passed (59 s past passes, 60 s fails: the skew)      | Rejected: `credential_integrity` / `validity_period` / `credential_expired`                          |
|                                                                                            | SEC-EXP-04    | A submission after the session expired                                      | Refused: 400, `session_closed`; session `expired` (lazily), no response taken, no result             |

"Expired presentation" in the Jira story covers three different things, all tested: the proof (EXP-01, EXP-02), the credential (EXP-03) and the session (EXP-04).

## 3. What existed before this suite (Step 0, 7 Dec 2026)

| Scenario      | Existing tests (file: test, layer)                                                                                                                                                                                                                                                                                                                                             | What was missing                                                                                      |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------- |
| SEC-REPLAY-01 | `verification-response-limits`: "a second answer is refused; the result of the first stays" (HTTP; the second answer is an `error`, not the same presentation), "four ended or unknown sessions answer exactly alike" (HTTP, body only); `verification-events`: "session_closed: an answer to a session that has ended" (event); `wallet-verifier`: "a second send is refused" | One test with the SAME presentation asserting body, state, result, disclosures and the event together |
| SEC-REPLAY-02 | `verification-results`: "replay: the presentation made for one session, sent to another…" (HTTP: state, statuses, no disclosure, result view); negative matrix "KB-JWT with an older nonce (replay)" (engine); crypto-core `presentation-verifier`: "for another request (replay)" (L1)                                                                                        | The event; a scenario id                                                                              |
| SEC-REPLAY-03 | `verification-response-limits`: "only the newest nonce counts: an answer to an older fetch is rejected (wrong_nonce)" (HTTP: result code only); `verification-sessions`: "can be fetched three times; each time with a new nonce…"                                                                                                                                             | Statuses, no disclosure, the event; L1 / L2 named tests                                               |
| SEC-REPLAY-04 | `verification-response-limits`: "two answers at the same moment: exactly one is taken" (HTTP: status codes, final state); `verification-session-lifecycle`: "concurrency: of simultaneous transitions that exclude each other, exactly one wins" (lifecycle)                                                                                                                   | The refused one's event; one result only                                                              |
| SEC-TAMPER-01 | negative matrix "a disclosure no digest references (a changed value)" (engine); crypto-core `presentation-verifier` "a changed disclosure (not in _sd)" (L1); `security-scenarios` TC-13 / TC-14 (`verifySdJwt()` only); `evidence:attacks` row 1; Meeco interop                                                                                                               | HTTP end to end with stored result and event                                                          |
| SEC-TAMPER-02 | crypto-core `security-scenarios` TC-16 "disclosure spliced in from ANOTHER credential" (`verifySdJwt()` only, no KB-JWT); tamper fuzz (random)                                                                                                                                                                                                                                 | Every layer with a KB-JWT (the holder re-signing over the inserted disclosure)                        |
| SEC-TAMPER-03 | negative matrix "KB-JWT sd_hash over other disclosures" (engine, a forged KB); crypto-core "sd_hash over other disclosures"                                                                                                                                                                                                                                                    | The actual attack (a disclosure taken out of a signed presentation) on every layer                    |
| SEC-TAMPER-04 | negative matrix "a payload changed after signing" (engine); crypto-core `security-scenarios` S2 (TC-05…TC-12, `verifySdJwt()`); tamper fuzz                                                                                                                                                                                                                                    | HTTP end to end; L1 with a full presentation                                                          |
| SEC-AUD-01    | negative matrix "KB-JWT for another audience"; crypto-core "for another verifier"; `evidence:attacks` row 5                                                                                                                                                                                                                                                                    | HTTP end to end with the event                                                                        |
| SEC-AUD-02    | none for the presentation (only an EMPTY EXPECTED audience: crypto-core "an empty expected audience: fail closed")                                                                                                                                                                                                                                                             | Everything: a KB-JWT without `aud` and with `aud: ""`                                                 |
| SEC-SIG-01    | negative matrix "KB-JWT signed by another key"; crypto-core "signed by another wallet (stolen credential)"; `evidence:attacks` row 6                                                                                                                                                                                                                                           | HTTP end to end with the event                                                                        |
| SEC-SIG-02    | tamper fuzz (random bit of the KB-JWT signature, validity only)                                                                                                                                                                                                                                                                                                                | Exact code on every layer                                                                             |
| SEC-SIG-03    | tamper fuzz (random bit of the KB-JWT payload, validity only)                                                                                                                                                                                                                                                                                                                  | Exact code on every layer                                                                             |
| SEC-SIG-04    | negative matrix "KB-JWT alg HS256", "KB-JWT alg none"; crypto-core "KB alg none", "KB alg ES384"                                                                                                                                                                                                                                                                               | HS256 on L1; HTTP end to end                                                                          |
| SEC-SIG-05    | negative matrix "no KB-JWT"; crypto-core "no KB-JWT"                                                                                                                                                                                                                                                                                                                           | HTTP end to end                                                                                       |
| SEC-EXP-01    | negative matrix "KB-JWT 301 s old (+60 s skew)" and its boundary row; crypto-core "KB older than 300 s"                                                                                                                                                                                                                                                                        | The 300 s boundary on L1 and HTTP with a fake clock                                                   |
| SEC-EXP-02    | negative matrix "KB-JWT 61 s in the future"; crypto-core "KB from the future (beyond the skew)"                                                                                                                                                                                                                                                                                | Boundary on L1 / HTTP                                                                                 |
| SEC-EXP-03    | negative matrix "expired more than 60 s ago" + boundary "exp 59 s past"; crypto-core "exp passed (skew included)"                                                                                                                                                                                                                                                              | HTTP with the real status lookup (which also says expired)                                            |
| SEC-EXP-04    | `verification-response-limits`: "four ended or unknown sessions answer exactly alike" (HTTP: body + state); `verification-session-lifecycle`: "lazy expiry: a transition of an overdue session expires it first and is refused"; conformance "unknown, expired, … the same 404" (request_uri, not the answer)                                                                  | The event, no result / disclosure, one named test                                                     |

## 4. Method

Every attack starts from a **valid** presentation made the way the wallet makes it: the backend (L3) or `createSdJwt()` (L1, L2) issues the credential, crypto-core
`createPresentation()` presents it. The attack then changes ONE part with a function of `crypto-core/test/security-mutations.ts` (change / insert / remove a disclosure, alter the
issuer payload, flip a signature byte, change the KB-JWT payload, re-sign the KB-JWT with another key or algorithm, drop it). That file is the single definition of each attack for all
three layers (the backend re-exports it from `backend/test/security-scenarios.ts`). Where one change would trip two checks, the test also isolates it (SEC-TAMPER-02: the holder
re-signs over the inserted disclosure, so only `credential_integrity` fails; and as a man in the middle sends it, where `sd_hash` fails too). Each layer has a **control**
(`SEC-BASELINE`): the unchanged presentation is accepted, so every rejection is caused by its one change. Time is never real time in a time scenario: L1 / L2 pass `now`, L3 moves the
world's injected clock (`verification-world.ts`).

## 5. Layers

| Layer  | File                                                | What runs                                                                                                                                                                                                                  | Scenarios                                                |
| ------ | --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| **L1** | `crypto-core/test/security-presentation.test.ts`    | crypto-core `verifyPresentation()` alone, a resolver with the issuer's key                                                                                                                                                 | 16 (all but REPLAY-01, REPLAY-04, EXP-04: session state) |
| **L2** | `backend/test/security-presentation-engine.test.ts` | `verifyPresentationForSession()` with the template, `client_id`, nonce hash and clock of a session (in-memory issuer and status lookups); REPLAY-01, REPLAY-04 and EXP-04 through THE session lifecycle on a real database | all 19                                                   |
| **L3** | `backend/test/security-presentation-http.test.ts`   | The real OpenID4VP response endpoint (supertest), real database and issuance, the wallet's side of `verification-world.ts` (fetch the signed request, `createPresentation()`, answer)                                      | all 19                                                   |

## 6. Pass criteria

A scenario passes only if, on every layer the table names, its test(s) pass and assert:

1. **Outcome:** L1 `valid: false`; L2 `outcome: 'rejected'`; L3 HTTP 200 `{ univault_outcome: 'rejected' }` (never why: Decision 049) for a checked answer, or HTTP 400 `invalid_request` /
   "This request is not available" for a refused one.
2. **The exact failing check, sub-check and reason code** (the first failure), and **the status of every other check** (three on L1, five on L2 and L3).
3. **No disclosed claims:** L1 none handed out when the credential is not trusted (claims of a trusted credential with a failed `holder_binding` are returned by design, Decision 066:
   the caller decides); L2 `disclosedClaims: null`; L3 no `verification_disclosures` row.
4. **Stored evidence (L3):** the session's state and reason, the stored result (first failure with its sub-check, five statuses); a refused submission changes nothing (session,
   result, disclosures).
5. **The verification event (Decision 062):** L3 the `rejected` event with the reason first (every failed check's code, each once) or exactly one new `submission_refused` with
   `session_closed`; L2 the codes the engine hands to that event (`failedReasonCodes()`).

## 7. How to run

From the repository root, in **PowerShell or cmd** (Vitest fails under Git Bash, Sprint 1 Issue 6):

```
npm run test:security          # the three suites only, verbose; JUnit XML in test-results/security/ (git-ignored)
npm run test:security-report   # runs test:security, then writes docs/testing/security-test-report.md (commit it) and test-results/security/report.html
npm run test:security-report -- --no-run   # only re-reads the JUnit files of the last run
```

`test:security` builds crypto-core and claims-validation first (the backend imports their `dist`). Nothing needs `.env`, a running backend or real keys: in-memory PGlite and keys
made at run time. One run takes about 40 s on the development laptop (15 s of it test time). CI: `.github/workflows/security-tests.yml` runs lint, typecheck and `test:security` on
every push and pull request (Node LTS) and keeps the JUnit files and the HTML report as an artifact.

## 8. Findings while writing the suite

- **`aud` missing and `aud` empty give different codes** (SEC-AUD-02): missing is `invalid_key_binding` (sub-check `key_binding_claims`: a required claim is not a string), empty is
  `wrong_audience` (a string that is not the client_id). Both are refused; the codes are as designed, now documented.
- **An event keeps each reason code once**: when two checks fail with the same code (SEC-EXP-03 on L3: the credential's `exp` AND its status say `credential_expired`), the
  `rejected` event has the code once (`recordEvent()` de-duplicates), the stored result has it on both checks.
- **The session, not the cryptography, stops SEC-REPLAY-01 / 04 and SEC-EXP-04**: crypto-core cannot know that a nonce was used; the single-use rule is the lifecycle's conditional
  transition (`response_received` only from `request_retrieved`). That is why these three are tested on L2 (lifecycle) and L3, not on L1.
- No defect was found: every scenario behaved as specified on every layer.

## 9. Limits

- The suite tests the verifier. The wallet's own refusals (a request it does not trust, consent, `authenticateForShare()`) have their own suites (mobile-wallet.md §30–31).
- One credential type (Employment) and one template; the KYC template's optional claims are covered by `create-presentation-property.test.ts`.
- Random attacks (every bit of every part) stay in crypto-core's tamper fuzz (`presentation-verifier.test.ts`, 1 000 mutants, seed 20261206); this suite is the named, deterministic
  half.
