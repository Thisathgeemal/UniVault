# UniVault AI service (`ai-service/`)

A small, **stateless** Flask service that gives a verification event an **anomaly score** (FR-VER-04). The Node backend
computes every feature and calls `POST /score`; this service never reads the database. The score is **advisory**: it
never changes a cryptographic result and never rejects a valid presentation. A high score only flags the result for
the verifier to review. The backend integration comes in a later task.

| What           | Where                                                                                                  |
| -------------- | ------------------------------------------------------------------------------------------------------ |
| Design         | [docs/ai/ai-service-design.md](../docs/ai/ai-service-design.md)                                        |
| Contract (1.2) | [docs/api/ai-service/README.md](../docs/api/ai-service/README.md) + JSON Schemas + `examples/` (1.0 and 1.1 still accepted) |
| Dataset        | [docs/ai/dataset-v1.md](../docs/ai/dataset-v1.md): `pipeline/`, output in `data/dataset-v1/` and `data/dataset-v2/` (§10) |
| Features       | [docs/ai/features-v1.md](../docs/ai/features-v1.md): `features/`, output in `data/features-v1/`        |
| Model          | [docs/ai/model-iforest-v1.md](../docs/ai/model-iforest-v1.md): `model/`, output in `models/iforest-v1/` (model card, training report) |
| Security       | [docs/security/ai-service.md](../docs/security/ai-service.md)                                          |
| Decisions      | 068 (stateless scorer), 069 (advisory, fail open), 070 (service auth, privacy), 071–074 (contract 1.1 signals, dataset), 075 (contract 1.2 inputs), 076 (feature set v1), 077–080 (the model: normal-only training, threshold by FPR, joblib + SHA-256, start-up) in `docs/dev-log/decisions.md` |

**Model:** `iforest-v1`, an Isolation Forest trained on normal events (`models/iforest-v1/`, committed, verified by SHA-256 at
start-up; threshold 0.6421 = FPR ≤ 1 % on validation). Without a configured model the service falls back to `baseline-0`, the
placeholder rule scorer, and logs a warning (development only). Read the model card before relying on a flag: the data is
synthetic and some anomaly types are not detected yet ([model-iforest-v1.md §8](../docs/ai/model-iforest-v1.md)).

## Layout

```
pyproject.toml            project metadata; ruff, mypy (strict), pytest and coverage settings
requirements.txt          runtime pins (Flask, pydantic, python-dotenv, waitress, numpy, scikit-learn, joblib: the model)
requirements-pipeline.txt the offline pins (pandas, pyyaml, jsonschema, matplotlib); never imported by app/
requirements-dev.txt      + pipeline + test and lint pins (pytest, pytest-cov, ruff, mypy, stubs)
.env.example              settings, placeholders only (copy to .env: git-ignored)
wsgi.py                   WSGI entry point (wsgi:app) for waitress-serve and flask run
serve.py                  waitress on the CONFIGURED loopback host and port
app/__init__.py           create_app(config, scorer): the only way to build the app
app/config.py             ServiceConfig from env vars; refuses to start without a token (except tests)
app/version.py            service name, service version and contract version
app/schemas.py            pydantic models of contract 1.0, 1.1 and 1.2 (strict, extra="forbid"; VERSION_FIELDS)
app/errors.py             the backend's error shape; fixed messages; no stack traces
app/logging.py            JSON log lines: request id, method, route template, status, duration
app/api/health.py         GET /health (no token)
app/api/score.py          POST /score (token, JSON only, 16 KB); the feature vector when a transformer is loaded
app/api/auth.py           X-UniVault-Service-Token, compared in constant time
app/scoring/iforest.py    iforest-v1: the verified model's score, the manifest's threshold, approximate reasons
app/scoring/baseline.py   baseline-0 rules (placeholder, only without a model)
pipeline/                 the dataset (python -m pipeline.run; docs/ai/dataset-v1.md, Decisions 073, 074):
  config/dataset-v1.yaml    every parameter (seed, period, organisations, scenarios, splits, validation)
  config/dataset-v2.yaml    the same in contract 1.2 columns (dataset v2)
  export_real.py            the backend's export (CSV / JSONL) → event frame; never the database
  synthesize.py             synthetic normal traffic + labelled anomaly episodes (numpy PCG64, seeded)
  features_context.py       point-in-time context features (the event and its past only)
  combine.py                contract 1.1 / 1.2 columns, org pseudonyms, PII deny-list scan, the CSV format
  validate.py               contract, labels, minimums, share, point-in-time recheck, KS report
  split.py                  episode / session units in time order
  report.py, run.py         validation-report.md, datasheet.md, manifest.json; the CLI
  stress.py                 the stress set (python -m pipeline.stress; config/stress-v1.yaml): shifted, saved params, evaluation only
features/                 feature set v1 (python -m features.build; docs/ai/features-v1.md, Decision 076):
  registry.py               THE 24 features: name, description, sources, formula, missing policy, transform, scenarios
  transformer.py            FeatureTransformer: fit (train only), transform, to_json / from_json (never pickle)
  serving.py                a validated request (any contract version) -> the same raw columns -> the vector
  data.py, build.py         the dataset reader; the CLI (matrices, params, manifest)
  report.py                 feature-report.md + charts (matplotlib; offline only)
model/                    the Isolation Forest (python -m model.train; docs/ai/model-iforest-v1.md, Decisions 077-080):
  config/iforest-v1.yaml    random_state, grid, selection (pr_auc), fpr_target 0.01, threshold rule, output
  core.py                   THE score (round(clip(-score_samples, 0, 1), 4)) and the approximate reasons
  metrics.py                PR-AUC, ROC-AUC, the threshold sweep and rule, per-scenario recall (numpy)
  data.py                   hash-checked inputs; REFUSES X_test / y_test / test.csv and anything under stress*
  train.py, report.py       the grid search, threshold, baseline-0 comparison; training-report.md, charts, model-card.md
  loader.py                 load_model(): inside models/, SHA-256 BEFORE joblib.load, sklearn major, feature names
  latency.py                /score p50 / p95 over N in-process calls
models/iforest-v1/        model.joblib, model-manifest.json, training-report.md, model-card.md, latency.md, charts/
evaluation/               the one-time test evaluation (python -m evaluation.run; docs/ai/evaluation.md, Decision 081):
  data.py                   input hashes = manifest or stop; FrozenModel (no fit, no threshold change); run fingerprint
  metrics.py                confusion, rates, PR/ROC-AUC, Wilson CI, episode-aware bootstrap, McNemar exact
  breakdowns.py, errors.py  per scenario / source / intensity, episodes, time to detection, sensitivity; top FP / FN
  report.py, run.py         figures, tables, evaluation-report.md, model card section; the CLI + run-metadata.json
notebooks/ai-evaluation.ipynb  the narrative over evaluation/* (executed headless; HTML in docs/thesis/ai-evaluation/)
data/dataset-v1/          the generated dataset (committed while its CSVs are ≤ 20 MB)
data/dataset-v2/          dataset v2 (contract 1.2 columns)
data/features-v1/         X_*.csv, y_*.csv, feature_names.json, transformer-params.json, manifest.json, feature-report.md
data/stress-v1/           the stress set: dataset.csv, X_stress.csv, y_stress.csv, episodes.csv, manifest.json, datasheet.md
tests/                    pytest (coverage ≥ 90 % of app, pipeline, features, model and evaluation, enforced)
```

## Set-up (Windows PowerShell)

Python **3.12 or later** (developed on 3.13.14). From the repository root:

```powershell
cd ai-service
py -3.13 -m venv .venv          # with the Python launcher; otherwise: python -m venv .venv
.\.venv\Scripts\Activate.ps1    # if blocked: Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
python -m pip install -r requirements-dev.txt
Copy-Item .env.example .env     # then set AI_SERVICE_TOKEN (below)
python -c "import secrets; print(secrets.token_urlsafe(48))"   # paste the output into .env as AI_SERVICE_TOKEN
```

The backend will need the **same** token in `backend/.env` (`AI_SERVICE_TOKEN`) once it calls the service. Never
commit either `.env`; `npm run check:secrets` refuses any tracked `.env`.

## Run

```powershell
flask --app wsgi run --port 5001                              # development server (127.0.0.1 by default)
waitress-serve --host 127.0.0.1 --port 5001 wsgi:app          # production server: ALWAYS pass --host 127.0.0.1
python serve.py                                               # waitress with AI_SERVICE_HOST / AI_SERVICE_PORT
```

At start-up the service loads the model of `AI_MODEL_DIR` (default `models/iforest-v1`, used when its manifest exists; `none` =
baseline-0). Every check of `model.loader.load_model()` must pass (folder inside `models/`, SHA-256 of `model.joblib` = the
manifest's, scikit-learn major version, feature names, transformer params), or the service **does not start** and says which
check failed. The log line `model loaded` carries `model_version`, `model_sha256` and `threshold`.

`waitress-serve` listens on **all interfaces (0.0.0.0) unless `--host` is given**; `python serve.py` cannot (the config
refuses a non-loopback host). Without a valid `AI_SERVICE_TOKEN` the service does not start.

## Try it

PowerShell (the token is read from `.env` into a variable; it is never printed):

```powershell
$token = (Select-String -Path .env -Pattern '^AI_SERVICE_TOKEN=(.+)$').Matches[0].Groups[1].Value
Invoke-RestMethod http://127.0.0.1:5001/health
$normal = Get-Content ..\docs\api\ai-service\examples\score-request.valid.normal-verified.json -Raw
Invoke-RestMethod -Method Post http://127.0.0.1:5001/score -ContentType 'application/json' `
  -Headers @{ 'X-UniVault-Service-Token' = $token } -Body $normal | ConvertTo-Json -Depth 5
$anomaly = Get-Content ..\docs\api\ai-service\examples\score-request.valid.anomaly-replay-attempts.json -Raw
Invoke-RestMethod -Method Post http://127.0.0.1:5001/score -ContentType 'application/json' `
  -Headers @{ 'X-UniVault-Service-Token' = $token } -Body $anomaly | ConvertTo-Json -Depth 5
```

Errors in PowerShell 5.1 (`Invoke-RestMethod` throws on 4xx; read the body from the exception):

```powershell
$invalid = Get-Content ..\docs\api\ai-service\examples\score-request.invalid.out-of-range-hour.json -Raw
try { Invoke-RestMethod -Method Post http://127.0.0.1:5001/score -ContentType 'application/json' `
        -Headers @{ 'X-UniVault-Service-Token' = $token } -Body $invalid }
catch { $_.ErrorDetails.Message }                                    # 400 VALIDATION_ERROR, path event.hour_of_day
try { Invoke-RestMethod -Method Post http://127.0.0.1:5001/score -ContentType 'application/json' -Body $normal }
catch { $_.ErrorDetails.Message }                                    # 401 UNAUTHENTICATED
```

curl (Git Bash, or `curl.exe` in PowerShell):

```bash
curl -s http://127.0.0.1:5001/health
curl -s -X POST http://127.0.0.1:5001/score -H "Content-Type: application/json" \
  -H "X-UniVault-Service-Token: $AI_SERVICE_TOKEN" \
  --data @../docs/api/ai-service/examples/score-request.valid.normal-verified.json
```

## Checks

```powershell
ruff check .                     # lint (also: ruff format --check .)
mypy                             # strict type check (app, pipeline, features, model, tests, wsgi.py, serve.py)
pytest                           # tests + coverage (fails below 90 %); HTML report: pytest --cov-report=html
```

From the repository root, without activating the venv: `npm run ai:test`, `npm run ai:lint`, `npm run ai:typecheck`
(they run the venv's Python; create the venv first). The pipeline tests (`tests/test_pipeline_*.py`) run a small config
(10 days, 7 verifiers) and take about a minute.

## Evaluation (PowerShell, venv active)

```powershell
python -m pipeline.stress --config pipeline/config/stress-v1.yaml   # stress set → data/stress-v1/ (deterministic)
python -m evaluation.run                                            # → ../docs/thesis/ai-evaluation/ + the model card's evaluation section
python -m nbconvert --to notebook --execute --inplace --ExecutePreprocessor.kernel_name=python3 --ExecutePreprocessor.timeout=1200 notebooks/ai-evaluation.ipynb
python -m nbconvert --to html --output-dir ../docs/thesis/ai-evaluation --output ai-evaluation notebooks/ai-evaluation.ipynb
```

The evaluation verifies every input against `data/features-v1/manifest.json` and stops on a mismatch, loads the model only through
`load_model()`, never fits and never changes the threshold (Decision 081). The test split is now spent: do not tune anything on it.
Two runs give identical `results.json`, tables and figures (only `run-metadata.json` has a new timestamp). `--no-card` leaves the
model card alone; `--resamples N` lowers the bootstrap for a quick look (the record uses 2 000).

## Model (PowerShell, venv active)

```powershell
python -m model.train --config model/config/iforest-v1.yaml        # ~45 s: 54 fits, threshold, models/iforest-v1/ (deterministic)
python -m model.latency --calls 1000 --out models/iforest-v1/latency.md
Get-FileHash models\iforest-v1\model.joblib -Algorithm SHA256     # = "model_sha256" in model-manifest.json
```

A second training run gives the same `model_sha256` and `validation_scores_sha256` (only `trained_at` differs). Training reads
X_train, X_validation, y_validation and dataset v2's validation.csv only; the test split is refused by name. The model is
committed while `model.joblib` is ≤ 20 MB (it is about 0.6 MB); above that `model.train` writes `models/iforest-v1/.gitignore` and
the command above regenerates it.

## Dataset (PowerShell)

```powershell
# 1. real events: the backend STOPPED (PGlite), output under the git-ignored analytics-out/
cd ..\backend
npm run analytics:export -- --from 2026-11-01 --to 2026-12-31 --out analytics-out/dataset-input/events.csv

# 2. the dataset (venv active, from ai-service/): about a minute for ~31 000 rows
cd ..\ai-service
python -m pipeline.run --config pipeline/config/dataset-v1.yaml --real ..\backend\analytics-out\dataset-input\events.csv
# from the root instead: npm run ai:dataset -- --real ../backend/analytics-out/dataset-input/events.csv

# 3. reproducibility: a second run gives the same "files" hashes in data/dataset-v1/manifest.json
Get-Content data\dataset-v1\manifest.json
```

A validation error or a PII hit prints the reason and writes nothing (exit 1). Without `--real` the dataset is synthetic only.

Dataset v2 and feature set v1 (from ai-service/, after step 1; [features-v1.md](../docs/ai/features-v1.md)):

```powershell
python -m pipeline.run --config pipeline/config/dataset-v2.yaml --real ..\backend\analytics-out\dataset-input\events.csv
python -m features.build --dataset data/dataset-v2 --out data/features-v1
```

The service loads `data/features-v1/transformer-params.json` at start-up when it exists (`AI_SERVICE_FEATURE_PARAMS`: another
path, or `none`); `/score` then hands the request's feature vector to the scorer (`baseline-0` ignores it).

## Conventions

- **The JSON Schemas in `docs/api/ai-service/` are the contract.** `app/schemas.py` mirrors them; the parity tests
  (`tests/test_contract_parity.py`) and the backend's `test/ai-service-contract.test.ts` check the same example files.
  Change the schema first, then the model, the examples and the contract README (versioning rule there).
- **Never log a request body, header, token or query** (only request id, method, route template, status, duration).
  Errors carry field paths and fixed messages, never values. An unexpected error logs its class name only.
- **No state, no database, no outbound calls.** Everything a score needs is in the request.
- Pin every dependency exactly; upgrade on purpose and run the checks.
- LF line endings (the repository's `.gitattributes`; ruff format writes LF).
