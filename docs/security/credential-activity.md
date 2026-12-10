# Credential activity counts: privacy and DPIA note

**Sprint:** 4 (9 Dec 2026) · **Migration:** `0026_credential_activity_and_device_recognition.sql` · **Decision:** 071 ·
**Code:** `backend/src/services/credential-activity.ts`, `verification-sessions.service.ts` (the call), `disclosure-purge.ts` (the
scheduled purge) · **Tests:** `backend/test/credential-activity.test.ts`

The anomaly model needs to know that **one credential** was presented many times, or at several verifiers, within an hour (a shared,
stolen or replayed credential: scenario `credential_multi_verifier`). Verification events must never hold a credential id (Decision
062). This page describes the separate table that makes the two counts possible and the limits on it.

## 1. What is stored

| Table / column                                         | Content                                                                             |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------- |
| `credential_activity.activity_hash`                    | `HMAC-SHA-256(dayKey, "<issuerId>\|<jti>")`, 64 hex (CHECK)                         |
| `credential_activity.org_id`                           | the verifier organisation (foreign key)                                             |
| `credential_activity.occurred_at`                      | the time of the verification                                                        |
| `verification_events.credential_verifications_1h`      | presentations of that credential in `(t − 1 h, t]`, this one included, any verifier |
| `verification_events.credential_distinct_verifiers_1h` | distinct organisations among them, this one included                                |

- **Day key:** `HKDF-SHA-256(masterKey, salt = empty, info = "univault-credential-activity|v1|<UTC date YYYY-MM-DD>", 32 bytes)`;
  the master key is the key store data key `credential-activity` (`npm run keys:init`, or made on first use outside production),
  never in `.env`, a log, an answer or git. A hash of one credential differs from one UTC day to the next.
- **Only identified presentations:** the issuer signature and credential integrity checks passed (so `jti` is the issuer's own and
  `issuerId` is known); otherwise nothing is written and both counts are null. The reference lives only in memory between the check
  and the insert.
- **Window across midnight:** the lookup matches today's and yesterday's hash of the credential, so a presentation at 00:10 UTC still
  sees one at 23:50.
- **Fail open:** the insert and count run in a savepoint; any error gives null counts and the verification completes unchanged.

## 2. What it is never used for

- **Never exported** (`analytics:export` reads only `verification_events`), **never returned by any API**, **never copied into an
  event** (the event gets the two numbers). The counts are also left out of `GET /verifier/events`. A deny-list test runs every flow and
  searches every event row, every export and every API answer for the hashes and references.
- Never used to look a holder up, never joined with another table, never logged.

## 3. Retention

Rows older than 24 h are deleted lazily before each insert, at start-up (`server.ts`) and by every run of the purge scheduler
(`VERIFICATION_PURGE_INTERVAL_MINUTES`, Decision 054). The counts only need the last hour; 24 h leaves room for a scheduler delay.

## 4. DPIA-style note (Sri Lanka PDPA No. 9 of 2022)

A short data protection impact note, not a legal opinion; section references should be checked against the Act (verify).

| Aspect                    | Assessment                                                                                                                                                                                                                           |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Purpose**               | Detect a credential presented unusually often or at several verifiers within an hour (security of the verification service). Not profiling, not marketing, not shared.                                                               |
| **Personal data?**        | Yes, pseudonymous: a keyed hash relates to one credential and so to one holder for one day. Treated as personal data.                                                                                                                |
| **Necessity**             | The pattern cannot be seen from organisation-level features. Alternatives considered (Decision 071): a credential id in the events (rejected: permanent linking key), no feature (rejected: blind spot).                             |
| **Minimisation**          | Hash, organisation and time only; one day's key; only the two counts survive the day, and they hold no identifier.                                                                                                                   |
| **Lawful basis (verify)** | Legitimate interests of the platform and verifiers in securing verifications; to be confirmed against the PDPA's conditions for lawful processing (verify).                                                                          |
| **Retention**             | 24 hours, enforced automatically (§3).                                                                                                                                                                                               |
| **Access**                | Nobody through the application. Only a database operator who also holds the key store could recompute a hash for a known credential.                                                                                                 |
| **Transparency**          | To be added to the wallet's privacy text with the next change (`PRIVACY_POLICY_VERSION` bump): "the verification service counts how often a credential is checked in the last hour, without storing it, to detect misuse".           |
| **Residual risks**        | An insider with database and key store access can link one known credential's verifications of the last 24 hours across organisations. Accepted for the prototype; a separate key custodian or an HSM is future work (Decision 014). |
