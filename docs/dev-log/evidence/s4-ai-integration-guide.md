# Evidence guide: the AI service in the verification pipeline (S4, 13 Dec 2026)

This guide lists the screenshots for the AI scoring integration and how to take each one. Background: Decisions 082–084,
[docs/ai/integration.md](../../ai/integration.md), [docs/security/ai-service.md](../../security/ai-service.md) §8.

Save each screenshot in this folder under the file name given. Run everything in **PowerShell** on the development PC.

## Before you start

1. **One token, two files, never committed.** Generate it once and put the SAME value in both git-ignored files:

   ```powershell
   node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
   # ai-service/.env : AI_SERVICE_TOKEN=<token>
   # backend/.env    : AI_SERVICE_TOKEN=<token>
   #                   AI_SERVICE_URL=http://127.0.0.1:5001
   ```

   Never show the token in a screenshot: do not open either `.env` file on screen, and do not print `$env:AI_SERVICE_TOKEN`.

2. The backend is set up as for every evidence script: `cd backend; npm run db:seed; npm run keys:init` (once).
3. The AI service's venv exists (`ai-service/README.md`, "Set-up") and serves iforest-v1 (`models/iforest-v1/`, verified at start-up).
4. Terminal **A** = the AI service, terminal **B** = the backend, terminal **C** = commands.

## Screenshots

| #   | File name                              | What to do                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| --- | -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `s4-int-both-running.png`              | A: `cd ai-service; .\.venv\Scripts\waitress-serve.exe --host 127.0.0.1 --port 5001 wsgi:app` (the `model loaded` line with `iforest-v1`). B: `cd backend; npm run dev` (the line `AI anomaly scoring enabled` with the URL host and the timeout, never the token). Both terminals side by side. C: `netstat -ano \| findstr :5001` shows `127.0.0.1:5001` only                                                                                                                                                               |
| 2   | `s4-int-backend-health.png`            | C: `Invoke-RestMethod http://localhost:4000/api/v1/health \| ConvertTo-Json -Depth 4`: `ai = { status: ok, modelVersion: iforest-v1, circuit: closed }` next to `database` and `keys`. (Within the first seconds after start the probe may not have answered yet: run it again)                                                                                                                                                                                                                                              |
| 3   | `s4-int-normal-scored.png`             | C: `npm run evidence:ai-integration` (from the repo root). Part 1 of the table: one normal verification, wallet `accepted`, outcome `accepted`, anomaly `normal` (or `suspicious`), score, threshold 0.6421, model `iforest-v1`, the AI call's ms                                                                                                                                                                                                                                                                            |
| 4   | `s4-int-burst-suspicious.png`          | The same run, part 2: a burst of 40 session creations in waves of 10, one verification after each wave; the score column as the organisation's session count grows, the outcome `accepted` in every row (advisory only). Note in the caption what iforest-v1 does: feature set v1 caps the session count (model-iforest-v1.md §8), so the score may rise only a little and stay `normal`: that is the measured behaviour, not a demo failure. Optional: `--burst 80 --wave 20`                                               |
| 5   | `s4-int-ai-down-not-scored.png`        | Stop the AI service (Ctrl+C in A). C: `npm run evidence:ai-integration`: "AI service … NOT answering", part 3: 8 verifications, all `accepted`; the first ones `Not Scored (unavailable)`, then `Not Scored (circuit_open)` with 0 ms. The circuit opens after 5 consecutive failures of ANY call: each verification's `session_created` is also scored in the background, so it opens after about 2 verifications (13 Dec run: 2 × unavailable, 6 × circuit_open)                                                           |
| 6   | `s4-int-circuit-open.png`              | Right after 5: C: `Invoke-RestMethod http://localhost:4000/api/v1/health \| Select-Object -ExpandProperty ai` → `status: degraded, circuit: open`; and terminal B's warn line `AI service circuit opened …` (no token, no payload). Then restart A, wait 30 s, run `npm run evidence:ai-integration -- --burst 10`: the first verification is the half-open probe and scores again; `/health` back to `ok` / `closed`                                                                                                        |
| 7   | `s4-int-result-api-fields.png`         | With the AI service up, start a verification in the verifier portal (http://localhost:5174, `verifier-officer@bank-a.example`) and answer it with `node scripts/evidence/s3-present.mjs "<request_uri>"` (`$env:SEED_STAFF_PASSWORD` set). In the browser's developer tools (Network) open the request `result` of the result page: the `anomaly` object (status, label, score, threshold, modelVersion, contractVersion, reasons, latencyMs, scoredAt). Crop out the claims and the token                                   |
| 8   | `s4-int-phone-verification-scored.png` | The same with the real wallet on the phone (docs/testing/e2e/employment-e2e-test-plan.md, E2E-EMP-01): share, the phone shows "accepted", the portal shows the result; then the `anomaly` object of that session's `result` request in the developer tools, as in 7                                                                                                                                                                                                                                                          |
| 9   | `s4-int-parity-tests.png`              | C: `cd backend; npx vitest run test/ai-features-parity.test.ts test/ai-features.test.ts` (6 + 17 passed: clock, inert, rounding, ties, windows), then `cd ..\ai-service; .\.venv\Scripts\python.exe -m pytest tests/test_pipeline_golden.py -v --no-cov` (5 passed). Optional: `npm run ai:golden; git status docs/api/ai-service/golden` (nothing changed: deterministic)                                                                                                                                                   |
| 10  | `s4-int-latency.png`                   | AI up: `npm run perf:e2e -- --runs 30 --base-url http://localhost:4000 --template employment` (the table with the new `AI call` row and `anomaly results: scored:normal 30`). Then stop the backend, set `AI_SCORING_ENABLED=false` in `backend/.env`, start it, run the same (`not_scored:disabled 30`). Then `npm run perf:report -- --auto perf-results\auto\<on>.csv perf-results\auto\<off>.csv` and open section 4.4 of `docs/testing/performance/nfr-07-performance-report.md`. Put `AI_SCORING_ENABLED` back (empty) |
| 11  | `s4-int-tests.png`                     | C: `cd backend; npx vitest run test/ai-client.test.ts test/anomaly-scoring.test.ts test/anomaly-migration.test.ts test/config.test.ts` (all passed: the client against a mock server, every Not Scored reason, the circuit, the pipeline with normal / suspicious / not scored, the queue, `/health`), then `npm run test:coverage` (the coverage lines of `ai-client.ts`, `ai-features.ts`, `anomaly-scoring.ts`)                                                                                                           |

## Notes for the captions

- **Advisory only:** in every screenshot the outcome and the wallet's `univault_outcome` are the same whatever the anomaly column says.
- **Not Scored is visible:** a verification without a score says why (timeout, unavailable, circuit open, …); it is never shown as
  "normal".
- **Background scores** (`session_created`, `submission_refused`) are stored as `anomaly_scored` events and are not shown by any API.
  To show them: stop the backend, then `cd backend; npm run analytics:export -- --from <today> --to <today> --out analytics-out/ai-demo.csv`
  and filter `event_type = anomaly_scored` (`scored_event` = the pseudonym of the scored event). `analytics-out/` is git-ignored.
- **Hash chain:** after the demos, stop the backend and run `cd backend; npm run analytics:verify-chain` (every chain OK, scores included).
