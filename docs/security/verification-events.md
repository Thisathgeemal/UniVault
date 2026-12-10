# Verification events: privacy, tamper evidence and retention

**Sprint:** 3 (4 Dec 2026) · **Migration:** `0024_verification_events.sql` · **Decisions:** 062, 063, 064 ·
**Code:** `backend/src/services/verification-events.ts` (the one insert, hints, chain check, purge) ·
**Dataset description:** [docs/analytics/verification-events.md](../analytics/verification-events.md)

`verification_events` records what happens to verification sessions (created, fetched, answered, verified, rejected,
declined, expired, cancelled, refused, viewed) as the dataset for the Sprint 4 anomaly service and as an audit trail.
This page covers what it may and may not hold, how a holder's network is reduced to a hint that cannot be traced, how
tampering is detected, how long events are kept, and a DPIA-style note for Sri Lanka's PDPA.

## 1. What is never logged

| Never stored, exported or returned          | How it is kept out                                                                                                                               |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Claim names and values, disclosures         | No column can hold them; `credential_type` must match `^urn:[A-Za-z0-9:._-]{1,190}$`, reason codes the code pattern                              |
| `vp_token`, KB-JWT, request object          | Not a field of `EventInput`; the routes never pass a body to the event code                                                                      |
| Nonce, OpenID4VP `state`, request handle    | Not fields; refusals look the session up by the handle's hash and store only the session id                                                      |
| Credential id, holder key, `cnf` thumbprint | Not fields (the status evidence's credential id is not copied either)                                                                            |
| Raw IP address                              | Only a keyed, daily-rotating hash of the network prefix (§2)                                                                                     |
| Raw User-Agent                              | Never read. The device comes from the wallet's own `UniVault-Wallet: <android\|ios>/<x.y.z>` header, parsed strictly; anything else is `unknown` |
| Staff ids and free text                     | A view's event has the organisation only; no free-text field exists                                                                              |
| `error_description` of a wallet             | Only `walletErrorCode()` (OpenID4VP §8.5 whitelist, else `wallet_error`)                                                                         |

**Enforcement:** one insert function (`recordEvent()`) builds the row from an explicit allow-list of fields; CHECK
constraints limit every column; a deny-list test runs every flow with known secret values and searches every stored
row and a full export for them, and fails when the table gains a column that is not on the allow-list
(`backend/test/verification-events.test.ts`). Log lines about events carry the event type and the error class only.

**The wallet header** (`wallet/src/config/app-info.ts`, `walletHeader()`) is sent only on the request_uri fetch and on
the response POST (presentation or decline), never on other requests. It has no installation id, model, OS version
or language. A browser or another client without it is recorded as `unknown`.

## 2. The pseudonymous network hint (Decision 063)

The anomaly service benefits from knowing that many sessions came from one network, but the platform must not keep
IP addresses of holders. The hint is:

```
prefix   = IPv4 /24 ("4:a.b.c") or IPv6 /48 ("6:xxxx:xxxx:xxxx"); an IPv4-mapped IPv6 address counts as IPv4
dayKey   = HMAC-SHA256(network-hint data key, "univault-network-hint|v1|" + UTC date)
hint     = first 32 hex characters of HMAC-SHA256(dayKey, prefix)
```

- **Prefix, not address:** a /24 or /48 is shared by many subscribers of a provider (mobile carriers in Sri Lanka use
  carrier-grade NAT), so even the prefix does not identify a person.
- **Keyed:** without the key the hint cannot be recomputed from a guessed address (an unkeyed hash of the 2^24 IPv4
  /24 prefixes would be reversed in seconds).
- **Daily key:** the key of each UTC day is derived from the master key and the date, so hints of different days are
  unrelated. Nobody can follow a network across days in the dataset, which also limits linking across sessions.
- **The master key** is a key store data key named `network-hint` (`getDataKey()`; file
  `backend/keys/data-network-hint.key.json` under the key passphrase, or the env bundle), created by `npm run keys:init`
  or on first use outside production. It is never in `.env`, a log, an answer, an export or git (`check:secrets`
  refuses `data-*.key.json`). Without the key the hint is null; recording continues.
- **Not returned by the API:** `GET /verifier/events` leaves the hint out; it is in exports only.
- **Address source:** Express runs without `trust proxy`, so the address is the TCP peer. Behind a reverse proxy every
  request would have the proxy's address (hints useless, not harmful); configure `trust proxy` for the real proxy then.

**Limits:** within one day an operator with the key and a suspected prefix can confirm that a hint belongs to it. That
is why the key stays in the key store and the export holds per-export pseudonyms for organisations and sessions.

## 3. Tamper evidence (Decision 064)

- **Append-only:** a trigger refuses UPDATE, DELETE and TRUNCATE on `verification_events`. The only exception is
  DELETE inside `purge_verification_events()`, which sets a transaction-local flag.
- **Hash chain per organisation:** `event_hash = SHA-256(canonical JSON of the event ‖ prev_hash)`, where the canonical
  JSON has a fixed field list and order, and `prev_hash` is the previous event's hash in the same chain (`org:<id>`,
  or `platform` for refusals that name no session). `chain_seq` counts 1, 2, 3, … without gaps
  (`UNIQUE (chain_key, chain_seq)`).
- **Concurrency:** every insert locks its chain's head row (`SELECT … FOR UPDATE` on `verification_event_chains`) in
  its transaction, so two concurrent events of one organisation cannot get the same position or the same
  `prev_hash`. Tested with concurrent inserts.
- **Verification:** `npm run analytics:verify-chain` (`verifyEventChains()`) recomputes every chain from its
  checkpoint and reports the first event whose sequence, `prev_hash` or `event_hash` does not fit, or a head that
  does not match the last event. Tested with the trigger lifted: an edited row, a deleted row, a wrong `prev_hash`
  and a moved chain head.
- **What it does not prove:** a database superuser can disable the trigger and rewrite a whole chain consistently
  (there is no external anchor). Anchoring the chain heads outside the database (for example a daily signed head in
  the log store) is future work. The chain still detects partial edits, deletions and insertions by anyone who does
  not rewrite everything after them.

## 3.1 Schema version 3 (migration 0026, Decisions 071 and 072)

- `credential_verifications_1h` / `credential_distinct_verifiers_1h`: two numbers, computed at the verification from the separate,
  short-lived `credential_activity` table (keyed daily hashes, purged after 24 h, never exported or returned:
  [credential-activity.md](credential-activity.md)). The event holds no hash and no credential id; a CHECK allows the counts only on
  `verified` / `rejected` rows, both or neither, distinct ≤ total.
- `device_unrecognised`: the wallet header missing, its platform unknown or its version not in `backend/config/wallet-releases.json`.
  A release-list check, never a device identity: no fingerprint, installation id or User-Agent is read (that would be tracking).
- The three fields are in the hash of version 3 rows; version 1 and 2 rows verify unchanged.

## 4. Retention

- `VERIFICATION_EVENT_RETENTION_DAYS` (default **180**, 1–3650) in `backend/src/config/env.ts`.
- Purged at start-up (`server.ts`) and with every run of the existing purge scheduler (`startDisclosurePurge()`,
  every `VERIFICATION_PURGE_INTERVAL_MINUTES`), after the disclosure purge; a failure is logged as a warning and does
  not stop the scheduler.
- **Purge keeps the chain verifiable:** for each chain it deletes only the prefix of events older than the cutoff and
  stores the last deleted event's position and hash as the chain's checkpoint (`checkpoint_seq`, `checkpoint_hash`).
  Verification starts from the checkpoint.

## 5. Access

| Who                  | What                                                                                                                                                                                                                                               |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `verifier_admin`     | `GET /api/v1/verifier/events`: own organisation's events only, without network hint, hashes or the credential counts (schema version 3: the distinct-verifier count would tell a verifier the holder was seen elsewhere); `no-store`; rate limited |
| `verifier_officer`   | No access (403)                                                                                                                                                                                                                                    |
| Other organisations  | Never: the organisation comes from the token; refusals without a session are on the platform chain, which no organisation can list                                                                                                                 |
| Platform operator    | `npm run analytics:export` / `verify-chain` on the server (database access); exports pseudonymised unless `--keep-org-ids`                                                                                                                         |
| Anomaly service (S4) | Pseudonymised exports only                                                                                                                                                                                                                         |

## 6. DPIA-style note (Sri Lanka PDPA No. 9 of 2022)

This is a short data protection impact note in the style of a DPIA, not a legal opinion. Section references should be
checked against the Act before the thesis is submitted (verify).

| Aspect                     | Assessment                                                                                                                                                                                                                                                    |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Purpose**                | (1) Detect abuse and malfunction of the verification service (anomaly detection, Sprint 4); (2) audit trail of verifications for the verifier organisation and the platform. Not for marketing, profiling of holders or sharing with third parties.           |
| **Data subjects**          | Verifier organisations (not personal), and indirectly holders whose wallets answered a request.                                                                                                                                                               |
| **Personal data?**         | No direct identifiers. The session id, device platform / version and the network hint are pseudonymous data that could, combined with other data held by the verifier, relate to a holder; they are therefore treated as personal data and protected as such. |
| **Minimisation**           | Only codes, counts, timings, organisation / template / session ids and keyed hints (§1). No claims, no credential ids, no addresses, no User-Agents, no staff ids. The network is a /24 or /48 prefix hashed with a daily key.                                |
| **Lawful basis (verify)**  | Legitimate interests of the platform and verifiers in securing the service; the holder's request to be verified creates the session. To be confirmed against the PDPA's conditions for lawful processing (verify).                                            |
| **Retention**              | 180 days by default, configurable, enforced automatically with a verifiable purge.                                                                                                                                                                            |
| **Access**                 | §5: organisation administrators see their own events without hints; the platform operator exports pseudonymised data.                                                                                                                                         |
| **Integrity and security** | Append-only trigger, hash chain, key store for the hint key, no secrets in logs.                                                                                                                                                                              |
| **Transparency**           | The wallet's privacy text should mention that verifications are logged without personal data for security (to add with the next privacy text change; `PRIVACY_POLICY_VERSION` bump).                                                                          |
| **Residual risks**         | Same-day linkage of sessions from one network by someone with the key; an operator with database superuser rights could rewrite chains (no external anchor). Both accepted for the prototype and listed as future work.                                       |
