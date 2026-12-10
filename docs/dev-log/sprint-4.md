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

## Backlog

- Backend integration of the AI service (Decision 069 behaviour, storage, portal flag); contract 1.1 context SQL.
- Isolation Forest training and evaluation (precision / recall per `anomaly_type`), model loading, threshold calibration.
- Shared test vector: the same windowed counts from the backend's SQL and the training code.

## Testing evidence

| Date  | Suite                                                    | Result                                                                                            |
| ----- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| 9 Dec | ai-service (ruff, mypy, pytest + coverage)               | clean, clean, 191 passed, 99.78 % (statements and branches)                                       |
| 9 Dec | Backend AI contract test                                 | 59 passed                                                                                         |
| 9 Dec | Backend (lint, typecheck, `npm test`)                    | clean, clean, 2089 passed (57 files, 18 min)                                                      |
| 9 Dec | ai-service with pipeline (ruff, mypy, pytest + coverage) | clean, clean, 315 passed, 99.05 % (app + pipeline)                                                |
| 9 Dec | Backend (lint, typecheck, `test:coverage`)               | clean, clean, 2118 passed (58 files); 95.03 / 92.89 / 96.79 / 95.15 %; new files 100 % statements |
| 9 Dec | Dataset v1, two runs with seed 20261209                  | identical SHA-256 of every file; validation PASSED                                                |
| 9 Dec | `db:seed` on a fresh database, `check:secrets`           | OK, OK                                                                                            |

## Sprint review (Sun 13 Dec)

To be written.

## Retrospective

To be written.
