# AI anomaly service: design

**Sprint:** 4 (Wed 9 Dec 2026; model 13 Dec) · **Requirement:** FR-VER-04 (analyse each verification event for anomalous behaviour) · **Decisions:**
068, 069, 070, 075, 076, 077–080 · **Model:** [model-iforest-v1.md](model-iforest-v1.md) · **Contract:** [docs/api/ai-service/README.md](../api/ai-service/README.md) · **Security:**
[docs/security/ai-service.md](../security/ai-service.md) · **Data:** [docs/analytics/verification-events.md](../analytics/verification-events.md)

This task builds the service skeleton, its REST contract and a baseline scorer. **Not in it:** the backend integration (calling the
service from a verification, storing `anomaly_check`, showing a flag to the verifier) and training the Isolation Forest. Both are later
Sprint 4 tasks and plug into what is described here without changing the contract.

## 1. Architecture

```mermaid
flowchart LR
  W["Mobile wallet"] -- "OpenID4VP answer (vp_token)" --> B
  P["Verifier portal"] -- "staff API (JWT)" --> B
  subgraph host["Backend host"]
    B["Node backend (Express)"]
    DB[("PostgreSQL / PGlite<br/>verification_events")]
    A["AI service (Flask + waitress)<br/>127.0.0.1:5001, stateless"]
    B -- "1 check presentation (crypto-core)<br/>2 record event (same transaction)" --> DB
    B -- "3 features: event fields +<br/>windowed counts (SQL)" --> DB
    B -- "4 POST /score<br/>X-UniVault-Service-Token, ≤ 300 ms" --> A
    A -- "score, is_anomaly, reasons" --> B
  end
  B -- "result + anomaly flag (advisory)" --> P
```

Steps 3–4 and the flag are the integration task; today the backend does steps 1–2 only.

| Part         | Owns                                                                                                                   | Never                                                    |
| ------------ | ---------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| Node backend | The verification and its outcome, the events table, **feature computation**, the call, the timeout, storing the result | Lets a score change a cryptographic outcome              |
| AI service   | Validating a feature vector against the contract and scoring it; the model                                             | Reads a database, stores anything, calls out, sees an id |

## 2. Decisions (summary)

| #   | Decision                                                                                                                                                                                                                                                | Why                                                                                                                                                                                                     |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 068 | **Stateless Python scorer; the backend computes the features**; a versioned JSON contract with JSON Schemas as the source of truth                                                                                                                      | One owner of the data and its privacy rules; the service is trivially restartable and testable; features for training and serving come from one definition (the events dataset)                         |
| 069 | **Advisory only, fail open visibly**: a score never overrides a cryptographic result and never auto-rejects; service down or slow (backend timeout ~300 ms) → the verification completes on the cryptographic result with `anomaly_check = unavailable` | Security comes from cryptography (Decisions 043, 066); an anomaly is a statistical hint with false positives, so it flags for a human. Visible, so "no flag" is never mistaken for "checked and normal" |
| 070 | **127.0.0.1 only; shared token (`X-UniVault-Service-Token`, constant-time compare, from `AI_SERVICE_TOKEN`); 16 KB body; no CORS; features are codes, counts and times only; payloads never logged**                                                    | Defence in depth for a loopback service; data minimisation (Decision 062) carried across the service boundary                                                                                           |

| 071 | **Credential activity counts** from a separate table of keyed daily hashes (HMAC, HKDF day key), purged after 24 h; only the two counts reach the event | The `credential_multi_verifier` pattern needs per-credential counts; a credential id in the events would be a permanent linking key |
| 072 | **Unrecognised client = header missing, platform unknown or version not released** (`backend/config/wallet-releases.json`); never device identity | Catches scripted / modified clients without tracking a holder's phone |
| 073 | **The Python pipeline (`ai-service/pipeline/`) is the single source of synthetic data** and builds the dataset (Node generator superseded) | One generator in the model's language; byte-identical, validated, hashed dataset versions |
| 074 | **Episode-based, time-aware splits**; train normal-only by default | No leakage of an episode or session across splits; evaluation on unseen incidents in a later period |

Full text: [decisions.md](../dev-log/decisions.md) (068–074). Dataset: [dataset-v1.md](dataset-v1.md).

## 3. Features (contract 1.2)

The event's own fields (from one `verification_events` row) and recent-history counts. Names and ranges follow the dataset columns
([verification-events.md §3](../analytics/verification-events.md)) so the trained model sees in production what it saw in training.

| Group   | Features                                                                                                                                                                                                                                                                                                                                |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Event   | `event_type`, `template_id`, `template_version`, `credential_type`, `hour_of_day` (Colombo), `day_of_week` (0 = Sunday), `outcome`, `reason_codes`, `status_result`, `status_age_seconds`, `request_fetch_count`, `device_platform`, `fetch_after_create_ms`, `response_after_fetch_ms`, `verification_duration_ms`                     |
| Context | `org_sessions_1h`, `org_failures_1h`, `org_refusals_1h`, `org_failure_rate_24h`, `org_wrong_nonce_1h`, `org_status_stale_1h`, `org_fetch_limit_exceeded_1h`, `org_distinct_network_hints_1h`, `network_hint_sessions_1h`                                                                                                                |
| 1.1     | event `device_unrecognised`; context `credential_verifications_1h`, `credential_distinct_verifiers_1h` (stored by the backend with the event, Decision 071), `org_unrecognised_device_1h`. Required in 1.1 and 1.2 requests, refused in 1.0 ones                                                                                        |
| 1.2     | context `org_distinct_credentials_1h` (distinct credential activity hashes of the organisation, last hour: a count only), `org_seconds_since_last_session` (null = the organisation's first session), both stored with the event (migration 0027, Decision 075). Required in 1.2, refused in 1.0 and 1.1; the service accepts all three |

- **Context features are windowed counts over event rows**, computed offline by the dataset pipeline (`pipeline/features_context.py`,
  point in time: the event itself and its past, never a later event; [dataset-v1.md §3](dataset-v1.md)) and live by the backend (SQL
  over `verification_events` with the `(org_id, occurred_at)` index, integration task; the credential counts already are). A shared
  test vector will check the two agree.
- **Left out on purpose** (contract README §3.1): identifiers and the network hint, `wallet_version`, the NFR-07 timings (null in the
  training data), `org_age_days` / `org_verified` (live-computable but absent from the training data).
- **Added to the task's original list** because a synthetic anomaly pattern needs them: the context counts `org_refusals_1h` (replay
  refusals, probing) and `org_fetch_limit_exceeded_1h` (`fetch_limit_abuse`), and the event fields `event_type`, `template_version`,
  `status_result` and `status_age_seconds` (all dataset columns; without them `stale_status_spike` and fetch-limit events are invisible).

- **Feature set v1** (Decision 076, [features-v1.md](features-v1.md)): the model does not read these raw fields. `features/` turns them
  into 24 numbers (log + learned caps, cyclical hour, Laplace-smoothed failure ratio, one-hot credential family, missing flags) with ONE
  `FeatureTransformer` whose params are JSON. The same transformer builds the training matrices and, loaded at start-up from
  `AI_SERVICE_FEATURE_PARAMS` (default `data/features-v1/transformer-params.json`), the `/score` vector of a request of any supported
  version. A test proves a dataset row and its request give identical vectors.

## 4. Privacy

- **In:** codes, counts, durations, hour and weekday. **Never:** claims or claim names, names, ids (organisation, session, issuer,
  staff, credential), nonce, state, handle, network hint, IP address, User-Agent, token, free text. The schemas forbid unknown fields,
  and `backend/test/ai-service-contract.test.ts` fails if a field named like an identifier appears.
- **Logs:** request id, method, route template, status, duration. Never the body, headers, token or query string; an unmatched path
  is logged as `<unmatched>`; an unexpected error by its class name only. Tested with `caplog` (`tests/test_logging.py`).
- **Errors:** field paths and fixed messages, never a value.
- The service stores nothing; a score is not personal data on its own. What the backend later stores (`anomaly_check`, score, model
  version, reasons) goes through the events allow-list rules of Decision 062 (integration task).

## 5. The scorer

`Scorer` protocol (`app/scoring/__init__.py`): `model_version` + `score(request, features) -> ScoreResult(score, reasons)`; `features`
is the request's feature set v1 vector when a transformer is loaded, else None (`baseline-0` ignores it). `create_app()` takes
any scorer; without one, `load_scorer()` picks it at start-up (Decision 080).

**`iforest-v1` (the scorer in use, `app/scoring/iforest.py`, [model-iforest-v1.md](model-iforest-v1.md)):** an Isolation Forest fitted
on normal events, loaded from `AI_MODEL_DIR` by `model.loader.load_model()` (SHA-256 before `joblib.load`, Decision 079). Score =
`round(clip(−score_samples(x), 0, 1), 4)`; threshold from the model manifest (0.6421, FPR ≤ 1 % on validation, Decision 078); reasons
are approximate robust z-scores reported as request fields. Without a model the service uses the placeholder below and logs a
warning.

**`baseline-0` (placeholder, `app/scoring/baseline.py`)**: transparent weighted rules, no training, deterministic.

```
logit = −4 + Σ weight × strength        strength ∈ [0, 1]
score = 1 / (1 + e^(−logit))            rounded to 4 decimals
```

`ramp(x, a, b)` = 0 at or below `a`, 1 at or above `b`, linear between. Thresholds sit above normal traffic (about 1–6 sessions per
verifier per hour, 12 % rejected) and reach full strength at the size of the generator's anomalies.

| Rule                    | Feature (reason)                | Weight | Strength                                | Pattern                     |
| ----------------------- | ------------------------------- | ------ | --------------------------------------- | --------------------------- |
| `session_burst`         | `org_sessions_1h`               | 6.0    | ramp(15, 30)                            | `burst_sessions`            |
| `failure_burst`         | `org_failures_1h`               | 5.5    | ramp(4, 10)                             | `high_failure_rate`         |
| `failure_rate_24h`      | `org_failure_rate_24h`          | 2.0    | ramp(0.3, 0.6)                          | `high_failure_rate`         |
| `wrong_nonce_burst`     | `org_wrong_nonce_1h`            | 5.0    | ramp(1, 4)                              | `replay_attempts`           |
| `wrong_nonce_event`     | `reason_codes`                  | 1.0    | 1 if `wrong_nonce` in the event's codes | `replay_attempts`           |
| `network_concentration` | `network_hint_sessions_1h`      | 3.0    | ramp(3, 8) (null = 0)                   | `replay_attempts`           |
| `stale_status_burst`    | `org_status_stale_1h`           | 5.0    | ramp(1, 5)                              | `stale_status_spike`        |
| `stale_status_event`    | `status_result`                 | 1.0    | 1 if `stale`                            | `stale_status_spike`        |
| `odd_hour`              | `hour_of_day`                   | 3.0    | 1 for 01–04, 0.5 for 00 and 05          | `odd_hour_activity`         |
| `odd_hour_volume`       | `hour_of_day`                   | 3.0    | odd_hour × ramp(org_sessions_1h, 1, 5)  | `odd_hour_activity`         |
| `fetch_limit_burst`     | `org_fetch_limit_exceeded_1h`   | 5.0    | ramp(2, 7)                              | `fetch_limit_abuse`         |
| `fetch_limit_event`     | `event_type`                    | 1.5    | 1 if `request_fetch_limit_exceeded`     | `fetch_limit_abuse`         |
| `unknown_device`        | `device_platform`               | 1.5    | 1 if `unknown`                          | `fetch_limit_abuse`         |
| `refusal_burst`         | `org_refusals_1h`               | 2.5    | ramp(2, 8)                              | probing                     |
| `many_networks`         | `org_distinct_network_hints_1h` | 1.5    | ramp(20, 40)                            | one verifier, many networks |

Properties (tested in `tests/test_baseline.py`): nothing fires on normal traffic → 0.018; any one fully matched burst rule alone
(weight ≥ 5) → ≥ 0.73, above the default threshold 0.7; a single odd-hour event with no volume → 0.27; each anomaly example of the
contract scores 0.88–0.999. Reasons are summed per feature, given as shares, largest first, ties in rule order, at most 5.

**It is not a model of real behaviour**: weights are hand-set from the generator's parameters, so on the synthetic data it is
optimistic by construction. It is replaced, not tuned.

## 6. Failure behaviour

| Situation                                  | Service answer          | What the backend will do (integration task, Decision 069)                                     |
| ------------------------------------------ | ----------------------- | --------------------------------------------------------------------------------------------- |
| Normal                                     | 200 score               | Store score, model version, reasons; flag for review when `is_anomaly`                        |
| Service down, refused, or > ~300 ms        | none / connection error | Complete on the cryptographic result; `anomaly_check = unavailable`; warning log (no payload) |
| 400 / 401 / 413 / 415                      | error (contract §5)     | A bug or misconfiguration: `unavailable` + error log with the code; never retried in-request  |
| 500                                        | `INTERNAL_ERROR`        | `unavailable`                                                                                 |
| `is_anomaly: true` on a valid presentation | 200                     | Still **accepted**; the result is flagged for the verifier's review                           |

The service itself fails closed on its own inputs (anything outside the contract is a 400) and refuses to start without a valid token
or on a non-loopback host.

## 7. Running and testing

[`ai-service/README.md`](../../ai-service/README.md): PowerShell set-up, `flask --app wsgi run`, `waitress-serve --host 127.0.0.1
--port 5001 wsgi:app`, `python serve.py`, curl / `Invoke-RestMethod` examples, `ruff`, `mypy`, `pytest` (coverage ≥ 90 % enforced);
from the root `npm run ai:test | ai:lint | ai:typecheck`. Contract on the Node side: `cd backend; npx vitest run
test/ai-service-contract.test.ts`.

## 8. Limitations and next steps

- **iforest-v1 replaced baseline-0** (13 Dec) behind the same contract: trained on feature set v1 (dataset v2), normal rows only, tuned
  on validation; the test split is untouched. On validation it does not beat the hand-written rules overall (PR-AUC 0.768 vs 0.791), and
  burst / multi-verifier recall is 0 because of feature set v1's learned caps ([model-iforest-v1.md §6, §8](model-iforest-v1.md)).
- **Feature set v1 limits** ([features-v1.md §9](features-v1.md)): the 24 h failure ratio cannot be smoothed (no counts in the
  contract), and the learned cap of `credential_distinct_verifiers_1h` is 1 (normal-only train), which hides
  `credential_multi_verifier`.
- **Backend integration (13 Dec, Decisions 082–084, [integration.md](integration.md))**: built: the features in the backend (proven
  equal to the pipeline's by golden fixtures), the call with a 300 ms timeout and a circuit breaker, storage as `anomaly_*` fields
  (`scored` | `not_scored` with a fixed reason; the `anomaly_check = unavailable` of this design is `not_scored` with its reason) and
  `anomaly_scored` events. Not built yet: the verifier portal's review flag.
- **Shared token, not mutual TLS**: adequate on one host over loopback; a split deployment needs TLS and per-environment tokens
  (docs/security/ai-service.md §4).
- **Network hints rotate at 00:00 UTC** (Decision 063): `org_distinct_network_hints_1h` and `network_hint_sessions_1h` reset or
  double-count across midnight (05:30 Colombo, outside working hours).
- **Context needs history**: a new organisation has small counts, which the rules read as normal.
