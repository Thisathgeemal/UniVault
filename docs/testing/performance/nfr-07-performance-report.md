# NFR-07 performance report: end-to-end verification time

> **Generated** by `npm run perf:report` (scripts/perf/nfr07-report.mjs) — do not edit by hand; re-run it with the inputs below. Method: [nfr-07-measurement-plan.md](nfr-07-measurement-plan.md), Decision 067.

## 1. Verdict

Basis of the system-time target: **automated proxy** (no phone runs were given: the target is NOT yet judged on the phone; the automated figures are a lower bound without the phone, the screen and Expo Go).

| Target                             |     Limit | Measured | Verdict         |
| ---------------------------------- | --------: | -------: | --------------- |
| System time, median                | ≤ 3000 ms | 199.3 ms | ✅ PASS         |
| System time, p95                   | ≤ 5000 ms | 343.4 ms | ✅ PASS         |
| Verifier-visible (P5 + P6), median | ≤ 3000 ms |     – ms | ⚪ NOT MEASURED |

Human time (reading the request, biometric / PIN) is reported but never judged (plan §3).

## 2. Environment

|                            |                                                                                                                                  |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Commit                     | `481256e`                                                                                                                        |
| Generated                  | 2026-12-08T19:12:43.474Z                                                                                                         |
| PC (report)                | 13th Gen Intel(R) Core(TM) i7-13620H (16 logical cores), 15.7 GiB RAM, win32 10.0.26300 x64                                      |
| Node.js                    | v26.13.1                                                                                                                         |
| Benchmark run (employment) | commit `481256e`, 13th Gen Intel(R) Core(TM) i7-13620H, 15.7 GiB, Node v26.13.1, 30 runs after 5 warm-up, backend localhost:4140 |
| Phone                      | not given (--phone-model)                                                                                                        |
| Android                    | not given (--android)                                                                                                            |
| Expo Go                    | not given (--expo-go); JavaScript bundle in development mode                                                                     |
| Wallet build(s) in the log | –                                                                                                                                |
| Network                    | home Wi-Fi LAN (phone and PC on the same network)                                                                                |
| Backend                    | `npm run dev` on the development PC (PGlite on disk), Server-Timing on                                                           |

**Inputs:** `perf-results/auto/nfr07-employment-2026-12-08T19-12-32-325Z.csv` (in `perf-results/`, git-ignored).

## 3. Method (summary)

- **Phone:** the wallet's dev-only performance log (Diagnostics), `performance.now()`; P1 = QR decoded → review drawn with the vault's matches, P2 = Share → authorised, P3 = createPresentation, P4 = POST → answer read. The first verification after the app starts is **cold**.
- **Automated:** `npm run perf:e2e` (Node programmatic wallet, synthetic credentials, real HTTP against the running backend; warm-up runs excluded; rate limits respected by pacing outside the measured spans).
- **Portal:** dev-only display log; P6 = server `completed_at` → result drawn, on the server clock (offset from the status poll).
- **Statistics:** median, p95 by nearest rank, sample SD, 95 % CI of the mean (Student t below n = 30); derived metrics per run.

## 4. Results

### 4.1 Phone (n = 0)

Not measured yet: no `--phone` export was given (tester guide: docs/dev-log/evidence/s3-nfr07-performance-guide.md).

### 4.2 Automated benchmark (n = 30)

| Metric                                                |   n |  Mean | Median |   p95 |  Min |   Max |   SD | 95 % CI of the mean |
| ----------------------------------------------------- | --: | ----: | -----: | ----: | ---: | ----: | ---: | ------------------- |
| Create session (staff)                                |  30 |  61.1 |   54.6 | 124.0 | 30.7 | 154.4 | 28.4 | 51.0 – 71.3         |
| Fetch + verify request object (P1 without the screen) |  30 |  83.6 |   67.6 | 180.6 | 29.0 | 230.0 | 46.6 | 66.9 – 100.2        |
| Request object built (server, Server-Timing)          |  30 |  56.8 |   41.1 | 129.0 | 16.9 | 186.8 | 37.5 | 43.4 – 70.2         |
| P3 createPresentation (Node)                          |  30 |   2.3 |    1.4 |   6.0 |  0.9 |   6.3 |  1.7 | 1.7 – 2.9           |
| P4 submission round trip                              |  30 | 128.5 |  110.1 | 250.7 | 60.8 | 263.1 | 51.5 | 110.0 – 146.9       |
| P5 backend handling (Server-Timing)                   |  30 | 100.1 |   85.3 | 208.6 | 48.8 | 217.8 | 45.9 | 83.7 – 116.5        |
| POST start → final status seen by staff               |  30 | 164.0 |  138.5 | 318.7 | 80.0 | 323.8 | 63.6 | 141.2 – 186.7       |
| **System time proxy** (fetch + verify + P3 + P4)      |  30 | 214.3 |  199.3 | 343.4 | 90.8 | 430.6 | 73.8 | 187.9 – 240.8       |

Outcomes: accepted 30.

**employment**

| Metric                                                |   n |  Mean | Median |   p95 |  Min |   Max |   SD | 95 % CI of the mean |
| ----------------------------------------------------- | --: | ----: | -----: | ----: | ---: | ----: | ---: | ------------------- |
| Fetch + verify request object (P1 without the screen) |  30 |  83.6 |   67.6 | 180.6 | 29.0 | 230.0 | 46.6 | 66.9 – 100.2        |
| P3 createPresentation (Node)                          |  30 |   2.3 |    1.4 |   6.0 |  0.9 |   6.3 |  1.7 | 1.7 – 2.9           |
| P4 submission round trip                              |  30 | 128.5 |  110.1 | 250.7 | 60.8 | 263.1 | 51.5 | 110.0 – 146.9       |
| P5 backend handling (Server-Timing)                   |  30 | 100.1 |   85.3 | 208.6 | 48.8 | 217.8 | 45.9 | 83.7 – 116.5        |
| **System time proxy** (fetch + verify + P3 + P4)      |  30 | 214.3 |  199.3 | 343.4 | 90.8 | 430.6 | 73.8 | 187.9 – 240.8       |

### 4.3 Verifier side (portal n = 0)

P6 not measured: no `--portal` copy was given.

| Metric                                         |   n |  Mean | Median |   p95 |  Min |   Max |   SD | 95 % CI of the mean |
| ---------------------------------------------- | --: | ----: | -----: | ----: | ---: | ----: | ---: | ------------------- |
| P5 backend handling (automated, Server-Timing) |  30 | 100.1 |   85.3 | 208.6 | 48.8 | 217.8 | 45.9 | 83.7 – 116.5        |
| P6 completed → result shown (portal)           |   0 |     – |      – |     – |    – |     – |    – | –                   |
| **Verifier-visible** (P6 + median P5)          |   0 |     – |      – |     – |    – |     – |    – | –                   |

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
