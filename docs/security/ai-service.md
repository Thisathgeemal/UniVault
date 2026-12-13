# AI service: service-to-service authentication, localhost binding, privacy

**Sprint:** 4 (Wed 9 Dec 2026; model file 13 Dec) · **Decisions:** 069, 070, 079 · **Design:** [ai-service-design.md](../ai/ai-service-design.md) · **Contract:**
[docs/api/ai-service/README.md](../api/ai-service/README.md)

## 1. Threat model (short)

The AI service receives a feature vector from the backend and returns a score. Assets: the integrity of the score (a forged "normal"
or "anomalous" result), the availability of verification (a slow or dead service must not block it), and the minimised data
(nothing personal must leak through the service or its logs).

| Threat                                                                                         | Control                                                                                                              |
| ---------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Another machine on the LAN calls the service                                                   | Binds **127.0.0.1** only (§2)                                                                                        |
| Another local process or a browser page calls `POST /score`                                    | Shared token in `X-UniVault-Service-Token` (§3); no CORS; JSON only (a cross-site form post is 415 and has no token) |
| Token guessed by timing                                                                        | `hmac.compare_digest`, also for a missing header (one code path)                                                     |
| Large or malformed bodies (memory, parser)                                                     | 16 KB limit (413) in Flask and in `serve.py`'s waitress; strict schema validation; no type coercion                  |
| A score overrides cryptography / an attacker suppresses a verification by breaking the service | Advisory only; fail open with `anomaly_check = unavailable` (Decision 069)                                           |
| Personal data in the service or its logs                                                       | Codes, counts and times only; unknown fields refused; bodies, headers, tokens never logged (§5)                      |
| Information in errors                                                                          | Fixed messages, field paths only, no stack trace, unknown paths not echoed                                           |
| A tampered or swapped model file (a pickle: loading it runs code)                              | SHA-256 against the manifest BEFORE `joblib.load`, folder inside `models/` only, refuse to start (§7)                |
| A model trained on other features or another sklearn major                                     | feature_names, transformer params hash and sklearn major checked at start-up (§7)                                    |

## 2. Localhost binding

- `ServiceConfig` refuses any `AI_SERVICE_HOST` other than `127.0.0.1`, `localhost` or `::1`; `python serve.py` binds exactly that.
- `flask --app wsgi run` binds 127.0.0.1 by default. **`waitress-serve` binds 0.0.0.0 by default**: the documented command always passes
  `--host 127.0.0.1` (README, evidence guide). Running it without `--host` is a misconfiguration; the token still protects `/score`.
- The backend reaches it as `AI_SERVICE_URL=http://127.0.0.1:5001` on the same host. Windows Firewall needs no rule (loopback).
- **Backend side (Decision 082):** `loadConfig()` refuses, in production, an enabled `AI_SERVICE_URL` with plain `http://` to a host that
  is not loopback (the token would travel in clear); an `https://` URL is accepted. The client never follows a redirect (`redirect:
'error'`: a redirect could carry the token elsewhere) and reads at most 64 KB of an answer.

## 3. Service token

- **Value:** `AI_SERVICE_TOKEN`, the same in `ai-service/.env` and `backend/.env` (both git-ignored; `check:secrets` refuses any tracked
  `.env`, `backend/test/check-secrets.test.ts` includes `ai-service/.env`). 32–256 printable ASCII characters without spaces; generate
  with `python -c "import secrets; print(secrets.token_urlsafe(48))"` (384 bits).
- **Required:** the service refuses to start without a valid token (`ConfigError` naming the variable, never the value). Only tests may
  construct a config without one, and then nothing is accepted.
- **Checked** on `POST /score` before anything else (before the media type, the size and the body): missing or wrong → `401
UNAUTHENTICATED` with a fixed message. `GET /health` needs no token and returns versions only.
- **Compared** with `hmac.compare_digest` over UTF-8 bytes. Equal-length comparisons take constant time; a length difference returns
  early (reveals only the length, which is public: the format is documented).
- **Never** logged, echoed, put in a URL or committed. Rotation: generate a new value, set it in both `.env` files, restart both.

## 4. Why a shared token and not mTLS or a JWT

| Option                                  | For                                | Against (here)                                                          |
| --------------------------------------- | ---------------------------------- | ----------------------------------------------------------------------- |
| **Shared token over loopback (chosen)** | Simple, no PKI, enough on one host | Static secret; no transport encryption (loopback never leaves the host) |
| Mutual TLS                              | Strong identity, encryption        | Certificates, rotation and trust stores for a loopback hop              |
| Short-lived signed JWT from the backend | Expiry, replay window              | Key management for no gain while both run on one host                   |

**When the service moves to another host:** TLS (https `AI_SERVICE_URL`), a token per environment, a firewall rule allowing only the
backend, and a decision on mTLS (a new decision then).

## 5. Privacy and logging

- The contract carries codes, counts and durations only (Decision 070, design §4). Unknown fields are a 400, so an accidental claim or
  id is refused, not ignored; the error names the field, not its value.
- Log lines (JSON): `ts`, `level`, `logger`, `msg`, `request_id`, `method`, `path` (the route template, or `<unmatched>`), `status`,
  `duration_ms`. No body, header, token, query or raw path at any level. Unexpected errors: `error_class` only (an exception text can
  quote input). `tests/test_logging.py` plants markers in a body, the token and a path and checks none reaches a log line.
- The service keeps nothing between requests: no database, no files, no cache.

## 6. Checklist (before running it anywhere)

1. `ai-service/.env` exists with a generated `AI_SERVICE_TOKEN`; `git check-ignore -v ai-service/.env` names an ignore rule.
2. Started with `python serve.py` or `waitress-serve --host 127.0.0.1 …`; `netstat -ano | findstr :5001` shows `127.0.0.1:5001` only.
3. `GET /health` answers; `POST /score` without the token is 401.
4. `npm run check:secrets` passes.
5. `GET /health` says `"model_version": "iforest-v1"` (not `baseline-0`); the start-up log has `model loaded` with the `model_sha256`
   of `ai-service/models/iforest-v1/model-manifest.json`; the model folder is writable only by the operator.

## 7. The model file: joblib / pickle risk and hash verification (Decision 079)

**The risk.** `model.joblib` is a pickle. Unpickling can run arbitrary code (`__reduce__` names any callable and its arguments), so
**loading a model file is executing it**. A swapped, tampered or downloaded file would be remote code execution in the service, with the
service's access to its token and the loopback port. scikit-learn has no data-only format for a fitted forest. ONNX or skops would
add a dependency and a converter for one model, and the trees cannot be exported as reviewable JSON as cheaply as the feature params
(which are JSON, Decision 076).

**The controls** (`ai-service/model/loader.py`, `load_model()`; all BEFORE `joblib.load`):

| #   | Check                                                                                                                                                                                                  | Failure                |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------- |
| 1   | The folder resolves **inside `ai-service/models/`** (`AI_MODEL_DIR`: operator configuration only, never a request value); the file name is always `model.joblib` (the manifest cannot point elsewhere) | refuse to start        |
| 2   | `model-manifest.json` complete and well-typed: version, threshold in (0, 1), reason stats for every feature                                                                                            | refuse to start        |
| 3   | **SHA-256 of the file's bytes = the manifest's `model_sha256`** (`hmac.compare_digest`)                                                                                                                | refuse to start        |
| 4   | scikit-learn major version = the training one (minor differs: WARNING log; pickled trees depend on sklearn's internals)                                                                                | refuse to start / warn |
| 5   | `feature_names` = the transformer's (feature set v1), and SHA-256 of the transformer params file = the training one                                                                                    | refuse to start        |
| 6   | `joblib.load` reads **the same bytes that were hashed**, from memory (no second read: nothing can swap the file in between); the object must be an `IsolationForest` with 24 inputs                    | refuse to start        |

A failure is a `ConfigError` naming `AI_MODEL_DIR` and the check, never file contents, and the service does not start (fail closed at
start-up). Verifications still complete without the service (Decision 069).

**What the hash does and does not prove.** It proves the file is the one the manifest describes: no accidental corruption, no
partial copy, no swapped file next to an old manifest. It does **not** prove who wrote the manifest. Anyone who can write the folder
can replace both. So:

- the model folder must be writable only by the operator account that deploys the service (the same trust as the service's code);
- models come only from `python -m model.train` in this repository; **never load a model from the internet, an e-mail or a user**;
- the committed `model.joblib` and its manifest are reviewed together in a pull request (the hash in the diff is the evidence), and
  `git log` shows who changed them;
- a signature on the manifest (for example with the platform key) would bind it to an identity. That is a TODO for a deployment
  outside one host.

**Tests:** `tests/test_model_loader.py`: a flipped byte is refused and `joblib.load` is never called; a replaced file with a matching
hash must still be an `IsolationForest` with 24 inputs; wrong feature names, other transformer params, bad manifests, a folder outside
`models/`, and the version rules. `tests/test_model_serving.py`: a tampered copy stops `create_app()`.

## 8. The backend as a client (Decisions 082–084, [integration.md](../ai/integration.md))

- **Token:** read only by `loadConfig()` from `backend/.env` (never `.env.example`, which keeps an empty placeholder), validated (32–256
  printable characters; the error names the variable, never the value), sent only as `X-UniVault-Service-Token` on `POST /score` (not on
  `GET /health`). Never logged: `backend/test/ai-client.test.ts` captures every log line of a run with a score, failures, an open circuit
  and a probe and checks that neither the token, the header name, a request value nor the answer appears.
- **No personal data leaves the backend:** the request is built field by field by `buildScoreRequest()` from the event row (codes,
  counts, durations, Colombo hour and weekday); never a claim, a name, an id, a session, a network hint, a credential hash or a token.
  The contract's `additionalProperties: false` makes the service refuse anything else (`invalid_request`).
- **Logging (backend):** per call status (`scored` | `not_scored`), reason, latency, model version, circuit; circuit changes at warn; the
  probe's result at info. Never the request, the answer, `reasons` or the score of a particular session in a log line.
- **Storage:** the score, label, threshold, model and contract version, up to five feature NAMES, a Not Scored reason, latency and time
  (migration 0028; CHECKs refuse anything else). A score is advisory: it changes no outcome and is shown only through the result endpoint
  (own organisation, audited view).
- **Failure isolation:** every failure is a fixed Not Scored reason; the circuit breaker turns a dead or hostile service into an immediate
  `circuit_open`; a background failure is logged by class name only.
