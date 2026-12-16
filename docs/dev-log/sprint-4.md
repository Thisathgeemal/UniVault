# Sprint 4: AI Anomaly Detection and Additional Features

| Item   | Detail                                                                                                  |
| ------ | ------------------------------------------------------------------------------------------------------- |
| Dates  | Mon 7 â€“ Sat 12 Dec 2026                                                                               |
| Goal   | Every verification event is scored for anomalous behaviour (FR-VER-04), advisory and privacy-preserving |
| Review | Sun 13 Dec 2026                                                                                         |

[Back to the dev-log index](README.md)

Sprint 3 follow-up work done in this sprint's dates (7 and 8 Dec: security test suite, end-to-end Employment and KYC / age testing,
NFR-07 measurement, Decision 067) is logged in [sprint-3.md](sprint-3.md).

## Daily log

### Wed 9 Dec (AI anomaly service: skeleton, REST contract 1.0, baseline scorer)

- **Done:** **Decisions 068â€“070:** a stateless Python scorer whose features the backend computes (068); scores are advisory and fail
  open visibly with `anomaly_check = unavailable` (069); 127.0.0.1 only, shared token `X-UniVault-Service-Token` compared in constant
  time, 16 KB, no CORS, codes / counts / times only, payloads never logged (070). **Contract 1.0** (`docs/api/ai-service/`): four JSON
  Schemas (2020-12), README (endpoints, headers, error table, versioning), 52 shared examples (13 valid requests incl. one per synthetic
  anomaly pattern, 24 invalid with one defect each). Features aligned with the dataset columns; left out with reasons: identifiers,
  `wallet_version`, NFR-07 timings, `org_age_days` / `org_verified` (not in the training data). **`ai-service/`:** Flask 3.1.3, pydantic
  2.14.4 (strict, `extra="forbid"`), waitress 3.0.2, Python 3.13.14; `create_app(config, scorer)`, env-only config (refuses to start
  without a token or on a non-loopback host), the backend's error shape, JSON request logs, `GET /health`, `POST /score`, `baseline-0`
  (15 weighted rules, placeholder: normal 0.018, each anomaly pattern 0.88â€“0.999). **Backend:** `test/ai-service-contract.test.ts`
  (Ajv 2020 strict: every example, and the schema's codes = `REASON_CODES` + refusals + wallet errors, event types, outcomes, the
  `credential_type` pattern); `check-secrets.test.ts` covers `ai-service/.env`; `AI_SERVICE_TOKEN` placeholder in `.env.example`.
  Root `npm run ai:test | ai:lint | ai:typecheck`. ai-service **191** tests, **99.78 %** coverage (â‰¥ 90 % enforced); ruff and mypy
  strict clean; backend lint and typecheck clean, contract test **59**, backend **2089** (57 files).
- **Checked by hand:** waitress on `127.0.0.1:5001` only (netstat); health 200; normal 0.018 / replay 0.9992; out-of-range hour â†’ 400
  `event.hour_of_day`; no token â†’ 401; the server's log lines hold id, method, route, status and duration only.
- **Next:** backend integration (feature SQL, the call with a ~300 ms timeout, `anomaly_check`, the verifier's review flag); training
  and evaluating the Isolation Forest on the synthetic data; screenshots.
- **Blockers:** None. (No `py` launcher on the development PC: `python -m venv` used; documented.)
- **Evidence:** `ai-service/tests/`, `backend/test/ai-service-contract.test.ts`; pictures: [s4-ai-service-guide.md](evidence/s4-ai-service-guide.md)
  (to be taken).

### Wed 9 Dec (dataset v1, contract 1.1: credential activity counts, device recognition)

- **Done:** **Decisions 071–074.** **Backend (migration 0026, event schema version 3):** `credential_activity` (HMAC-SHA-256 of
  `<issuerId>|<jti>` with an HKDF day key of the new data key `credential-activity`; written only for identified presentations, in a
  savepoint that fails open; purged after 24 h lazily, at start-up and by the scheduler; never exported or returned) and two counts in the
  event (`credential_verifications_1h`, `credential_distinct_verifiers_1h`, this presentation included; left out of
  `GET /verifier/events`); `device_unrecognised` from `backend/config/wallet-releases.json` (no device identity); `keys:init` makes the
  key; the Node generator marked superseded. `PresentationVerification.credentialRef` is a non-enumerable in-memory property (an existing
  test caught the first version, an enumerable field, leaking the credential id into the serialised result). **Contract 1.1:** four
  fields (required in 1.1, refused in 1.0; both versions accepted, the response echoes the request's), 16 new examples (68 in all), four
  baseline rules, service 0.2.0. **`ai-service/pipeline/`:** export → point-in-time context features → synthetic Sri Lankan traffic and
  anomaly episodes (5 required scenarios + 2 extras) → combine (pseudonyms, ids / hints / hashes dropped, PII deny-list scan) → validate
  (fails the run) → episode-based, time-aware splits → dataset.csv, splits, manifest.json, datasheet.md, validation-report.md;
  `npm run ai:dataset`. Found and fixed while building it: a `dict.setdefault` that regenerated the network-hint pools on every call (slow
  and wasteful of random draws), and pandas 3 turning `None` into `NaN` (object columns throughout).
- **Next:** backend integration (context SQL equal to the pipeline's definitions: shared test vector; the call; `anomaly_check`);
  Isolation Forest training on dataset v1; screenshots.
- **Blockers:** None.
- **Evidence:** [s4-dataset-guide.md](evidence/s4-dataset-guide.md) (to be taken); `ai-service/data/dataset-v1/`.

### Sat 12 Dec (feature engineering: contract 1.2, dataset v2, feature set v1)

- **Done:** **Decisions 075, 076.**
  - **Step 0 (what the 7 planned features need).** Five come from contract 1.1 / dataset v1: frequency, time of day, failure ratio,
    device recognised and credential type. The 24 h failure ratio is a rate without counts, so it cannot be Laplace-smoothed exactly.
    Two need new inputs: distinct holders and time since the last session.
  - **Backend, migration 0027 (event schema version 4).** `org_distinct_credentials_1h` = COUNT DISTINCT of the organisation's
    `credential_activity` hashes in the last hour; only the count leaves the table, as an approximation of distinct holders, never
    holder identity. `org_seconds_since_last_session` is null for the organisation's first session. `orgContextOf()` computes both in
    `recordEvent()` after the chain-head lock. CHECK `verification_events_org_context`, index `credential_activity_org_time`. New
    test `org-context-counts.test.ts`: seconds, first session, other organisations, the cap, window edges, no hash in events or
    exports, the CHECKs.
  - **Contract 1.2.** Two context fields, required in 1.2 and refused in 1.0 and 1.1 (four `allOf` rules). 15 new examples (83 in
    all). Service 0.3.0. `baseline-0` is unchanged.
  - **Dataset v2** (`dataset-v2.yaml`, the same seed). The seconds are recomputed for every row; the distinct count is computed for
    synthetic rows. Real rows from before schema 4 are validated as 1.1. v1 is untouched (a rebuild matches every v1 hash).
  - **`ai-service/features/`.** The registry (24 features), the `FeatureTransformer` (fit on train only; JSON params, never pickle;
    no NaN or inf; clear errors), `serving.py` (any contract version → the same raw columns → the same vector) and
    `python -m features.build`: matrices, labels, params, manifest, and a report with three charts.
  - **Service wiring.** `/score` loads the params (`AI_SERVICE_FEATURE_PARAMS`) and passes the vector to `Scorer.score(request,
features)`. numpy is now a runtime dependency; pandas and matplotlib stay offline.
- **Found and fixed:**
  - Real events exported before schema 4 failed the 1.2 contract check; they are now checked as the 1.1 requests they were.
  - The transformer params recorded the dataset manifest's hash, which changes with `generated_at`; they now record train.csv's hash.
  - The feature build now checks the split hashes before parsing the files.
- **Findings (feature report):**
  - Constant on train: `cred_other`, `log_credential_distinct_verifiers_1h`, two `_missing` flags.
  - No pair has |r| > 0.9.
  - Every required scenario has a strong single feature: burst `log_org_sessions_1h` 0.954 and `log_seconds_since_last` 0.176;
    odd hour `hour_cos` 1.000; failures `failure_ratio_1h` 0.954; device 0.984; fetch 0.920; stale 0.971.
  - **`credential_multi_verifier` is not separated:** the learned cap of distinct verifiers is 1 on normal-only train (TODO: a
    fixed cap in feature set v2).
- **Next:** Isolation Forest on `data/features-v1` (precision / recall per `anomaly_type`); backend integration sending 1.2 requests;
  contract 1.3 with 24 h counts; screenshots.
- **Blockers:** None. (The Jira issue text is not in the repository and the Jira connector was not authorised: the 7 features follow
  the sprint plan's wording, marked (verify) in features-v1.md §2.1.)
- **Evidence:** [s4-features-guide.md](evidence/s4-features-guide.md) (to be taken); `ai-service/data/features-v1/`.

### Sun 13 Dec (Isolation Forest iforest-v1)

- **Done:** **Decisions 077–080.** [model-iforest-v1.md](../ai/model-iforest-v1.md)
  - **Step 0.** X_train 16 697 × 24 (normal only), X_validation 6 966 × 24 (4 886 normal, 2 080 anomalies in 7 scenarios). X_test was
    not read. scikit-learn and joblib were not installed and are now pinned (1.10.0, 1.6.0). Before this change, `/score` always used
    `baseline-0` and ignored the feature vector.
  - **`ai-service/model/`.** `python -m model.train --config model/config/iforest-v1.yaml` runs a 54-point grid, fitted on normal rows
    only (bootstrap off, n_jobs 1). Selection is by PR-AUC on validation, with ties going to the smaller model. The threshold is the
    lowest score with FPR ≤ 1 %. The score is s(x) = `-score_samples`, computed by ONE function. `contamination` only moves
    `offset_`, and its two values gave identical scores.
  - **Guard on the test split.** `model/data.py` refuses any X_test / y_test path. One test records every file opened during training,
    and a static scan checks the code.
  - **Loading.** `models/iforest-v1/` holds model.joblib (574 KB, committed) plus the manifest, training report, model card and
    charts. `load_model()` checks SHA-256 before `joblib.load`, then the sklearn major version, the feature names and the
    transformer-params hash.
  - **Service 0.4.0.** `AI_MODEL_DIR` (default `models/iforest-v1`). A configured model that fails verification stops the service from
    starting. With no model configured, the service uses `baseline-0` and logs a WARNING. `/score` returns the manifest threshold,
    `model_version` iforest-v1 and robust-z reasons (at most 5, request field names).
- **Results (validation):**
  - Chosen settings: 100 trees, 512 samples, 0.6 features. PR-AUC 0.7677, ROC-AUC 0.8688.
  - Threshold 0.6421: recall 0.198, precision 0.895, FPR 0.0098.
  - Recall per scenario: device 0.44, stale 0.45, failures 0.24, fetch 0.16, odd hour 0.12, burst 0, multi-verifier 0.
  - `baseline-0` on the same rows: PR-AUC 0.7907, recall at the same FPR rule 0.173.
  - Latency of `/score` in process (1 000 calls): p50 4.5 ms, p95 12.0 ms.
- **Finding:** the learned caps of feature set v1 (train p99.5) saturate the burst features. 91.6 % of burst rows sit at the train
  maximum of `log_org_sessions_1h`. The cap of 1 on distinct verifiers hides `credential_multi_verifier` in the same way. TODO:
  feature set v2 with fixed caps, then iforest-v2.
- **Found and fixed:**
  - Reasons were dominated by `_missing` flags and the credential type. These are now excluded.
  - Float-noise standard deviations on constant columns rounded to scale 0. Fixed with `SCALE_EPSILON`.
  - When no threshold met the FPR target, training raised an error. It now uses max + 0.0001, documented and tested.
- **Next:** feature set v2 (fixed caps), iforest-v2; backend integration; contract 1.3 (24 h counts); screenshots.
- **Blockers:** None.
- **Evidence:** [s4-model-guide.md](evidence/s4-model-guide.md) (to be taken); `ai-service/models/iforest-v1/`.

### Sun 13 Dec (one-time test evaluation of iforest-v1, stress set)

- **Done:** **Decision 081.** [evaluation.md](../ai/evaluation.md), [evaluation-report.md](../thesis/ai-evaluation/evaluation-report.md)
  - **Step 0.** Test split: 7 434 rows (5 411 normal, 2 023 anomalous, 31 episodes), all synthetic (the 2 real rows are in train). X_test,
    y_test and dataset v2's test.csv match the features manifest. Threshold 0.6421, model sha256 70d51747…85fa. Jupyter, nbconvert and
    papermill were not installed; ipykernel, nbclient, nbconvert and nbformat are now pinned in requirements-dev.txt (papermill not needed).
  - **`ai-service/evaluation/`.** Hash-verified inputs (mismatch = stop), the model only through `load_model()`, a `FrozenModel` with no fit
    and no threshold change, a fingerprint before and after, validation scores = the manifest hash. Wilson and episode-aware bootstrap
    intervals (2 000 resamples, seed 20261213), McNemar exact, per scenario / source / intensity, episode-level detection and time to
    detection, sensitivity from validation thresholds (descriptive), top false positives and negatives with approximate reasons.
  - **Stress set `data/stress-v1/`.** `pipeline/stress.py` + `config/stress-v1.yaml`: new seed and period (crosses a month end), a telco
    profile not in training, 09:00–18:00 with a 10:00–11:30 rush, month-end × 1.9, intensities 0.35 / 0.5 / 0.75 / 1.0; saved transformer
    params; 35 687 rows, 48 episodes; deterministic. `model/data.py` refuses it like the test split.
  - **Outputs.** `docs/thesis/ai-evaluation/`: fig-ai-01…10 (PNG 300 dpi + SVG), tab-ai-01…08 (CSV + MD), evaluation-report.md with a draft
    results paragraph, results.json, run-metadata.json, the notebook's HTML. `notebooks/ai-evaluation.ipynb` (11 sections, calculations
    only from evaluation/*). A generated evaluation section in the model card.
- **Results (test):**
  - **FPR 0.0098 [0.0075, 0.0128]** (53 / 5 411), within the 1 % budget. Detection rate 0.138 [0.124, 0.154] (episode bootstrap
    [0.081, 0.206]); precision 0.840; PR-AUC 0.720; ROC-AUC 0.867.
  - Episodes 20 / 31 detected; median 18.9 minutes to the first flag.
  - baseline-0 (0.9976): FPR 0.0094, DR 0.164, 14 / 31 episodes; McNemar p = 0.0048 (baseline-0 better).
  - Stress: FPR 0.0051, DR 0.107, 23 / 48 episodes (3, 3, 8, 9 of 12 by intensity). Real-data FPR not estimable.
- **Finding:** 44 of the 53 false positives are at an organisation with an anomaly episode in the previous hour (FPR 0.063 vs 0.0019):
  the org-level one-hour context features spill over. Burst, multi-verifier and fetch-limit stay near zero (feature set v1's caps).
- **Found and fixed:**
  - Importing `model.loader` before `app` raised a circular import. `evaluation/__init__.py` imports `app` first.
  - `read_split` now shares `parse_split()` with the stress build. Rebuilding dataset v2 and features-v1 gives identical manifests.
  - Wilson edges came out as 0.9999999… because of float noise. They are now set exactly.
- **Next:** feature set v2 (fixed caps, context per credential rather than per organisation), iforest-v2 on a new dataset version with its
  own test split; screenshots.
- **Blockers:** None.
- **Evidence:** [s4-evaluation-guide.md](evidence/s4-evaluation-guide.md) (to be taken); `docs/thesis/ai-evaluation/`.

### Sun 13 Dec (AI integration: the backend scores verifications)

- **Done:** **Decisions 082 (synchronous and background scoring, advisory, Not Scored reasons, circuit breaker), 083 (storage: migration
  0028, `anomaly_scored` events, schema version 5), 084 (feature parity through golden fixtures).** [integration.md](../ai/integration.md)
  - **Step 0.** `receiveResponse` checked the presentation outside the transaction, then one `withSession` transaction (activity savepoint,
    transition + event, `recordResult`). Only part of the context features was computed in the backend; no HTTP client convention; the
    config read `AI_SERVICE_URL` (default localhost:5001) and a 1 500 ms timeout but no token; `/health` had no AI block.
  - **`ai-client.ts`.** fetch with keep-alive, AbortController (300 ms), `X-UniVault-Service-Token`, the answer checked against the shared
    JSON Schema, failures → Not Scored reasons (timeout, unavailable, unauthorized, invalid_request, invalid_response, server_error,
    circuit_open, disabled, queue_full, error); one breaker for sync + background calls (5 failures → open 30 s → one half-open probe;
    invalid_request does not count); counters for `/health`; never logs the token, request or answer (a test captures the logs).
  - **`ai-features.ts`.** The score request of a stored event with the pipeline's definitions (order, (t−1h, t] windows, half-to-even
    rounding, Colombo clock, `anomaly_scored` inert). `pipeline/golden.py` → `docs/api/ai-service/golden/` (5 sequences, `npm run ai:golden`);
    `backend/test/ai-features-parity.test.ts` (6) and `ai-service/tests/test_pipeline_golden.py` (5) both pass.
  - **`anomaly-scoring.ts`.** verified / rejected scored in the final transaction AFTER the transition (outcome and `univault_outcome`
    already fixed); session_created / submission_refused queued after the commit (4 at a time, 1 000 waiting, oldest dropped as queue_full);
    a score that the CHECK would refuse is stored as invalid_response, never fails a verification. `/health` `ai: { status, modelVersion, circuit }`,
    probed at start-up and every 60 s, never blocking.
  - **Migration 0028.** Ten `anomaly_*` columns on `verification_results` and `verification_events` (+ `scored_event_id`), CHECKs, event type
    `anomaly_scored` (append-only, same chain). Score only in `GET /verifier/sessions/:id/result` and the export.
  - **Evidence and perf.** `scripts/evidence/s4-ai-integration-demo.mjs` (`npm run evidence:ai-integration`); `perf:e2e` records the stored
    anomaly status and latency; the NFR-07 report has §4.4 (added latency).
- **Results:**
  - Demo (throwaway backend :4300 + waitress :5001, iforest-v1): AI up, 5 / 5 accepted and normal 0.6349 (threshold 0.6421), AI 6–18 ms;
    AI stopped, 8 / 8 accepted, 2 × unavailable then 6 × circuit_open (0–1 ms), `/health` ai degraded / open. `analytics:verify-chain`:
    both chains OK with 116 `anomaly_scored` events.
  - NFR-07, employment, 30 runs each: AI call p50 8.0 ms, p95 15.0 ms; P5 handling AI on 46.8 / 76.8 ms, AI off 27.6 / 47.5 ms; **added
    p50 19.2 ms, p95 29.3 ms** (the AI call plus building the request and writing the `anomaly_scored` row). 30 / 30 accepted both ways.
- **Found and fixed:**
  - The demo's "normal" verification scored suspicious: no `UniVault-Wallet` header → `device_unrecognised`. The demo now sends the released
    Android header. `perf:e2e`'s programmatic wallet still sends none, so its 30 runs scored suspicious (same latency).
  - Background failures count towards the shared breaker, so the circuit opened after 2 verifications in the demo, not 5 (docs corrected).
  - The start-up log line had the full AI URL; it now has the host only.
- **Next:** the portal flag on the result page; feature set v2 (burst plateau); screenshots.
- **Blockers:** None.
- **Evidence:** [s4-ai-integration-guide.md](evidence/s4-ai-integration-guide.md) (11 screenshots, to be taken).

### Sun 13 Dec (lost-device recovery, FR-WAL-04)

- **Done:** **Decisions 085 (issuer-assisted recovery, four eyes, self-service only as future work), 086 (deactivated holder keys refused
  everywhere, reason `holder_key_deactivated`), 087 (`device_lost` told to the key holder and the issuer only).** Migration 0029.
  [device-recovery.md](../security/device-recovery.md), [recovery-cases-api.md](../api/recovery-cases-api.md)
  - **Step 0.** Each credential has its own holder key (`cnf.jwk`; `holder_key_thumbprint`, RFC 7638, stored on the record). Revoke and
    reissue are admin actions with a fixed reason list and `replaced_by` links. A status subscription is proven with the holder key
    (subscription-proof). The presentation check had no notion of a deactivated key, and the only audit was the credential events.
  - **API.** `/api/v1/recovery-cases`: create (201), list (status filter, cursor), get (no personal data), approve (an admin who is not
    the opener; ONE transaction: deactivate the keys, revoke `device_lost`, new pending credentials, offers returned once), refresh-offer,
    cancel, events; lazy expiry; redeeming the last replacement completes the case. Rate limited.
  - **Enforcement.** Presentation: the sub-check `holder_key_active` is appended to holder_binding (asked only when the status is not
    revoked / superseded, so verifiers see `credential_revoked`). Status channel: `subscribed.deactivated`. Issuance: the credential
    endpoint refuses a deactivated key. Wallet: "Deactivated — this device was reported lost" (EN + SI), never offered for sharing.
  - **Audit.** `recovery_case_events` (append-only, in written order): case_opened, approval_refused, case_approved, keys_deactivated,
    credentials_revoked, offers_created, offer_refreshed, replacement_redeemed, case_completed, case_cancelled, case_expired. The reference text is never logged.
  - **Evidence.** `scripts/evidence/s4-device-recovery-demo.mjs` (`npm run evidence:device-recovery`); SEC-RECOVERY-01 (L2, L3).
- **Found and fixed:**
  - At first a revoked credential showed `holder_key_deactivated` as its main reason, which told every verifier "device lost". The key
    check is now asked only when the status is not final.
  - Audit events with uuid ids came back in random order; the id is now an identity column.
  - The verifier portal's sub-check parity test already failed at HEAD (a spread in crypto-core); the test now resolves the spread.
- **Next:** issuer-portal recovery screens (cases are API-only); screenshots; Sinhala review of the new strings.
- **Blockers:** None.
- **Evidence:** [s4-device-recovery-guide.md](evidence/s4-device-recovery-guide.md) (10 screenshots, to be taken).

### Mon 14 Dec (carry-over: AI risk badges in the verifier portal)

- **Done:** **Decision 088 (an anomaly is an advisory amber activity check below the outcome; holder reasons stay generic).**
  [verifier-portal.md](../frontend/verifier-portal.md) §6.6.1, [integration.md](../ai/integration.md) §10
  - **Step 0.** The result API already returned `anomaly` (`status`, `label`, `score`, `threshold`, `modelVersion`, `contractVersion`,
    `reasons` (request field names), `notScoredReason`, `latencyMs`, `scoredAt`; `null` before migration 0028): camelCase in one object,
    not flat `anomaly_*` columns. The history list exposed nothing of it (a test said so). The result page was banner → What failed
    (rejected) → checks → shared details → Back. iforest-v1's reasons are request fields (a feature reported as its `sources[0]`, missing
    flags and the known credential families never); baseline-0 can name any request field.
  - **Backend.** History items carry `anomalyLabel` (`normal` | `suspicious` | `not_scored` | `null`), `?anomaly=` filters (one value,
    combines with the others and the cursor); label only, scope unchanged; tests for each label, the filter, an officer's scope, other
    organisations, paging, 400s, no score leak. The seed history has five synthetic activity checks (and their `anomaly_scored` events).
  - **Portal.** `src/anomaly/`: `activityCheckOf()` (any payload; malformed → unavailable), `ActivityCheckCard` (four states, score
    "0.81 · flagged above 0.64", model, reasons, "What is this?"), `ActivityCheckCompact` (history detail, label only, looked up by
    reference so no claim is loaded), `ActivityBadge` (history column); `anomaly-reason-texts.ts` (25 verifier-side fields, the holder
    list and the generic words); the Activity filter in the URL (`activity`). EN + SI.
  - **Tests.** Property test: banner, What failed, checks and shared details byte-identical for 8 anomaly payloads × accepted / rejected.
    Reason coverage reads `docs/ai/features-v1.md`, `ai-service/features/registry.py` and the score request schema.
    `e2e/activity-check.spec.ts` (3) on the seeded states (the e2e backend runs without the AI service: scoring disabled).
- **Found and fixed:** the design system said "anomalies use the revoked colours": replaced by amber for the advisory signal (Decision
  088). `aria-label` on a plain `span` / `p` is prohibited in ARIA 1.2: the badge's context is an sr-only "Activity check:" instead.
- **Next:** screenshots; Sinhala review of the `activity` section.
- **Blockers:** None.
- **Evidence:** [s4-risk-badges-guide.md](evidence/s4-risk-badges-guide.md) (9 screenshots, to be taken).

### Mon 14 Dec (flagged activity: score and sort in history, event-level review)

- **Done:** **Decision 089 (flagged activity is an event-level review list with fixed review decisions and categories).**
  [verifier-portal.md](../frontend/verifier-portal.md) §6.5 and §6.7, [verifier-api.md](../api/verifier-api.md) §6b,
  [integration.md](../ai/integration.md) §11, migration 0030.
  - **Step 0.** Synchronous scores (`verified` / `rejected`) are stored twice: on `verification_results.anomaly_*` and as an appended
    `anomaly_scored` event; background scores (`session_created`, `submission_refused`) ONLY as the `anomaly_scored` event, linked by
    `scored_event_id` in the same chain. The latest result of an event = its `anomaly_scored` row with the highest `chain_seq`. The
    history list returned the label only; `GET /verifier/events` (admin) has no anomaly data at all.
  - **Backend.** History items carry `anomalyScore` / `anomalyThreshold` (only when scored) and `?sort=anomaly_score` (score
    descending, unscored last, keyset cursor `{v,k:'s',s,i}` with the id as tie-break). New `flagged-events.ts`: `GET
/verifier/flagged-events` (latest score suspicious; `from`, `to`, `type`, `review`, cursor; admin org-wide, officer only events of
    sessions they started), `/summary` (`newCount`), `POST /:eventId/review` (decision + category, the category must belong to the
    decision; 404 outside the scope; an info log line with ids and codes). Migration 0030: append-only `flagged_event_reviews` (no FK on
    `event_id`, so the event purge still works). The export has `review_decision` / `review_category` (labels only).
  - **Seed.** Lanka Talent Bridge gets a burst of five `session_created` flags (sessions 031–035, 22:10–22:14), a flagged
    `submission_refused` (036) and reviews (one flag reviewed twice: legitimate, then concern), consistent with the CHECKs and the chain.
  - **Portal.** History: Score column ("0.81", tooltip "Flagged above 0.62", "—" when not scored) and a Sort select (`?sort=score`).
    New page **Flagged activity** (`/flagged`): filters in the URL, table + cards, event words, score + threshold, reason words, neutral
    review badges, a detail dialog with the review form and a link to the session; the menu shows a count of New flags (portal-ui
    `Sidebar` badge, portal-core `useSidebarBadges`). EN + SI.
  - **Tests.** Backend `flagged-events.test.ts` (23: what is flagged, scope, filters, paging, reviews, append-only at the DB level,
    summary, export columns, no network hint or credential activity), score sort in `verification-history.test.ts`; portal
    `flagged.test.tsx` (27); `e2e/flagged-activity.spec.ts` (3).
- **Found and fixed:** a drizzle `alias()` inside a raw `sql` subquery renders as the bare alias name (`FROM "later_score"`): the
  subquery names its table explicitly. A badge as two inline spans ran the label and the count together in the link's name: the link has
  an `aria-label` and the pill is hidden. With the `New` filter a saved review removed the row and emptied the dialog: the dialog keeps the event it
  opened with.
- **Next:** screenshots; Sinhala review of the `flagged` section and the new `activity` keys.
- **Blockers:** None.
- **Evidence:** [s4-flagged-guide.md](evidence/s4-flagged-guide.md) (11 screenshots, to be taken).

### Mon 14 Dec (wallet verification history v2: every attempt, verifier snapshot, holder controls, retention)

- **Done:** **Decision 090 (wallet history records names only, a verifier snapshot and every attempt, with a holder-chosen
  retention).** [mobile-wallet.md](../frontend/mobile-wallet.md) §31.4, [wallet-history.md](../security/wallet-history.md).
  - **Step 0.** History v1 (`ShareRecord`: verifier name, time, credential types, claim names, result) lived in the encrypted vault
    index (`shares`, at most 200; vault key in the secure store). Only share attempts were recorded; Decline, a cancelled or failed
    confirmation and leaving were not; a lock while sending lost the entry. "Names only" was a regex on claim names in `recordShare()`.
  - **Entry v2** (`src/history/entry.ts`): kind, outcome, not-sent reason, verifier snapshot (names, legal name, domain, verified
    status), template id / version, credential type and issuer, shared and withheld optional claim names, session reference. The vault
    enforces an allow-list and a deny-list (tokens, JWTs, keys, e-mail, NIC, phone numbers); the index parser too. v1 entries migrate on
    read ("Not recorded" for what v1 did not keep).
  - **Attempt points** (`pending-request.ts`, request screen): Decline, cancelled / failed confirmation, expired request, credential no
    longer usable, no connection, lock (`app_locked`), the share and its outcome. A lock defers the entry to the next unlock.
  - **Screens.** History list (search, result and credential chips, days, badges, empty and no-match states), detail (snapshot,
    purpose, issuer, time +05:30, shared / not shared, explanation, reason, View credential, Delete entry), Settings → History
    (retention 3 / 6 / **12 months default** / keep forever, Clear all with an in-app dialog; purge at every unlock). EN + SI.
  - **Tests.** `history-record.test.ts`, `history-vault.test.ts`, `history-ui.test.tsx` (new), the attempt points in
    `verification-request-ui.test.tsx` and `share.test.ts`. Wallet suite and coverage in the evidence guide.
- **Found and fixed:** `test/setup.ts` imported `pending-request` at module load, which bound the real crypto-core before a test file's
  `jest.mock` of `createPresentation` applied: it is now required lazily in `beforeEach`. Spying on and restoring the secure-store mock
  broke the global store (same rule as AsyncStorage): only `mockRejectedValueOnce`.
- **Next:** screenshots; Sinhala review of `history.*` and `historySettings.*`; a session reference in the request object (backend).
- **Blockers:** None.
- **Evidence:** [s4-wallet-history-guide.md](evidence/s4-wallet-history-guide.md) (12 screenshots, to be taken).

### Mon 14 Dec (wallet lost-device recovery, recovery request mailbox, portal recovery cases; FR-WAL-04 holder side)

- **Done:** **Decision 091 (pseudonymous recovery requests deliver recovery offers to the new phone),** migration **0031**.
  [device-recovery.md](../security/device-recovery.md) §10, [recovery-requests-api.md](../api/recovery-requests-api.md),
  [mobile-wallet.md](../frontend/mobile-wallet.md) §33, [issuer-portal.md](../frontend/issuer-portal.md) §15.
  - **Step 0.** Approval returned the offers once to staff (hashes stored, 300 s, refresh by an admin after expiry); the wallet redeemed
    offers only through the receive screen's single session; the portal had no recovery UI; proof of possession existed as the
    issuance DPoP verifier (POST only) with the `issuance_dpop_proofs` replay table.
  - **Backend.** `recovery_requests` (code RQ-XXXX-XXXX with a Luhn mod 32 check character, public JWK, 7 days, no identity data),
    `recovery_case_requests`, `recovery_request_offers` (sealed with the data key `recovery-mailbox`), `recovery_request_events`
    (append-only). `POST /wallet/recovery-requests`, signed `GET /:id` and `POST /:id/cancel` (DPoP-style proof, replay-protected,
    401 / identical 404), per-IP rate limit; `recoveryRequestCode` on `POST /recovery-cases`; approval and refresh attach the sealed
    offers; a poll mints a fresh offer when the attached one expired; expiry by the purge scheduler. `verifyDpopProof()` takes the
    method; `createOfferWithin()` an `OfferCreator`. The code and the reference rule are shared in `@univault/claims-validation`.
  - **Wallet.** Onboarding "Restoring after losing a phone?" and Settings → "Recover credentials from a lost phone": explanation, PIN,
    code (large, spoken per character, Copy, QR), waiting list with pull to refresh and a check on open, Restore with ONE PIN through
    the normal receive path (a new key per credential), per-credential failure + Try again, confirmation with the old key's switch-off
    time, Cancel, expired state, History `kind: recovery`. Request key purpose `recovery`, deleted when the request ends.
  - **Portal.** Recovery cases (menu for officers and admins): list + status filter, Open case (credential search, method, reference
    without personal data, the code checked by its check character), case page (four-eyes explained, approve / cancel dialogs, offers
    once with the note that the request receives them, refresh).
  - **Tests.** Backend `recovery-requests.test.ts` (28); wallet `lost-phone-recovery.test.ts` (19) and `lost-phone-recovery-ui.test.tsx`
    (11); portal `recovery-cases.test.tsx` (13); claims-validation `recovery-code.test.ts` (23). Suite totals in the evidence guide.
- **Found and fixed:** the expiry of a request inside the poll's transaction was rolled back by the 404 it caused: expiry now runs in
  its own transaction first. A PowerShell `Set-Content` re-encoded a UTF-8 test file (mojibake): files are written with UTF-8 tools only.
- **Next:** screenshots on a real phone; Sinhala review of `recovery.*` (wallet and portal); an e2e spec for the portal page.
- **Blockers:** None.
- **Evidence:** [s4-wallet-recovery-guide.md](evidence/s4-wallet-recovery-guide.md) (12 screenshots, to be taken).

### Tue 15 Dec (wallet English / Sinhala: audit, enforcement, formatting, review package; NFR-02)

- **Done:** **Decision 092 (i18next with a lint rule, CLDR Sinhala dates and a reviewer round trip).**
  [mobile-wallet.md](../frontend/mobile-wallet.md) §34, [docs/i18n/](../i18n/review-guide.md), [docs/licences/](../licences/README.md).
  - **Step 0 (audit).** i18next 27.2.7 + react-i18next 18.0.3 + expo-localization; language restored under the splash (saved →
    phone `si*` → English); 941 keys in each file, no missing, empty or placeholder mismatches, 44 plural keys; backend errors already
    mapped to fixed reasons; no `Alert`. Gaps: 8 literal labels (benchmark compatibility report), Sinhala dates from ICU's `si-LK`
    (traditional month abbreviations) and English from month-first `en-LK`-like data, plurals depending on Hermes'
    `Intl.PluralRules`, iOS permission texts English only, no spoken-language hint, no review round trip.
  - **Enforcement.** ESLint rule `univault/no-literal-ui-string` (`wallet/lint/`, error; allow-list: locales, benchmark texts,
    fixtures); the 8 violations fixed (`Check.label` → `reportName`, the screen already used `t()`).
  - **Formatting.** `src/lib/format.ts`: en-GB ("30 Nov 2026, 12:00"), Sinhala from CLDR month names ("2026 නොවැම්බර් 30, 12.00"),
    ISO fallback. `Intl.PluralRules` stand-in only when missing (Sinhala one = 0 and 1).
  - **Native texts and accessibility.** `nativePrompts.cameraPermission` / `faceIdPermission` (en, si) → `app.config.ts` `locales`
    (iOS, the phone's language); biometric prompt text from `t()` (test); `AppText` `accessibilityLanguage` si-LK / en-LK.
  - **Pseudo-locale** `en-XA` (dev only, Settings → Language, not saved). **Keys:** 944 (+3: `language.pseudo`, two `nativePrompts`).
  - **Review package.** `npm run i18n:export-review` → `docs/i18n/review/wallet-strings.csv` + `.xlsx` (944 rows, 47 screens, 148
    length hints); `npm run i18n:import-review` (placeholders kept, markers cleared, refused rows by line, dry run);
    [glossary.md](../i18n/glossary.md), [review-guide.md](../i18n/review-guide.md).
  - **Tests.** Wallet `i18n-rules.test.tsx` (new), `biometrics.test.tsx` (Sinhala prompt); root `npm run test:i18n` (11). Totals in
    Testing evidence.
- **Found and fixed:** Python on Windows wrote CRLF into ten edited files, which broke the `si.ts` header check: converted back to LF
  (`.gitattributes` is LF); later edits written with node or `newline=''`.
- **Next:** native-speaker review (send the sheet); screenshots on a phone, incl. the pseudo-locale for clipping and Hermes' Intl
  output; glossary choices flagged for the reviewer (සැකසුම් / සැකසීම්, රහස්‍යතාව / පෞද්ගලිකත්වය).
- **Blockers:** None.
- **Evidence:** [s4-i18n-guide.md](evidence/s4-i18n-guide.md) (12 screenshots, to be taken).

### Tue 15 Dec (issuer portal: recovery reissuance workflow; FR-WAL-04, FR-ISS-03)

- **Done:** **Decision 093 (recovery reissuance: revoke at approval, link to the replacement, no device view, corrections by name),**
  migration **0032**. [device-recovery.md](../security/device-recovery.md) §11, [recovery-cases-api.md](../api/recovery-cases-api.md),
  [issuer-portal.md](../frontend/issuer-portal.md) §15.
  - **Step 0.** Already there: the list with a status filter, opening a case from a credential, the case page (summary, old → new ids,
    offer status, offers shown once, four-eyes approve, refresh, cancel) and the events API. Missing: queues and counts, a holder search
    and summary, per-credential tracking (fingerprint, replaced-by), a timeline, corrections and an export.
  - **Backend.** `GET /recovery-cases?queue=&q=` with `counts` (awaiting approval = opened, waiting for holder = approved, completed,
    closed = cancelled + expired); `holders` summary in case answers (name, reference, record type, ID number's last 4 cut in SQL);
    per credential `oldStatus`, `revokedAt`, `offerState`, `replacement { status, issuedAt, keyFingerprint }` (8 characters of the new
    key's thumbprint), `replacedBy` (only once collected); `GET /recovery-cases/holders/:holderId/credentials` (candidates);
    `GET /:caseId/credentials/:credentialId/claims` (admin, opened, `no-store`); approve with `corrections` (schema fields only,
    422 `CORRECTION_INVALID` rolls back the whole approval; audit `details_corrected` with names only); `GET /recovery-cases/export`
    (admin CSV, no claims, names, references or codes; ≤ 366 days, `EXPORT_TOO_LARGE`).
  - **Portal.** Queue tabs with counts, a holder search and Load more (cursor); opening a case starts from the holder (recoverable
    credentials pre-selected, the no-device note); the case page has a holder card (masked ID), per-credential tracking, Update details
    (`CorrectionsEditor`, schema-driven, validated by the shared validators), a timeline and the admin export dialog. en + si (88 new or
    changed keys, [issuer-portal-recovery-si.md](../i18n/review/issuer-portal-recovery-si.md)).
  - **Tests.** Backend `recovery-workflow.test.ts` (14, new), `recovery-cases.test.ts`; portal `recovery-cases.test.tsx` (40),
    `recovery-helpers.test.ts` (13); e2e `recovery.spec.ts`: officer opens, admin corrects Designation and approves, the test wallet
    collects with a new key, fingerprint and replaced-by shown, the old credential rejected (`credential_revoked`) and the new one accepted
    by a verifier.
- **Found and fixed:** `e2e/credentials.spec.ts` signed in at `/`, which shows the public front page since the landing page (UN-94/95):
  it now signs in on `/login`. The export dialog had a form that Enter could never submit: now a plain group with the button.
- **Next:** native-speaker review of the new `recovery.*` keys; the screenshots of [s4-reissue-guide.md](evidence/s4-reissue-guide.md);
  portal-core coverage below its thresholds since the settings page and landing redirect (not from this change).
- **Blockers:** None.
- **Evidence:** [s4-reissue-guide.md](evidence/s4-reissue-guide.md) (11 screenshots; the e2e spec takes them with `REISSUE_SCREENSHOTS`).

### Wed 16 Dec (issuer portal English / Sinhala: shared portal i18n, staff preference, Sinhala data entry; NFR-02)

- **Done:** **Decision 094 (one bilingual stack in portal-core, the staff profile keeps the language, free text under the name rule),**
  migration **0033**. [portal-i18n.md](../i18n/portal-i18n.md), [issuer-portal.md](../frontend/issuer-portal.md) §16,
  [issuer-staff-authentication.md](../security/issuer-staff-authentication.md) §2, [credential-schemas.md](../schemas/credential-schemas.md).
  - **Step 0 (audit).** Already there: `setupPortalI18n` + `mergeMessages` (shared + own texts), saved language, `<html lang>`, a switcher
    and Settings radios, Colombo dates with Sinhala words, Intl numbers, Noto Sans Sinhala self-hosted, API errors mapped to codes, claim
    labels from the locale files (tested against the schemas), parity / script / placeholder tests. Gaps: no lint for literal text in the
    portals (scan: 0 real violations, 24 false positives), no browser-language start, no staff profile preference, holder free text with no
    script rule (mixed Latin + Cyrillic accepted), the portals' texts outside the review package.
  - **Shared pieces.** portal-core: `browserLanguage()`, `portalI18nOptions()` (pseudo-locale `en-XA`, missing-key warning, dev only),
    `intlLocale()` (si-LK / en-LK → en-GB), `COLOMBO_UTC_OFFSET` + `{ offset: true }`, `saveLanguagePreference()`, the profile preference in
    `PortalProvider` (`languagePreference`, `languageSave`), Settings saved / failed notices; portal-ui `LanguageSelect`; `html:lang(si)`
    font rule in both portals. Verifier portal: the same helpers and font rule, behaviour unchanged (no profile preference yet).
  - **Backend.** `organisation_staff.preferred_language` (0033), `preferredLanguage` in the session, `PATCH /auth/me` (strict body).
    `scriptIssues()` (claims-validation) over `x-univault.scriptCheckedFields` in both schemas, in `credential-schemas.ts` and the portal.
  - **Lint.** `univault/no-literal-ui-string` on the four portal packages (also `alt` / `aria-*`); 0 violations to fix, 2 reviewed inline
    exceptions. **Keys:** portal-core 75 (+4), issuer portal 919 (+1), en = si.
  - **Review package.** `i18n:export-review` writes `portal-core-strings` (75 rows, 11 screens) and `issuer-portal-strings` (919, 16)
    beside the wallet's; `i18n:import-review -- --app <name>`; glossary terms for the portals; [portal-i18n-si.md](../i18n/review/portal-i18n-si.md).
  - **Round trip.** `backend/test/sinhala-round-trip.test.ts`: a Sinhala name and designation (with ZWJ) registered, issued as SD-JWT
    disclosures byte for byte, presented and verified (`disclosedClaims` equal), never logged; mixed scripts refused, ASCII fields strict.
    Wallet `claim-view.test.ts` and verifier `result.test.tsx` show the same text exactly.
  - **Tests.** portal-core `language.test.tsx` (17), `landing.test.tsx` (3); portal-ui `language-select.test.tsx` (2); issuer portal: every
    screen in Sinhala, backend text never shown, profile saved / failed / applied, Sinhala data entry and label fallback; claims-validation
    `script-issues.test.ts`; backend auth preference (4) and round trip (8); e2e `issuer-portal/e2e/sinhala.spec.ts`.
- **Found and fixed:** the e2e "Sinhala dates" test now saved Sinhala to the admin's profile and the following English specs signed in
  in Sinhala: `issuer-admin.spec.ts` and `sinhala.spec.ts` reset the profile in `afterAll`. portal-core coverage (short since the landing
  work) back above its thresholds; verifier function coverage (landing page, 98.95 %) back to 99.47 %; three recovery files from 15 Dec
  were missing from portal-ui's status-colour allow-list (error texts in the revoked colours).
- **Next:** native-speaker review of the new keys and the two portal sheets; the verifier portal's profile preference and review sheet;
  the screenshots of the evidence guide.
- **Blockers:** None.
- **Evidence:** [s4-issuer-i18n-guide.md](evidence/s4-issuer-i18n-guide.md) (13 screenshots, to be taken).

## Backlog

- ~~Backend integration of the AI service~~ (done 13 Dec, Decisions 082–084; the portal flag done 14 Dec, Decision 088); still open: a shared breaker
  and queue across backend instances (both in-process today). Background flags shown and reviewed since 14 Dec (Decision 089).
- Feature set v2 with fixed caps (burst and multi-verifier saturate under v1's learned caps), then iforest-v2.
- Signed model manifest (today: SHA-256 in a manifest from the same repository).
- A real labelled sample to estimate the real-data FPR (not estimable from the test split: no real rows); staff reviews (Decision 089)
  now collect labels, the estimate itself is not computed yet (integration.md §11).
- Wallet history: the 8-character session reference in the signed request object, so History can show it (Decision 090).
- Event-level labels vs org-level context: decide whether flags near an episode count as false positives.
- ~~Shared test vector~~: done as the golden fixtures (Decision 084).
- ~~Issuer-portal screens for recovery cases~~ (done 14 Dec, Decision 091); holder self-service recovery with a recovery secret stays
  future work (device-recovery.md §8). ~~An issuer-portal e2e spec for the recovery page~~ (done 15 Dec, Decision 093).
- portal-core `test:coverage` below its thresholds (95.66 / 90.03 / 95.16 / 96.18 % against 98 / 94 / 98 / 99): `SettingsPage.tsx`
  untested, `RequireAuth` `signedOutHome` branch (landing page work, UN-93..95).
- Sinhala review: wallet `status.deactivated` / `detail.status.deactivated`, verifier portal `reasons.holder_binding.holder_key_deactivated`
  and `result.checks.sub.holder_key_active`, issuer portal `*.reasons.device_lost`; verifier portal `activity.*` (Decision 088), `flagged.*` and `nav.flaggedActivity` (Decision 089); wallet `history.*` and `historySettings.*` (Decision 090, mobile-wallet.md §31.4); wallet `recovery.*`, `settings.recovery*`,
  `onboarding.welcome.restoring`, `onboarding.recovery.*`, `history.kinds.recovery`, `history.badges.restored`,
  `history.detail.organisationTitle`, `history.detail.explain.restored` and issuer portal `nav.recoveryCases`, `recovery.*` (Decision 091).

## Testing evidence

| Date   | Suite                                                                                                          | Result                                                                                                                                               |
| ------ | -------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| 9 Dec  | ai-service (ruff, mypy, pytest + coverage)                                                                     | clean, clean, 191 passed, 99.78 % (statements and branches)                                                                                          |
| 9 Dec  | Backend AI contract test                                                                                       | 59 passed                                                                                                                                            |
| 9 Dec  | Backend (lint, typecheck, `npm test`)                                                                          | clean, clean, 2089 passed (57 files, 18 min)                                                                                                         |
| 9 Dec  | ai-service with pipeline (ruff, mypy, pytest + coverage)                                                       | clean, clean, 315 passed, 99.05 % (app + pipeline)                                                                                                   |
| 9 Dec  | Backend (lint, typecheck, `test:coverage`)                                                                     | clean, clean, 2118 passed (58 files); 95.03 / 92.89 / 96.79 / 95.15 %; new files 100 % statements                                                    |
| 9 Dec  | Dataset v1, two runs with seed 20261209                                                                        | identical SHA-256 of every file; validation PASSED                                                                                                   |
| 9 Dec  | `db:seed` on a fresh database, `check:secrets`                                                                 | OK, OK                                                                                                                                               |
| 12 Dec | Backend (lint, typecheck, `npm test`)                                                                          | clean, clean; first run 1 failed (`verification-events.test.ts` allow-list `COLUMNS` lacked the two 0027 columns, fixed), 2141 passed                |
| 12 Dec | Backend `test:coverage` (full rerun after the fix)                                                             | 2142 passed (59 files); 95.06 / 92.92 / 96.79 / 95.16 %                                                                                              |
| 12 Dec | ai-service (ruff, format, mypy, pytest + coverage)                                                             | clean, clean, clean, 491 passed, 99.04 % (app + pipeline + features)                                                                                 |
| 12 Dec | Dataset v2 and feature set v1, two independent runs (export of 12 Dec, 2 real rows)                            | identical file hashes (dataset manifest differs in `generated_at` only); features-v1 byte-identical                                                  |
| 12 Dec | waitress on 127.0.0.1:5001, contract 1.2 examples                                                              | health 0.3.0 / 1.2, transformer loaded; burst 0.8808 (anomaly), first session and normal 0.018                                                       |
| 12 Dec | `db:seed` on a fresh database, `check:secrets`                                                                 | OK, OK                                                                                                                                               |
| 13 Dec | ai-service with model (ruff, format, mypy, pytest + coverage)                                                  | clean, clean, clean (63 files), 623 passed + 1 xfail (burst limitation), 99.28 %; model/ 99–100 %                                                    |
| 13 Dec | `model.train`, two runs                                                                                        | identical output files; manifest differs in `trained_at` only; model sha256 70d51747…85fa                                                            |
| 13 Dec | waitress on 127.0.0.1:5001 with `AI_MODEL_DIR`                                                                 | model verified at start; health 0.4.0 / iforest-v1; normal 0.5094, burst 0.5178 (not flagged), edge-max 0.7359 (flagged)                             |
| 13 Dec | Backend AI contract test, `check:secrets`                                                                      | 93 passed, OK                                                                                                                                        |
| 13 Dec | ai-service with evaluation (ruff, format, mypy, pytest + coverage)                                             | clean, clean, clean (76 files), 685 passed + 1 xfail, 98.83 %; evaluation/ 94–100 %                                                                  |
| 13 Dec | `evaluation.run`, two runs                                                                                     | results.json, 8 tables and 10 figures byte-identical; report and metadata differ in the timestamp only                                               |
| 13 Dec | Notebook executed headless (nbconvert, kernel python3) + HTML export                                           | 11 sections, 10 figures with alt text, no errors                                                                                                     |
| 13 Dec | `check:secrets`, git status                                                                                    | OK; no .env, keys, exports, .venv or coverage output; largest new file 6.4 MB                                                                        |
| 13 Dec | Backend (lint, typecheck, `npm test`)                                                                          | clean, clean, 2240 passed + 3 skipped (64 files + 1 skipped: the real-service integration test)                                                      |
| 13 Dec | Backend `test:coverage`                                                                                        | 95.17 / 93.2 / 96.61 / 95.34 %; ai-client 97.5 %, ai-features 98.24 %, anomaly-scoring 94.02 % branches                                              |
| 13 Dec | ai-service (ruff, format, mypy, pytest + coverage)                                                             | clean, clean, clean (78 files), 690 passed + 1 xfail, 98.90 %; golden.py 100 %                                                                       |
| 13 Dec | `evidence:ai-integration`, AI up then stopped; `analytics:verify-chain`                                        | 5 / 5 normal; 8 / 8 accepted Not Scored (2 unavailable, 6 circuit_open); all chains OK                                                               |
| 13 Dec | `perf:e2e --runs 30`, AI on and off                                                                            | 30 / 30 accepted each; added handling p50 19.2 ms, p95 29.3 ms; AI call 8.0 / 15.0 ms                                                                |
| 13 Dec | `db:seed` on a fresh database, `check:secrets`, git status                                                     | OK, OK; no .env, keys, data key, exports, .venv, coverage or bundles                                                                                 |
| 13 Dec | Recovery: backend (lint, typecheck, `npm test`)                                                                | clean, clean, 2270 passed + 3 skipped (66 files)                                                                                                     |
| 13 Dec | Recovery: backend `test:coverage` (after 3 more tests)                                                         | 2273 passed; 95.11 / 93.17 / 95.83 / 95.31 %; recovery-cases.service 94.82 %, routes 100 %, events-server 90.76 % branches                           |
| 13 Dec | Recovery: `test:security`, `test:security-report`                                                              | 3 / 3 suites (18 + 21 + 20); 20 / 20 scenarios, SEC-RECOVERY-01 L2 + L3 PASS                                                                         |
| 13 Dec | Recovery: wallet (lint, typecheck, `test:coverage --maxWorkers=4`)                                             | clean, clean, 2503 passed (58 suites), 97.46 % branches; status 100 %, live-channel 94.73 %, sync 97.36 %                                            |
| 13 Dec | Recovery: verifier portal (lint, typecheck, `test:coverage`)                                                   | clean, clean, 274 passed; 99.62 / 99.28 / 99.23 / 99.86 %                                                                                            |
| 13 Dec | Recovery: issuer portal tests; ai-service contract parity                                                      | 529 passed; 95 passed                                                                                                                                |
| 13 Dec | `evidence:device-recovery` (throwaway backend :4300, fresh seed)                                               | 11 / 11 steps OK; audit 7 events; case completed                                                                                                     |
| 13 Dec | Recovery: `db:seed` on a fresh database, `check:secrets`, git status                                           | OK, OK; no .env, keys, data key, exports, .venv, coverage or bundles; not committed                                                                  |
| 14 Dec | Backend (lint, typecheck, changed files, `npm test`, `test:coverage`)                                          | clean, clean, 163 passed (6 files), 2287 passed + 3 skipped (66 files); 95.11 / 93.2 / 95.84 / 95.31 %                                               |
| 14 Dec | Verifier portal (lint, typecheck, `test:coverage`, all e2e)                                                    | clean, clean, 385 passed; 99.65 / 99.34 / 99.29 / 99.87 % (`src/anomaly` 100 %); 26 e2e passed                                                       |
| 14 Dec | portal-ui (status colour allow-list), `check:secrets`                                                          | 102 passed, OK                                                                                                                                       |
| 14 Dec | Flagged activity: backend (lint, typecheck, `npm test`, `test:coverage`)                                       | clean, clean, 2317 passed + 3 skipped (67 files); 95.19 / 93.22 / 95.93 / 95.41 %; flagged-events.ts 98.83 % statements                              |
| 14 Dec | Flagged activity: verifier portal (lint, typecheck, `test:coverage`, all e2e)                                  | clean, clean, 412 passed; 99.71 / 99.43 / 99.41 / 99.89 %; 29 e2e passed                                                                             |
| 14 Dec | Flagged activity: portal-ui, portal-core (`test:coverage`)                                                     | 104 passed; 68 passed, 98.65 / 94.77 / 98.33 / 99.47 %                                                                                               |
| 14 Dec | Wallet history v2: wallet (lint, typecheck, `test:coverage`); backend `wallet-verifier.test.ts`                | clean, clean, 2656 passed (61 files); 99.42 / 97.59 / 99.33 / 99.94 %; changed files ≥ 94.4 % branches; 15 passed                                    |
| 14 Dec | Flagged activity: `db:seed` on a fresh database (twice), `analytics:verify-chain`, `check:secrets`, git status | OK, idempotent; 1 chain OK (133 events); OK; no .env, keys, data key, exports, .venv, coverage or bundles; not committed                             |
| 15 Dec | Wallet i18n: wallet (lint incl. `univault/no-literal-ui-string`, typecheck, `test:coverage`)                   | clean (8 violations fixed), clean, 2749 passed (64 suites); 99.1 / 96.76 / 99.05 / 99.81 %; `i18n-rules.test.tsx` 44                                 |
| 15 Dec | Wallet i18n: `i18n:export-review`, `i18n:import-review --dry-run` on a copy (one changed row), `test:i18n`     | 944 rows / 47 screens / 148 hints; 1 changed, 0 refused, nothing written; 11 passed                                                                  |
| 15 Dec | Wallet i18n: `check:secrets`, git status                                                                       | OK; no .env, keys or bundles; not committed                                                                                                          |
| 15 Dec | Reissuance: backend (lint, typecheck, `npm test`, `test:coverage`)                                             | clean, clean, 2367 passed + 3 skipped (68 files + 1 skipped); 95.28 / 92.82 / 96.07 / 95.58 %; recovery-cases.service 92.21 % branches, routes 100 % |
| 15 Dec | Reissuance: `test:security`                                                                                    | 3 / 3 suites (18 + 21 + 20); SEC-RECOVERY-01 L2 + L3 pass                                                                                            |
| 15 Dec | Reissuance: issuer portal (lint, typecheck, `test:coverage`, all e2e)                                          | clean, clean, 596 passed (23 files); 98.43 / 93.36 / 98.3 / 98.92 %; new files ≥ 91.8 % branches; 20 e2e passed (1 stale sign-in fixed)              |
| 15 Dec | Reissuance: portal-core tests; `db:seed` on a fresh database, `check:secrets`, git status                      | 69 passed (thresholds already short, see Backlog); OK, OK; no .env, keys, data key, exports, .venv, coverage or bundles; not committed               |
| 16 Dec | Portal i18n: portal-core, portal-ui (lint, typecheck, `test:coverage`)                                         | clean, clean; 89 passed, 98.46 / 94.67 / 98.6 / 99.55 %; 116 passed, 99.8 / 98.15 / 99.42 / 99.77 %                                                  |
| 16 Dec | Portal i18n: issuer portal (lint incl. `univault/no-literal-ui-string`, typecheck, `test:coverage`, all e2e)   | clean (0 violations), clean, 615 passed; 98.44 / 93.3 / 98.3 / 98.93 %; 21 e2e passed (20 English + `sinhala.spec.ts`)                               |
| 16 Dec | Portal i18n: verifier portal (lint, typecheck, `test:coverage`, all e2e)                                       | clean, clean, 423 passed; 99.73 / 99.45 / 99.47 / 99.9 %; 29 e2e passed                                                                              |
| 16 Dec | Portal i18n: backend (lint, typecheck, `npm test`); claims-validation                                          | clean, clean, 2380 passed + 3 skipped (69 files + 1 skipped); 150 passed                                                                             |
| 16 Dec | Portal i18n: wallet (lint, `test:coverage`, 4 workers)                                                         | clean, 2752 passed (64 suites); 99.23 / 96.95 / 99.21 / 99.89 %                                                                                      |
| 16 Dec | Portal i18n: `i18n:export-review`, `test:i18n`, `check:secrets`, git status                                    | wallet 944 / portal-core 75 / issuer-portal 919 rows; 15 passed; OK; no .env, keys or bundles; not committed                                         |

## Sprint review (Sun 13 Dec)

To be written.

## Retrospective

To be written.
