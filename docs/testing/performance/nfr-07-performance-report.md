# NFR-07 performance report: end-to-end verification time

> **Generated** by `npm run perf:report` (scripts/perf/nfr07-report.mjs) — do not edit by hand; re-run it with the inputs below. Method: [nfr-07-measurement-plan.md](nfr-07-measurement-plan.md), Decision 067.

## 1. Verdict

Basis of the system-time target: **automated proxy** (no phone runs were given: the target is NOT yet judged on the phone; the automated figures are a lower bound without the phone, the screen and Expo Go).

| Target                             |     Limit | Measured | Verdict         |
| ---------------------------------- | --------: | -------: | --------------- |
| System time, median                | ≤ 3000 ms |  64.3 ms | ✅ PASS         |
| System time, p95                   | ≤ 5000 ms | 100.8 ms | ✅ PASS         |
| Verifier-visible (P5 + P6), median | ≤ 3000 ms |     – ms | ⚪ NOT MEASURED |

Human time (reading the request, biometric / PIN) is reported but never judged (plan §3).

## 2. Environment

|                            |                                                                                                                                  |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Commit                     | `7d3b2c5`                                                                                                                        |
| Generated                  | 2026-12-13T12:14:53.355Z                                                                                                         |
| PC (report)                | 13th Gen Intel(R) Core(TM) i7-13620H (16 logical cores), 15.7 GiB RAM, win32 10.0.26300 x64                                      |
| Node.js                    | v26.13.1                                                                                                                         |
| Benchmark run (employment) | commit `7d3b2c5`, 13th Gen Intel(R) Core(TM) i7-13620H, 15.7 GiB, Node v26.13.1, 30 runs after 5 warm-up, backend localhost:4300 |
| Benchmark run (employment) | commit `7d3b2c5`, 13th Gen Intel(R) Core(TM) i7-13620H, 15.7 GiB, Node v26.13.1, 30 runs after 5 warm-up, backend localhost:4300 |
| Phone                      | not given (--phone-model)                                                                                                        |
| Android                    | not given (--android)                                                                                                            |
| Expo Go                    | not given (--expo-go); JavaScript bundle in development mode                                                                     |
| Wallet build(s) in the log | –                                                                                                                                |
| Network                    | home Wi-Fi LAN (phone and PC on the same network)                                                                                |
| Backend                    | `npm run dev` on the development PC (PGlite on disk), Server-Timing on                                                           |

**Inputs:** `perf-results/auto/nfr07-employment-2026-12-13T12-12-43-722Z.csv`, `perf-results/auto/nfr07-employment-2026-12-13T12-14-46-342Z.csv` (in `perf-results/`, git-ignored).

## 3. Method (summary)

- **Phone:** the wallet's dev-only performance log (Diagnostics), `performance.now()`; P1 = QR decoded → review drawn with the vault's matches, P2 = Share → authorised, P3 = createPresentation, P4 = POST → answer read. The first verification after the app starts is **cold**.
- **Automated:** `npm run perf:e2e` (Node programmatic wallet, synthetic credentials, real HTTP against the running backend; warm-up runs excluded; rate limits respected by pacing outside the measured spans).
- **Portal:** dev-only display log; P6 = server `completed_at` → result drawn, on the server clock (offset from the status poll).
- **Statistics:** median, p95 by nearest rank, sample SD, 95 % CI of the mean (Student t below n = 30); derived metrics per run.

## 4. Results

### 4.1 Phone (n = 0)

Not measured yet: no `--phone` export was given (tester guide: docs/dev-log/evidence/s3-nfr07-performance-guide.md).

### 4.2 Automated benchmark (n = 60)

| Metric                                                |   n | Mean | Median |   p95 |  Min |   Max |   SD | 95 % CI of the mean |
| ----------------------------------------------------- | --: | ---: | -----: | ----: | ---: | ----: | ---: | ------------------- |
| Create session (staff)                                |  60 | 11.8 |   10.7 |  17.5 |  7.3 |  25.0 |  3.7 | 10.9 – 12.8         |
| Fetch + verify request object (P1 without the screen) |  60 | 21.7 |   19.2 |  39.4 | 11.3 |  46.5 |  8.0 | 19.7 – 23.7         |
| Request object built (server, Server-Timing)          |  60 | 18.8 |   16.8 |  33.0 |  9.7 |  41.4 |  6.9 | 17.0 – 20.5         |
| P3 createPresentation (Node)                          |  60 |  0.6 |    0.4 |   1.2 |  0.3 |   2.2 |  0.4 | 0.5 – 0.7           |
| P4 submission round trip                              |  60 | 43.8 |   42.6 |  69.9 | 19.5 |  87.7 | 16.2 | 39.7 – 47.9         |
| P5 backend handling (Server-Timing)                   |  60 | 41.0 |   40.4 |  67.7 | 17.9 |  81.5 | 15.4 | 37.1 – 44.9         |
| POST start → final status seen by staff               |  60 | 47.6 |   45.7 |  75.0 | 22.6 |  90.8 | 16.5 | 43.4 – 51.7         |
| **System time proxy** (fetch + verify + P3 + P4)      |  60 | 66.1 |   64.3 | 100.8 | 33.5 | 121.3 | 19.3 | 61.2 – 70.9         |

Outcomes: accepted 60.

**employment**

| Metric                                                |   n | Mean | Median |   p95 |  Min |   Max |   SD | 95 % CI of the mean |
| ----------------------------------------------------- | --: | ---: | -----: | ----: | ---: | ----: | ---: | ------------------- |
| Fetch + verify request object (P1 without the screen) |  60 | 21.7 |   19.2 |  39.4 | 11.3 |  46.5 |  8.0 | 19.7 – 23.7         |
| P3 createPresentation (Node)                          |  60 |  0.6 |    0.4 |   1.2 |  0.3 |   2.2 |  0.4 | 0.5 – 0.7           |
| P4 submission round trip                              |  60 | 43.8 |   42.6 |  69.9 | 19.5 |  87.7 | 16.2 | 39.7 – 47.9         |
| P5 backend handling (Server-Timing)                   |  60 | 41.0 |   40.4 |  67.7 | 17.9 |  81.5 | 15.4 | 37.1 – 44.9         |
| **System time proxy** (fetch + verify + P3 + P4)      |  60 | 66.1 |   64.3 | 100.8 | 33.5 | 121.3 | 19.3 | 61.2 – 70.9         |

### 4.3 Verifier side (portal n = 0)

P6 not measured: no `--portal` copy was given.

| Metric                                         |   n | Mean | Median |  p95 |  Min |  Max |   SD | 95 % CI of the mean |
| ---------------------------------------------- | --: | ---: | -----: | ---: | ---: | ---: | ---: | ------------------- |
| P5 backend handling (automated, Server-Timing) |  60 | 41.0 |   40.4 | 67.7 | 17.9 | 81.5 | 15.4 | 37.1 – 44.9         |
| P6 completed → result shown (portal)           |   0 |    – |      – |    – |    – |    – |    – | –                   |
| **Verifier-visible** (P6 + median P5)          |   0 |    – |      – |    – |    – |    – |    – | –                   |

### 4.4 Anomaly scoring: added latency (Decision 082)

Stored anomaly results: scored:suspicious 30, not_scored:disabled 30.

| Metric                                              |   n | Mean | Median |   p95 |  Min |   Max |   SD | 95 % CI of the mean |
| --------------------------------------------------- | --: | ---: | -----: | ----: | ---: | ----: | ---: | ------------------- |
| AI call inside the handling (AI on, stored latency) |  30 |  9.2 |    8.0 |  15.0 |  6.0 |  18.0 |  3.1 | 8.1 – 10.3          |
| P5 backend handling, AI on                          |  30 | 51.7 |   46.8 |  76.8 | 34.0 |  81.5 | 12.4 | 47.3 – 56.1         |
| P5 backend handling, AI off (disabled)              |  30 | 30.3 |   27.6 |  47.5 | 17.9 |  59.3 |  9.7 | 26.8 – 33.8         |
| System time proxy, AI on                            |  30 | 76.6 |   75.1 | 109.6 | 47.6 | 121.3 | 15.9 | 70.9 – 82.2         |
| System time proxy, AI off                           |  30 | 55.6 |   49.1 |  83.2 | 33.5 | 100.8 | 16.7 | 49.6 – 61.6         |

**Added latency** (P5 handling, AI on − AI off): median 19.2 ms, p95 29.3 ms. The AI call is bounded by `AI_SERVICE_TIMEOUT_MS` (300 ms) and answered at once by the circuit breaker when the service is down; the outcome is the same either way (advisory only).

## 5. Discussion

- **Polling:** the portal asks every 2 s (Decision 042), so P6 holds up to 2 s of waiting by design (about 1 s on average) plus one round trip; it dominates the verifier-visible time. Push (WebSocket / SSE) would remove it at the cost of a connection per screen.
- **Expo Go development build:** the phone figures include the development-mode JavaScript bundle and Expo Go's overhead; a release build is expected to be faster (pessimistic figures).
- **LAN vs cloud:** P4 and P6 contain one LAN round trip of a few ms; over a mobile network to a cloud backend each round trip costs tens to hundreds of ms, P1 (two GETs) and P4 (one POST) grow accordingly.
- **Human time excluded:** reading the request and authorising with a biometric / PIN usually take longer than the whole system time; they are reported (holder-visible) but are the holder's, not UniVault's.
- **Automated vs phone:** the automated wallet runs createPresentation on a PC (JIT) and has no screen; its system time is a lower bound of the phone's.

## 6. Threats to validity

- One phone, one PC, one network; no spread across devices or network conditions.
- The tester knows the flow (short reading and authorisation times; excluded anyway).
- The benchmark paces requests for the rate limits: the pauses are outside the measured spans, but warm caches between runs may differ from a real counter.
- Verifier-visible time adds the MEDIAN backend handling to each portal timing: P5 and P6 are not linked per session (P5 is small against P6).
- The clock offset of P6 has an error of up to half a status round trip.
- 20 phone runs give a p95 by nearest rank from the 19th value: indicative, not precise.

## 7. Next steps

- Sprint 4/5: repeat with a **release build** (development build or store build, Hermes bytecode) and the backend on the **cloud host** over a mobile network; compare with these LAN figures.
- If the verifier-visible target is missed: a shorter poll while a response is expected, or push for the live screen.
- Link P5 and P6 per session (reference) when the portal copy is extended, instead of the median.
