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

## Backlog

- Backend integration of the AI service (Decision 069 behaviour, storage, portal flag).
- Isolation Forest training and evaluation (precision / recall per `anomaly_type`), model loading, threshold calibration.
- Shared test vector: the same windowed counts from the backend's SQL and the training code.

## Testing evidence

| Date  | Suite                                      | Result                                                      |
| ----- | ------------------------------------------ | ----------------------------------------------------------- |
| 9 Dec | ai-service (ruff, mypy, pytest + coverage) | clean, clean, 191 passed, 99.78 % (statements and branches) |
| 9 Dec | Backend AI contract test                   | 59 passed                                                   |
| 9 Dec | Backend (lint, typecheck, `npm test`)      | clean, clean, 2089 passed (57 files, 18 min)                |

## Sprint review (Sun 13 Dec)

To be written.

## Retrospective

To be written.
