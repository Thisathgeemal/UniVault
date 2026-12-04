# Credential status checks by the verifier

**Sprint:** S3 · **Decisions:** [057](../dev-log/decisions.md#decision-057-a-credential-status-must-be-fresh-live-or-at-most-status_max_age_seconds-old),
[060](../dev-log/decisions.md#decision-060-a-per-template-status-age-limit-stricter-than-the-platform-never-looser),
[061](../dev-log/decisions.md#decision-061-the-status-evidence-is-stored-with-every-verification-result-no-soft-fail-mode) · **Rules:** [presentation-verification.md](../verification/presentation-verification.md) §3.4 ·
**Code:** `backend/src/services/presentation-verification.ts` (`revocationStatus()`), `credential-status.ts` (`lookupForVerification()`), `verification-results.service.ts` (`recordResult()`) · **Migration:** `0023_verification_status_evidence.sql`

What the verifier does with a presented credential's status, and the two security properties it keeps: **no soft-fail** and **no tracking the issuer can see**.

## 1. No soft-fail mode

Only a `valid` status that is fresh (at most the limit old: `STATUS_MAX_AGE_SECONDS`, or the template's stricter `maxStatusAgeSeconds`) passes. Everything else is a rejection with a reason code:

| What went wrong                                                    | Reason code                 |
| ------------------------------------------------------------------ | --------------------------- |
| Lookup error, or no answer within 2 s (`STATUS_LOOKUP_TIMEOUT_MS`) | `status_unavailable`        |
| An answer with no known status, source or time                     | `status_unavailable`        |
| `checkedAt` more than 60 s in the future (clock problem)           | `status_unavailable`        |
| No status record for the credential                                | `credential_status_unknown` |
| Older than the limit                                               | `status_stale`              |

**`unknown` is never treated as valid**, and neither is `unavailable`. There is no configuration, flag, environment variable or fallback that changes this: `STATUS_MAX_AGE_SECONDS` can be set, but a template can only lower the limit and nothing can turn a failure into a pass. A
property-style test (`backend/test/presentation-verification.test.ts`, "a status error never yields a pass") runs 15 kinds of failure (thrown errors, synchronous throws, a lookup that never answers, `null`, unknown statuses including `toString`, unknown sources,
missing / string / invalid / future / far-future times) from all three sources against a platform and a template limit: 90 cases, every one rejected with `status_unavailable`.

**Why (threat model):**

- **T1 – blocked or slowed lookup.** An attacker who can delay the status lookup (or a status source that is simply down) would, with soft-fail, get a revoked credential accepted. Here the lookup has its own 2 s limit inside the check's 5 s limit (Decision 053) and fails
  closed. Browsers' soft-fail revocation checking (OCSP) is the well-known example of a check that an attacker can switch off by blocking it.
- **T2 – replayed or old status.** A cached or signed status from before a revocation. Every source is held to the age limit (a `live` status too); at most 300 s by default, 60 s for KYC.
- **T3 – status from the future.** A wrong clock (the verifier's or the source's) could make an old status look fresh for longer. More than 60 s ahead = `status_unavailable`, checked before the status itself.
- **Accountability (PDPA No. 9 of 2022; verifier liability).** A verifier decides about a person (employment, account opening) on the basis of the credential. Accepting a credential whose status could not be confirmed is a decision it cannot justify later. The
  stored evidence (§3) shows what was relied on.
- **Cost:** availability. If the status cannot be checked, the verification fails ("The credential's status could not be checked. Try again later.") and the holder tries again.

## 2. No tracking the issuer can see

The status lookup is **internal**: `credentialStatus.lookupForVerification()` reads the issuer's credential record with one SELECT, inside the verifier's backend request. No HTTP request to the issuer, no `credential_status_events` row, no WebSocket event, no log line with the
credential id. The issuer cannot learn which verifier checked which credential, or when.

Tested in `backend/test/verification-results.test.ts` ("the lookup creates no record an issuer can see"): the rows of `credential_records`, `credential_status_events`, `credential_offers`, `issuance_access_tokens`, `issuance_nonces`, `holders`,
`holder_change_events` and `issuer_keys` are byte-identical before and after a verification, the issuer's own view of the credential (`GET /credentials/:id`) is unchanged, and the answer's log lines do not contain the credential id.

Limitation: this holds because issuer and verifier share one UniVault backend. An external issuer's status would come from a published list (IETF Token Status List, future work), where privacy depends on the list's size (herd privacy) and on the verifier fetching the
whole list rather than one entry.

## 3. What the verifier keeps (and does not)

Stored with every result (migration 0023; [presentation-verification.md](../verification/presentation-verification.md) §3.4.1): `status_result`, `status_source`, `status_checked_at`, `status_age_seconds`, `status_max_age_seconds`. Returned only by
`GET /verifier/sessions/:id/result`.

**Not stored, on purpose:**

- **The credential id (`jti`).** It is the same in every presentation of the credential: storing it would let the verifier recognise the same holder across sessions.
- **`statusUpdatedAt`** (when the issuer issued, revoked or replaced the credential). The lookup returns it, but it is a near-unique timestamp per credential, so it would be a linking value as well. It is used for nothing.

`status_checked_at` is the verifier's own clock at the check (seconds from `verified_at`, which is already stored), `status_age_seconds` a small number, the rest fixed codes: nothing here identifies the credential or the holder beyond what a verifier already keeps
(Decision 043: the template's claims of an accepted result, for 24 hours, encrypted).

## 4. Tests

| Property                                     | Test                                                                                                                   |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Each rule and its reason code                | `backend/test/presentation-verification.test.ts` ("status rules and evidence"), `presentation-negative-matrix.test.ts` |
| Boundaries (limit, limit + 1 s, skew)        | the same ("boundaries (injected clock)")                                                                               |
| No soft-fail (90 failure cases)              | the same ("a status error never yields a pass")                                                                        |
| Stored, returned only by the result endpoint | `backend/test/verification-results.test.ts` ("status evidence stored with the result")                                 |
| Nothing the issuer can see                   | the same ("the lookup creates no record an issuer can see")                                                            |
| Database rules of migration 0023             | the same ("migration 0023: …")                                                                                         |

Evidence: `npm run evidence:status-demo` ([s3-status-freshness-guide.md](../dev-log/evidence/s3-status-freshness-guide.md)).
