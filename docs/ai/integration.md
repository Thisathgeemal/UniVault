# AI anomaly scoring in the verification pipeline

How the backend asks the AI service (`ai-service/`, Decisions 068–081) to score verification events, what it stores, and what
happens when the service is slow or down. Decisions 082 (when and how), 083 (storage), 084 (feature parity).

**The rule above everything else: advisory only (Decision 069).** A score never changes an outcome, a reason code, a check, the
disclosed claims or the wallet's `univault_outcome`. They are computed before the score exists, and no code path leads from the
score back to them. A score flags a verification for a human; it never rejects one.

## 1. Overview

| Event                                                                                | When it is scored                                                                                 | Where the result goes                                                              |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `verified`, `rejected`                                                               | **Synchronously**, in the transaction that ends the session, AFTER the outcome and its event      | `verification_results.anomaly_*` (the result endpoint) + an `anomaly_scored` event |
| `session_created`, `submission_refused`                                              | **In the background**, after the event's transaction committed (queue: 4 at a time, 1000 waiting) | an `anomaly_scored` event only (the export; no API)                                |
| `request_retrieved`, `response_received`, `declined`, `expired`, `cancelled`, others | Not scored                                                                                        | –                                                                                  |

Modules (backend):

| File                                  | Role                                                                                                                   |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `src/services/ai-features.ts`         | THE score request of a stored event (contract 1.2), point in time, with exactly the pipeline's definitions (§6)        |
| `src/services/ai-client.ts`           | THE client: fetch with timeout, token header, response validated with the contract's JSON Schema, circuit breaker (§4) |
| `src/services/anomaly-scoring.ts`     | Synchronous scoring in the transaction, the background queue, the `/health` view, the disabled stand-in                |
| `migrations/0028_anomaly_results.sql` | The columns, CHECKs and the `anomaly_scored` event type (Decision 083)                                                 |

## 2. Synchronous scoring of a verification

```mermaid
sequenceDiagram
    autonumber
    participant W as Wallet
    participant B as Backend (receiveResponse)
    participant DB as PostgreSQL / PGlite
    participant AI as AI service (127.0.0.1:5001)
    W->>B: POST response_uri (vp_token, state)
    B->>DB: transition → response_received (event)
    B->>B: verifyPresentationForSession() — outside any transaction<br/>outcome + reason code FIXED here
    B->>DB: BEGIN; lock session, chain head
    B->>DB: transition → verified | rejected (+ its event, hash-chained)
    B->>DB: buildScoreRequest(tx, event): org windows, hint sessions, last session (the event counts itself)
    alt circuit closed (or this call is the half-open probe)
        B->>AI: POST /score (X-UniVault-Service-Token, ≤ 300 ms)
        AI-->>B: 200 { score, is_anomaly, threshold, model_version, reasons, contract_version }
        B->>B: validate (JSON Schema, is_anomaly = score ≥ threshold, same contract version)
    else circuit open
        B->>B: Not Scored (circuit_open), latency 0
    end
    B->>DB: SAVEPOINT: anomaly_scored event (scored_event_id = the verified / rejected event)
    B->>DB: recordResult(outcome, checks, status evidence, anomaly fields); COMMIT
    B-->>W: 200 { univault_outcome } — the same whatever the AI said
```

- A timeout, a refused connection, a 401, a 5xx or an invalid answer is a **Not Scored** result with its reason (§3); the
  verification completes exactly as without the AI.
- The anomaly_scored event is written in a savepoint: if it cannot be written, the error is logged (class name) and the verification
  commits without it. A score the database CHECK would refuse is stored as Not Scored `invalid_response` (never a failed verification).
- **Cost:** the transaction holds the organisation's chain lock (and on PGlite the single connection) while the AI answers: at most
  `AI_SERVICE_TIMEOUT_MS`. The added latency is measured by `perf:e2e` (NFR-07 report §4.4).

## 3. Not Scored reasons

| Reason             | Cause                                                                                                                           | Counts for the breaker |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| `timeout`          | No answer within `AI_SERVICE_TIMEOUT_MS` (300 ms)                                                                               | yes                    |
| `unavailable`      | Connection refused / reset, DNS, a redirect (never followed)                                                                    | yes                    |
| `unauthorized`     | 401 / 403: the two `AI_SERVICE_TOKEN` values differ                                                                             | yes                    |
| `server_error`     | 5xx                                                                                                                             | yes                    |
| `invalid_response` | Not JSON, > 64 KB, a schema violation, `is_anomaly` ≠ `score >= threshold`, another contract version, a value the CHECK refuses | yes                    |
| `invalid_request`  | 400 / 413 / 415 / 422: the service refused OUR request (a parity bug: see §6)                                                   | no                     |
| `circuit_open`     | The breaker is open: answered at once, nothing sent                                                                             | –                      |
| `disabled`         | `AI_SCORING_ENABLED` is false (or URL / token not set)                                                                          | –                      |
| `queue_full`       | Background only: the queue held 1000 events; the oldest waiting one was dropped                                                 | –                      |
| `error`            | Anything else (e.g. the request could not be built); logged by class name                                                       | no                     |

## 4. Circuit breaker

```mermaid
stateDiagram-v2
    [*] --> Closed
    Closed --> Closed: score / invalid_request (count = 0)
    Closed --> Closed: failure (count + 1 < 5)
    Closed --> Open: 5th consecutive failure
    Open --> Open: any call → circuit_open (nothing sent)
    Open --> HalfOpen: 30 s passed (next call)
    HalfOpen --> Closed: the probe scored (or invalid_request)
    HalfOpen --> Open: the probe failed (another 30 s)
    HalfOpen --> HalfOpen: other calls meanwhile → circuit_open
```

| Setting                        | Default | Range           |
| ------------------------------ | ------- | --------------- |
| `AI_SERVICE_TIMEOUT_MS`        | 300     | 50–10 000       |
| `AI_CIRCUIT_FAILURE_THRESHOLD` | 5       | 1–100           |
| `AI_CIRCUIT_OPEN_MS`           | 30 000  | 1 000–600 000   |
| `AI_HEALTH_PROBE_INTERVAL_MS`  | 60 000  | 5 000–3 600 000 |

Background and synchronous calls share one breaker, so failed background scores count too (a verification's `session_created` is
scored in the background: with the service down the circuit opens after about two verifications). The breaker is per backend process. The health probe (`GET /health` of the service, no token) never changes it; only score calls do.

## 5. Background scoring and the hash chain

`session_created` (created in `create()`) and `submission_refused` (in `recordRefusal()`) are handed to `enqueue(eventId)` after
their transaction committed. A worker reads the event, builds its request from the database (the events up to it: later events are
excluded by the order `(occurred_at, chain_key, chain_seq)`), scores it and appends an `anomaly_scored` event in its own transaction.

- **Append-only (Decision 083):** the scored row is never touched. The score is a NEW row at the head of the same chain (organisation,
  or `platform` for a refusal without one), with `prev_hash` = the head's hash and its own `event_hash` over its fields (schema
  version 5). `npm run analytics:verify-chain` verifies chains with scores like any other; a background score lands later in the chain
  than its event, so its position records when the score was known.
- **Never counted:** `anomaly_scored` rows are not verification events: the feature builder ignores them (the `inert` golden proves it),
  the pipeline's `load_real()` drops them, `GET /verifier/events` leaves them out.
- **Bounded:** 4 at a time, 1000 waiting; when full the OLDEST waiting event is dropped and recorded as `queue_full`. A failure is a
  warning with the error's class name; it never reaches a request. `stop()` (shutdown) takes nothing new and waits for the running jobs
  before the database closes.

## 6. Feature parity (Decision 084)

`buildScoreRequest()` must produce exactly the request the dataset pipeline produced for the same event, or the model sees inputs it
was not trained on. The definitions (from `ai-service/pipeline/features_context.py`):

| Feature                                                                 | Definition                                                                                                                      |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| order                                                                   | `(occurred_at, chain_key, chain_seq)` = the export's order; "at or before" includes the event                                   |
| `org_*_1h`                                                              | the organisation's events in (t − 1 h, t]                                                                                       |
| `org_failure_rate_24h`                                                  | rejected / (rejected + verified) in (t − 24 h, t], Python `round(x, 4)` (half to even); 0 when none                             |
| `network_hint_sessions_1h`                                              | distinct sessions (any organisation) with the same hint in (t − 1 h, t] and the same UTC day; null without a hint               |
| `org_seconds_since_last_session`                                        | the organisation's latest `session_created` strictly before the event, floor seconds, capped at 315 360 000; null for the first |
| `hour_of_day`, `day_of_week`                                            | Colombo time (+05:30), 0 = Sunday                                                                                               |
| credential counts, `device_unrecognised`, `org_distinct_credentials_1h` | the stored values of the event (computed when it was written)                                                                   |
| no organisation                                                         | organisation counts 0, rate 0, gap null                                                                                         |

**Proof:** `docs/api/ai-service/golden/*.json` (generated by the pipeline's own code: `npm run ai:golden`) hold five adversarial
sequences and the pipeline's request for every event; `backend/test/ai-features-parity.test.ts` loads them into a database and requires
deep equality; `ai-service/tests/test_pipeline_golden.py` requires the files to be what the pipeline builds today.

**Regenerating the goldens is a deliberate step**, only after a definition was changed on purpose:

```powershell
npm run ai:golden                                        # = cd ai-service; .\.venv\Scripts\python.exe -m pipeline.golden
git diff docs/api/ai-service/golden                      # review every changed number
npm run ai:test                                          # Python side
cd backend; npx vitest run test/ai-features-parity.test.ts   # Node side
```

## 7. Storage and APIs

- `verification_results.anomaly_*` (synchronous scores) and `verification_events` rows of type `anomaly_scored` (every score),
  migration 0028; see `docs/database/database-design.md` and `docs/analytics/verification-events.md`.
- `GET /verifier/sessions/:id/result` returns `anomaly` (`docs/api/verification-sessions-api.md`). No score in the session, status,
  list or events answers (a test checks them).
- `GET /verifier/sessions/history` (Decision 088): each item has `anomalyLabel` (`normal` | `suspicious` | `not_scored`, or `null` without
  a result or for a result from before migration 0028) and the list takes `?anomaly=normal|suspicious|not_scored`. From Decision 089 also
  `anomalyScore` / `anomalyThreshold` (numbers only: no model, reasons or Not Scored reason; a test checks it) and `?sort=anomaly_score`.
  The scope rule is unchanged (an officer: their own sessions).
- `GET /verifier/flagged-events`, `/summary` and `POST /verifier/flagged-events/:id/review` (Decision 089, §11): the events whose latest
  score is suspicious, with their reviews (`flagged_event_reviews`, migration 0030).
- The export carries `event`, `scored_event`, the `anomaly_*` columns (pseudonymised event ids) and, from Decision 089, `review_decision`
  / `review_category` (§11).
- `GET /api/v1/health`: `ai: { status: "ok" | "degraded" | "disabled", modelVersion, circuit }`. `ok` = the last probe answered and
  the circuit is closed. The AI never changes the HTTP status of `/health`.

## 8. Running the backend and the AI service together (development)

```powershell
# once: the same token in both .env files (32-256 printable characters; never commit it)
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
#   ai-service/.env : AI_SERVICE_TOKEN=<token>
#   backend/.env    : AI_SERVICE_TOKEN=<token>   AI_SERVICE_URL=http://127.0.0.1:5001

# terminal 1: the AI service (loopback only)
cd ai-service; .\.venv\Scripts\waitress-serve.exe --host 127.0.0.1 --port 5001 wsgi:app

# terminal 2: the backend (scoring is on in development when URL and token are set)
cd backend; npm run dev
Invoke-RestMethod http://localhost:4000/api/v1/health | Select-Object -ExpandProperty ai
```

Deployment: run the AI service on the same host and keep `AI_SERVICE_URL` on loopback; production refuses plain `http://` to any other
host (the token travels in a header). See `docs/security/ai-service.md`.

## 9. Limitations

- The breaker and the queue are in-process: several backend instances each have their own; a restart loses queued background scores
  (they are not recorded as `queue_full`).
- Background scores are shown to staff on the Flagged activity page only when suspicious (§11); a normal background score is in the
  export only. The verifier portal shows the result's anomaly (§10).
- The reasons are approximate (model-iforest-v1.md §2.8) and the portal shows them as field-level sentences only.
- The synchronous call holds the organisation's chain lock up to the timeout.

## 10. How results are presented (verifier portal, Decision 088)

The verifier portal shows the synchronous score of a verification as an **activity check**
([verifier-portal.md](../frontend/verifier-portal.md) §6.6.1):

| Stored                             | Result page card                                                                                        | History badge / filter    |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------- | ------------------------- |
| `scored`, `normal`                 | Neutral, "Normal activity", "Score 0.21 · flagged above 0.64", model                                    | Normal / Normal           |
| `scored`, `suspicious`             | **Amber**, "Unusual activity — review recommended", score line, model, reasons in words                 | Unusual / Suspicious      |
| `not_scored` + reason              | Grey, "Activity check unavailable", the reason in words, "The verification result above is unaffected." | Not checked / Not checked |
| no anomaly (before migration 0028) | Grey, "Not checked — activity checks were not enabled at the time."                                     | a dash / –                |

- **Below the outcome**, never in or above the banner; red stays the colour of a rejection. The score has two decimals with the threshold and
  is never a percentage (it is not a probability). "What is this?" explains that it is a statistical, advisory signal that can be wrong.
- **Privacy rule for holder-related reasons (Decision 088).** The service names request fields. Fields about the verifier's own
  organisation or this verification (`org_*`, time, template, timings) get specific sentences without numbers. Fields about the **holder**
  (`credential_verifications_1h`, `credential_distinct_verifiers_1h`, any other credential-level count, `network_hint_sessions_1h`,
  `device_unrecognised`, `device_platform`) are shown as ONE generic sentence, "Unusual usage pattern for this credential": a verifier never
  learns, even as a hint, how often or to how many others the holder showed the credential, and never a count or a value (Decisions 063, 071).
  The backend stores and returns field names only; the rule is applied where the words are chosen (`src/anomaly/anomaly-reason-texts.ts`),
  and a test fails when a feature of feature set v1 or a request field has no words.
- **Advisory in the UI too:** the card is parsed on its own (`activityCheckOf()`): a malformed payload is "unavailable", and a property test
  shows the banner, the checks and the shared details unchanged for any payload.

## 11. Human review as feedback labels (Decision 089)

Every suspicious flag can be reviewed by staff on the verifier portal's **Flagged activity** page
([verifier-portal.md](../frontend/verifier-portal.md) §6.7). A review is a **decision** (`legitimate` | `concern`) and a **category** from
a fixed list, never free text:

| Decision     | Categories                                                    | Meaning for the model                                         |
| ------------ | ------------------------------------------------------------- | ------------------------------------------------------------- |
| `legitimate` | `known_busy_period`, `staff_testing`, `system_issue`, `other` | a **false positive** at the threshold (the category says why) |
| `concern`    | `suspected_misuse`, `system_issue`, `other`                   | a **true positive** (or at least a justified flag)            |

- **Stored:** `flagged_event_reviews` (migration 0030), append-only; the latest review of an event counts, earlier ones are kept (a
  changed mind stays visible). The reviewer is a staff id of the organisation (never exported).
- **Exported:** `npm run analytics:export` adds `review_decision` and `review_category` to the row of the REVIEWED event (the
  `session_created`, `verified`, `rejected` or `submission_refused` event the score is of; null on its `anomaly_scored` row and on events
  without a review). Labels only; the data dictionary (`.dictionary.json`, `docs/analytics/verification-events.md`) describes them.

**Real-world false positive rate.** Decision 081 measured the FPR on a synthetic test split. With reviews, real use can be
measured too, per model version and per category:

- the share of `legitimate` among reviewed flags = the **false discovery rate** of flagging (1 − precision); the categories say why
  (e.g. how many flags were staff testing or a known busy period);
- the FPR itself = false flags / all normal events. A **lower bound** over a period is (flags reviewed `legitimate`) / (scored events
  − flags reviewed `concern`): unreviewed flags may be false too.

Caveats: reviews are not a random sample (staff review what they choose), unreviewed flags are unknown, and normal scores are never
reviewed (false negatives stay invisible). A report states the review coverage (reviewed / flagged) next to any rate. Nothing in the
pipeline computes this yet (future work).

**Retraining.** A future `dataset-v3` can read the export's review columns: `legitimate` flags are real normal traffic that the model
found unusual (useful as hard normal examples for training or for choosing the threshold on validation), `concern` flags are real
labelled anomalies (for the evaluation split only; Isolation Forest is trained on normal rows). Any such use is a new dataset version
with its own manifest and a new model version (Decisions 073, 077–080, 081); the test split of dataset v2 stays spent.
