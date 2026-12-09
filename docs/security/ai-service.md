# AI service: service-to-service authentication, localhost binding, privacy

**Sprint:** 4 (Wed 9 Dec 2026) · **Decisions:** 069, 070 · **Design:** [ai-service-design.md](../ai/ai-service-design.md) · **Contract:**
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

## 2. Localhost binding

- `ServiceConfig` refuses any `AI_SERVICE_HOST` other than `127.0.0.1`, `localhost` or `::1`; `python serve.py` binds exactly that.
- `flask --app wsgi run` binds 127.0.0.1 by default. **`waitress-serve` binds 0.0.0.0 by default**: the documented command always passes
  `--host 127.0.0.1` (README, evidence guide). Running it without `--host` is a misconfiguration; the token still protects `/score`.
- The backend reaches it as `AI_SERVICE_URL=http://localhost:5001` on the same host. Windows Firewall needs no rule (loopback).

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
