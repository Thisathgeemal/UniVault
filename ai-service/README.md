# UniVault AI service (`ai-service/`)

A small, **stateless** Flask service that gives a verification event an **anomaly score** (FR-VER-04). The Node backend
computes every feature and calls `POST /score`; this service never reads the database. The score is **advisory**: it
never changes a cryptographic result and never rejects a valid presentation. A high score only flags the result for
the verifier to review. The backend integration comes in a later task.

| What           | Where                                                                                                  |
| -------------- | ------------------------------------------------------------------------------------------------------ |
| Design         | [docs/ai/ai-service-design.md](../docs/ai/ai-service-design.md)                                        |
| Contract (1.0) | [docs/api/ai-service/README.md](../docs/api/ai-service/README.md) + JSON Schemas + `examples/`         |
| Security       | [docs/security/ai-service.md](../docs/security/ai-service.md)                                          |
| Decisions      | 068 (stateless scorer), 069 (advisory, fail open), 070 (service auth, privacy) in `docs/dev-log/decisions.md` |

**Model:** `baseline-0`, a transparent rule scorer that is a **placeholder**. The trained Isolation Forest replaces it
behind the same contract (Sprint 4, a later task).

## Layout

```
pyproject.toml            project metadata; ruff, mypy (strict), pytest and coverage settings
requirements.txt          runtime pins (Flask, pydantic, python-dotenv, waitress)
requirements-dev.txt      + test and lint pins (pytest, pytest-cov, ruff, mypy, jsonschema)
.env.example              settings, placeholders only (copy to .env: git-ignored)
wsgi.py                   WSGI entry point (wsgi:app) for waitress-serve and flask run
serve.py                  waitress on the CONFIGURED loopback host and port
app/__init__.py           create_app(config, scorer): the only way to build the app
app/config.py             ServiceConfig from env vars; refuses to start without a token (except tests)
app/version.py            service name, service version and contract version
app/schemas.py            pydantic models of contract 1.0 (strict, extra="forbid")
app/errors.py             the backend's error shape; fixed messages; no stack traces
app/logging.py            JSON log lines: request id, method, route template, status, duration
app/api/health.py         GET /health (no token)
app/api/score.py          POST /score (token, JSON only, 16 KB)
app/api/auth.py           X-UniVault-Service-Token, compared in constant time
app/scoring/baseline.py   baseline-0 rules (placeholder)
tests/                    pytest (coverage ≥ 90 %, enforced)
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
mypy                             # strict type check (app, tests, wsgi.py, serve.py)
pytest                           # tests + coverage (fails below 90 %); HTML report: pytest --cov-report=html
```

From the repository root, without activating the venv: `npm run ai:test`, `npm run ai:lint`, `npm run ai:typecheck`
(they run the venv's Python; create the venv first).

## Conventions

- **The JSON Schemas in `docs/api/ai-service/` are the contract.** `app/schemas.py` mirrors them; the parity tests
  (`tests/test_contract_parity.py`) and the backend's `test/ai-service-contract.test.ts` check the same example files.
  Change the schema first, then the model, the examples and the contract README (versioning rule there).
- **Never log a request body, header, token or query** (only request id, method, route template, status, duration).
  Errors carry field paths and fixed messages, never values. An unexpected error logs its class name only.
- **No state, no database, no outbound calls.** Everything a score needs is in the request.
- Pin every dependency exactly; upgrade on purpose and run the checks.
- LF line endings (the repository's `.gitattributes`; ruff format writes LF).
