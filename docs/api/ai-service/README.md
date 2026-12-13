# AI service REST contract 1.2

**Status:** 1.2 (Sat 12 Dec 2026, Sprint 4; 1.0 and 1.1 of 9 Dec still accepted) · **Decisions:** 068 (stateless scorer, features
computed by the backend), 069 (advisory, fail open), 070 (service authentication, privacy), 071 (credential activity counts), 072
(unrecognised client), 075 (organisation context inputs) · **Dataset:** [dataset-v1.md](../../ai/dataset-v1.md) (v2: §10) ·
**Features:** [features-v1.md](../../ai/features-v1.md) · **Model:** [model-iforest-v1.md](../../ai/model-iforest-v1.md) · **Design:** [ai-service-design.md](../../ai/ai-service-design.md) ·
**Service:** [`ai-service/`](../../../ai-service/README.md)

The contract between the Node backend (the only client) and the Python anomaly service. **The JSON Schemas in this folder are the
single source of truth**; the service's pydantic models (`ai-service/app/schemas.py`) mirror them, and both sides test against the same
example files.

| File                                                         | What                                                  |
| ------------------------------------------------------------ | ----------------------------------------------------- |
| [score-request.schema.json](score-request.schema.json)       | `POST /score` body                                    |
| [score-response.schema.json](score-response.schema.json)     | `POST /score` 200 answer                              |
| [health-response.schema.json](health-response.schema.json)   | `GET /health` 200 answer                              |
| [error.schema.json](error.schema.json)                       | every non-2xx answer                                  |
| [examples/](examples/)                                       | `<schema>.<valid\|invalid>.<case>.json`, one defect per invalid file |

## 1. Endpoints

| Method and path | Token    | Body                         | Success                     | Purpose                                          |
| --------------- | -------- | ---------------------------- | --------------------------- | ------------------------------------------------ |
| `GET /health`   | no       | none                         | 200 health-response         | Liveness and versions (nothing sensitive)        |
| `POST /score`   | **yes**  | score-request (JSON, ≤ 16 KB) | 200 score-response          | The anomaly score of one verification event      |

Every other path is `404 NOT_FOUND`; another method on a known path is `405 METHOD_NOT_ALLOWED` with `Allow` (`OPTIONS` too: there is
no CORS). The service listens on **127.0.0.1:5001** only (Decision 070).

## 2. Headers

| Header                     | Direction | Rule                                                                                                                                   |
| -------------------------- | --------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `X-UniVault-Service-Token` | request   | `POST /score`: the shared token (`AI_SERVICE_TOKEN` on both sides), compared in constant time. Missing or wrong → 401                   |
| `Content-Type`             | request   | `POST /score`: `application/json` (a `charset` parameter is fine); anything else → 415                                                 |
| `X-Request-ID`             | both      | Optional on the request; reused when it matches `^[A-Za-z0-9-]{8,64}$` (the backend's own request ids do), else a new UUID. Always on the answer and in `request_id` / `requestId` |
| `Cache-Control: no-store`  | response  | Every answer                                                                                                                           |
| `X-Content-Type-Options: nosniff` | response | Every answer                                                                                                                     |

Checks run in this order: token (401) → media type (415) → size (413) → validation (400) → score.

## 3. `POST /score`

### 3.1 Request

```json
{
  "contract_version": "1.2",
  "event": {
    "event_type": "rejected",
    "template_id": "employment-verification",
    "template_version": 1,
    "credential_type": "urn:univault:vct:EmploymentCredential:1",
    "hour_of_day": 10,
    "day_of_week": 3,
    "outcome": "rejected",
    "reason_codes": ["wrong_nonce"],
    "status_result": "active",
    "status_age_seconds": 0,
    "request_fetch_count": 1,
    "device_platform": "android",
    "fetch_after_create_ms": 24000,
    "response_after_fetch_ms": 41000,
    "verification_duration_ms": 6,
    "device_unrecognised": false
  },
  "context": {
    "org_sessions_1h": 9,
    "org_failures_1h": 7,
    "org_refusals_1h": 0,
    "org_failure_rate_24h": 0.11,
    "org_wrong_nonce_1h": 7,
    "org_status_stale_1h": 0,
    "org_fetch_limit_exceeded_1h": 0,
    "org_distinct_network_hints_1h": 2,
    "network_hint_sessions_1h": 7,
    "credential_verifications_1h": 1,
    "credential_distinct_verifiers_1h": 1,
    "org_unrecognised_device_1h": 0,
    "org_distinct_credentials_1h": 3,
    "org_seconds_since_last_session": 95
  }
}
```

Every field of the request's version is **required** (§6: the four 1.1 fields are required in 1.1 and 1.2 requests and refused in a
1.0 one; the two 1.2 fields are required in a 1.2 request and refused in 1.0 and 1.1 ones); "nullable" fields take `null` when they do not apply (the backend always sends every key). Unknown fields
anywhere → 400. No type coercion: `"10"` is not `10`, `true` is not `1`, `5.5` is not an integer.

**`event`**: one `verification_events` row ([verification-events.md §3](../../analytics/verification-events.md)), without identifiers.

| Field                      | Type, range                                     | From (backend)                                                       |
| -------------------------- | ----------------------------------------------- | -------------------------------------------------------------------- |
| `event_type`               | 11 codes (`VERIFICATION_EVENT_TYPES`)           | the event                                                            |
| `template_id`              | `^[a-z0-9][a-z0-9-]{0,62}$` or null             | the session's template; null for a refusal naming no session         |
| `template_version`         | 1–1000 or null                                  | the session's template version                                       |
| `credential_type`          | `^urn:[A-Za-z0-9:._-]{1,190}$` or null          | the event (only after the issuer signature passed)                   |
| `hour_of_day`              | 0–23                                            | `occurred_at` on the **Asia/Colombo** clock (UTC+05:30)               |
| `day_of_week`              | 0–6, **0 = Sunday**                             | the same (JavaScript `getUTCDay()` of the shifted time)              |
| `outcome`                  | 6 codes (`OUTCOME_OF`) or null                  | the event; null for non-final events                                 |
| `reason_codes`             | ≤ 10 unique codes from a fixed list of 53       | the event: the 38 `REASON_CODES`, the 6 refusal codes, the 8 wallet error codes + `wallet_error` |
| `status_result`            | 7 codes or null                                 | the status evidence (Decision 061)                                   |
| `status_age_seconds`       | 0–31 536 000 or null                            | the same                                                             |
| `request_fetch_count`      | 0–10 or null                                    | `verification_sessions.fetches`                                      |
| `device_platform`          | `android` \| `ios` \| `unknown` or null         | the `UniVault-Wallet` header (null = no wallet contact in this event) |
| `fetch_after_create_ms`    | 0–86 400 000 or null                            | the event                                                            |
| `response_after_fetch_ms`  | 0–86 400 000 or null                            | the event                                                            |
| `verification_duration_ms` | 0–600 000 or null                               | the event (verified / rejected only)                                 |
| `device_unrecognised` (1.1) | boolean or null                                | the event (schema version 3): the wallet header missing, its platform unknown or its version not in `backend/config/wallet-releases.json` (Decision 072); null = no wallet contact |

**`context`**: windows that END at the event's `occurred_at` (inclusive), computed by the backend from `verification_events` (index
`(org_id, occurred_at)`). For an event with no organisation the `org_*` values are 0.

| Field                           | Type, range        | Definition                                                                                          |
| ------------------------------- | ------------------ | --------------------------------------------------------------------------------------------------- |
| `org_sessions_1h`               | 0–1 000 000        | `session_created` of the organisation, last hour                                                    |
| `org_failures_1h`               | 0–1 000 000        | `rejected` of the organisation, last hour                                                           |
| `org_refusals_1h`               | 0–1 000 000        | `submission_refused` of the organisation, last hour                                                 |
| `org_failure_rate_24h`          | 0–1 (number)       | `rejected` / (`verified` + `rejected`), last 24 hours; 0 when there was neither                     |
| `org_wrong_nonce_1h`            | 0–1 000 000        | `rejected` with `wrong_nonce` in `reason_codes`, last hour                                          |
| `org_status_stale_1h`           | 0–1 000 000        | `rejected` with `status_stale` in `reason_codes`, last hour                                         |
| `org_fetch_limit_exceeded_1h`   | 0–1 000 000        | `request_fetch_limit_exceeded` of the organisation, last hour                                       |
| `org_distinct_network_hints_1h` | 0–1 000 000        | distinct non-null network hints in the organisation's events, last hour (a window across 00:00 UTC can count one network twice) |
| `network_hint_sessions_1h`      | 0–1 000 000 or null | distinct sessions (any organisation) with this event's network hint, last hour, same UTC day; null without a hint. The hint itself is never sent |
| `credential_verifications_1h` (1.1) | 1–1 000 000 or null | the event (schema version 3, Decision 071): presentations of this credential in the last hour, **this one included**, any verifier; null unless the event is `verified` / `rejected` with an identified credential (issuer signature and integrity passed). The credential is never sent, only the count |
| `credential_distinct_verifiers_1h` (1.1) | 1–1 000 000 or null | the same window: distinct verifier organisations among those presentations, this one included; null exactly when the count is |
| `org_unrecognised_device_1h` (1.1) | 0–1 000 000 (never null) | events of the organisation with `device_unrecognised = true`, last hour |
| `org_distinct_credentials_1h` (1.2) | 0–1 000 000 (never null) | the event (schema version 4, migration 0027, Decision 075): distinct credential activity hashes of the organisation in the last hour (`credential_activity`), this presentation included; 0 without an organisation. An approximation of distinct holders: it counts credentials, not people, and never holder identity ([credential-activity.md §2.1](../../security/credential-activity.md)). Only the count is sent |
| `org_seconds_since_last_session` (1.2) | 0–315 360 000 or null | the event (schema version 4): whole seconds since the organisation's previous `session_created` (never itself), capped at 10 years; **null for the organisation's first session ever** (and without an organisation) |

The point-in-time rule of the training data (every window includes the event itself and never a later event) is in
[dataset-v1.md §3](../../ai/dataset-v1.md).

**Left out of 1.0–1.2, and why** (any of them can come back as an additive 1.x field):

| Candidate                                  | Why not in 1.0                                                                                                     |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| `org`, `session`, `issuer_org`, `network_hint` | Identifiers (Decision 070): the service needs counts, not who                                                   |
| `wallet_version`                           | Version drift is not an anomaly: a model would learn "new release = suspicious". 1.1 sends `device_unrecognised` instead (released or not, Decision 072) |
| Device identity (fingerprint, installation id) | Tracking a holder's phone across verifiers; never collected (Decision 072)                                     |
| `handling_ms`, `request_object_ms`         | Always null in the synthetic training data (schema version 2 timings, not modelled by the generator)              |
| `org_age_days`, `org_verified`             | Computable live (`organisations.created_at`, `verifier_profiles.verification_status`) but **absent from the training dataset**: the generator has no organisation age or verification, so the trained model could not use them (training / serving skew). Add them together with a generator change |

### 3.2 Response (200)

```json
{
  "score": 0.9992,
  "is_anomaly": true,
  "threshold": 0.7,
  "model_version": "baseline-0",
  "reasons": [
    { "feature": "org_wrong_nonce_1h", "contribution": 0.4484 },
    { "feature": "org_failures_1h", "contribution": 0.2466 },
    { "feature": "network_hint_sessions_1h", "contribution": 0.2152 },
    { "feature": "reason_codes", "contribution": 0.0897 }
  ],
  "request_id": "0f8c2a51-6d3e-4b7a-9c1d-2e4f5a6b7c8d",
  "contract_version": "1.2"
}
```

- `score`: 0–1, 4 decimals. `is_anomaly` is **exactly** `score >= threshold`. `threshold`: with `iforest-v1` the model manifest's
  (0.6421: the lowest score with FPR ≤ 1 % on normal validation events, Decision 078); with `baseline-0`
  `AI_SERVICE_ANOMALY_THRESHOLD` (default 0.7).
- `reasons`: at most 5, largest first; `feature` is a request field name; `contribution` is that field's share of the evidence
  (the shares sum to 1 up to rounding); empty when nothing contributed. What "evidence" means depends on the model:
  - `baseline-0`: the summed weight of the rules that fired on that field.
  - `iforest-v1`: **approximate**. The largest robust z-score `|x − median| / IQR` (train medians) among the field's features, for
    fields at least one IQR from the median. Missing-value flags and the known credential families are never reasons. It says what is
    unusual about the event, not why the forest scored it ([model-iforest-v1.md §2.8](../../ai/model-iforest-v1.md)).
- `model_version` names the scorer: `iforest-v1` (the Isolation Forest, Decisions 077–080, loaded from `AI_MODEL_DIR`) or `baseline-0`
  (placeholder rules, development only, when no model is configured). A new model gets a new value; the contract does not change.
- `contract_version` **echoes the request's** (`"1.0"`, `"1.1"` or `"1.2"`).
- **Advisory** (Decision 069): the backend never changes a cryptographic outcome because of it.

## 4. `GET /health` (200)

```json
{ "status": "ok", "service": "univault-ai", "service_version": "0.4.0", "model_version": "iforest-v1", "contract_version": "1.2" }
```

`contract_version` here is the newest version the service implements; `model_version` is the scorer that answers `/score`
(`iforest-v1`, or `baseline-0` when no model is configured). Service 0.4.0 (13 Dec 2026) added the model; the contract is unchanged.

## 5. Errors

The Node backend's shape ([error-handler.ts](../../../backend/src/middleware/error-handler.ts)):

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Request validation failed",
    "details": [{ "path": "event.hour_of_day", "message": "Input should be less than or equal to 23", "code": "less_than_equal" }],
    "requestId": "0f8c2a51-6d3e-4b7a-9c1d-2e4f5a6b7c8d"
  }
}
```

| Status | `code`                   | `message` (fixed)                       | When                                                                    |
| ------ | ------------------------ | --------------------------------------- | ----------------------------------------------------------------------- |
| 400    | `VALIDATION_ERROR`       | Request validation failed               | Missing field, wrong type, out of range, bad code, unknown field, wrong `contract_version`, invalid JSON. `details[]`: `path` (dots, array indexes as numbers, `""` = the whole body), `message`, `code` (pydantic's error type); at most 50 |
| 401    | `UNAUTHENTICATED`        | A valid service token is required       | Token header missing or wrong                                           |
| 404    | `NOT_FOUND`              | Route not found                         | Unknown path (the path is not echoed)                                   |
| 405    | `METHOD_NOT_ALLOWED`     | Method not allowed on this route        | Wrong method, `OPTIONS` included                                         |
| 413    | `PAYLOAD_TOO_LARGE`      | Request body is too large               | Body over 16 384 bytes                                                  |
| 415    | `UNSUPPORTED_MEDIA_TYPE` | Content-Type must be application/json   | Any other media type                                                    |
| 500    | `INTERNAL_ERROR`         | An unexpected error occurred            | Anything unexpected: no stack trace, no exception message               |

An error never contains a value from the request (only field paths, including the name of an unknown field).

## 6. Versioning

- `contract_version` is in **every request and every response** (except errors, whose shape is the backend's). The service accepts
  exactly the versions it implements (now `"1.0"`, `"1.1"` and `"1.2"`); anything else is a 400 at `contract_version`. A response carries the
  request's version.
- **Per-version fields:** a field added in a minor version is required in requests of that version and later and refused (400, unknown
  field) in older ones, so a 1.0 request is exactly as valid as before and a 1.1 request cannot silently miss a feature. The schema
  expresses it with `allOf` / `if contract_version` (`then: required`, `else: not required`); `ScoreRequest` checks the same
  (`VERSION_FIELDS`, errors at `event.<name>` / `context.<name>`).
- **Additive change → minor** (1.0 → 1.1): a new optional response field, a new request field (required only for the new version,
  see above), a new code in an enum the service only reads. The service is deployed first; the backend switches its requests to the new
  version when it computes the new fields.
- **1.1** (9 Dec 2026): `event.device_unrecognised`, `context.credential_verifications_1h`, `context.credential_distinct_verifiers_1h`,
  `context.org_unrecognised_device_1h` (Decisions 071, 072); `baseline-0` gained four rules (`credential_multi_verifier`,
  `credential_reuse`, `unreleased_wallet`, `unrecognised_device_burst`); service version 0.2.0.
- **1.2** (12 Dec 2026): `context.org_distinct_credentials_1h` (integer 0–1 000 000, never null) and
  `context.org_seconds_since_last_session` (integer 0–315 360 000 or null), Decision 075; required in 1.2, refused in 1.0 and 1.1 (the
  schema's `allOf` has four rules: 1.1 / 1.2 require the 1.1 fields, 1.2 requires the 1.2 fields, 1.1 forbids the 1.2 fields, 1.0 forbids
  both sets). `baseline-0` is unchanged (it does not read them; a 1.2 request scores like its 1.1 twin); the service computes feature
  set v1 from them ([features-v1.md](../../ai/features-v1.md)); service version 0.3.0. **Diff:** the four schemas' `$id`s become
  `…:contract:1.2:…`, every `contract_version` enum gains `"1.2"`, the request schema's `context` gains the two properties and the two
  new `allOf` rules, the health example says 0.3.0 / 1.2.
- **1.2 addendum** (13 Dec 2026, Decision 086): the reason-code enum gains `holder_key_deactivated` (the holder key was
  deactivated by its issuer after a lost device, FR-WAL-04). A new code in an enum the service only reads; `baseline-0` does not
  read it, so no contract version change.
- **Breaking change → major** (1.x → 2.0): removing or renaming a field (`score` and `is_anomaly` are never renamed), changing a type,
  range or meaning, making a field required. The service then accepts both majors for one release.
- A change goes **schema first**, then examples, then `app/schemas.py`, then this page; the parity tests
  (`ai-service/tests/test_contract_parity.py`, `backend/test/ai-service-contract.test.ts`) fail until all agree. The backend test also
  fails when the backend gains a reason code, refusal, wallet error, event type or outcome the schema does not list.

## 7. Examples

`examples/` holds 83 files: 21 valid requests (13 of 1.0: 5 normal, 6 anomaly patterns, 2 range edges; 5 of 1.1 (`*.v11-*`): 2 normal,
3 anomaly patterns: credential multi-verifier, unrecognised device, repeated failures; 3 of 1.2 (`*.v12-*`): normal verified, first
session (seconds null, distinct 0), session burst), 43 invalid ones (one defect each, with the path the 400 must name in
`ai-service/tests/test_score_api.py`; 9 of them about the 1.1 fields, incl. a 1.0 request carrying one; 10 about the 1.2 fields: each
missing, negative, null, float, out of range or a string, a 1.2 request without a 1.1 field, and a 1.1 or 1.0 request carrying a 1.2
field), and valid / invalid responses (incl. a 1.2 response and one with contract version 1.3), health answers and errors. Use them for manual calls (`ai-service/README.md`, "Try it").
