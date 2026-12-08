# Evidence guide: NFR-07 performance measurement (8 Dec 2026)

A step-by-step script for the tester with a real Android phone. What is measured and why is in
[nfr-07-measurement-plan.md](../../testing/performance/nfr-07-measurement-plan.md) (Decision 067); the generated results are in
[nfr-07-performance-report.md](../../testing/performance/nfr-07-performance-report.md). Save every screenshot **in this folder** under the exact name given (`.png`). Commands are for **PowerShell** from the
repository root unless a `cd` is shown.

**Privacy:** only synthetic seed holders and test-issued credentials. The phone log and the portal timings hold durations, the template, the credential type and the outcome: never claims, nonces,
`state`, addresses, tokens or ids. Never show a password, the wallet PIN, a `.env` file or a terminal with a token in a screenshot. Never disable a rate limit for a measurement.

## Before you start

1. Backend on the LAN address, as for the e2e runs: `backend/.env` with `PUBLIC_BASE_URL=http://<LAN IP>:4000` and the passphrase; `cd backend; npm run keys:init; npm run db:seed; npm run dev`.
   `VERIFICATION_SERVER_TIMING` empty (= on in development). Leave the rate limits at their defaults.
2. `cd verifier-portal; npm run dev` (http://localhost:5174, a **development** server: the timing log exists only there) and `cd issuer-portal; npm run dev` if credentials must be issued.
3. Wallet: `wallet/.env` with `EXPO_PUBLIC_API_BASE_URL=http://<LAN IP>:4000/api/v1`; `cd wallet; npx expo start -c`; open it in Expo Go (a development build: the log is dev-only). Phone on mains power or
   above 50 % battery, battery saver off, other apps closed.
4. The wallet holds a valid **Employment** credential (Serendib Trading), a **KYC** credential (Bank A, adult `KYC-REC-0004`) and that KYC credential serves the age checks too. Issue them as in the e2e guides.
5. Write down for the report: phone model, Android version, Expo Go version, Wi-Fi network (same LAN as the PC), PC model, the commit (`git rev-parse --short HEAD`).

## 1. Plan (screenshot `s3-perf-plan.png`)

Open the measurement plan's phase table (§2) in the editor or browser. Screenshot: **`s3-perf-plan.png`**.

## 2. Turn the phone log on (screenshot `s3-perf-wallet-toggle.png`)

1. Wallet → Settings → **Diagnostics** → **Performance log**.
2. Turn the switch **on**. If the count is not 0, tap **Clear** and confirm.
3. Screenshot with the switch on and the count 0: **`s3-perf-wallet-toggle.png`**.

## 3. Phone runs (at least 20)

| Template                | Verifier account (portal :5174)   | Runs   |
| ----------------------- | --------------------------------- | ------ |
| Employment verification | `verifier-officer@bank-a.example` | **10** |
| KYC verification (v2)   | `verifier-officer@bank-a.example` | **5**  |
| Age verification (18+)  | `officer@ceylon-mobile.example`   | **5**  |

For each run:

1. Portal → **New verification** → the template → start. The QR code appears.
2. Wallet → Scan → scan the code. Read the review screen at a normal pace → **Continue** → **Share** → fingerprint (or PIN).
3. Wait until the wallet shows the outcome and the portal shows the final panel. Do not change optional claims (leave them off).
4. Start the next run from the portal's **New verification** button.

**Cold run:** the first run after the app starts (Expo Go closed from the recent apps and opened again) is marked **cold** in the log automatically. Do **one** cold run per template at the start of its
block, the rest warm. Keep the phone unlocked between runs; a run interrupted by a lock or a decline is recorded as abandoned and left out of the statistics (do another one).

## 4. Export the phone log (screenshot `s3-perf-wallet-export.png`)

1. Diagnostics → Performance log: the count is ≥ 20, "Latest" shows the last run's phases. Screenshot: **`s3-perf-wallet-export.png`**.
2. Tap **Export**. The share sheet offers the JSON text (`"kind": "univault-nfr07-phone"`). Get it to the PC by **one** of:
   - **Share sheet → e-mail to yourself / Google Drive / Quick Share**, then save the attachment;
   - **Share sheet → a notes app**, copy the text on the PC (e.g. Keep on the web) into a file;
   - **USB:** share to "Save to Files" (Downloads), then copy the file from the phone over the USB cable.
3. Save it as `perf-results/phone/nfr07-phone-<YYYY-MM-DD>.json` (the folder is git-ignored; create it if needed). Check it is valid JSON and holds `runs`.

## 5. Copy the portal timings

1. In the verifier portal's last final panel (development server only) click **Copy timings**. The button says how many were copied.
2. Paste into `perf-results/portal/nfr07-portal-<YYYY-MM-DD>.json` (`"kind": "univault-nfr07-portal"`). The timings live in the page's memory: copy them **before** reloading the page. If you
   used both verifier accounts in different tabs, copy each tab into its own file.

## 6. Server-Timing (screenshot `s3-perf-server-timing.png`)

The backend sends its own times as `Server-Timing: request;dur=…` and `handling;dur=…` on the wallet's two calls (development only). The wallet makes those calls, not a browser, so take the screenshot
of the benchmark's summary line for the server's handling time (step 7) or of the report's P5 row. Screenshot: **`s3-perf-server-timing.png`** (durations only on screen).

## 7. Automated runs (screenshot `s3-perf-auto-run.png`)

With the backend still running (step 1), from the repository root, one template at a time:

```powershell
npm run perf:e2e -- --runs 30 --base-url http://localhost:4000 --template employment
npm run perf:e2e -- --runs 30 --base-url http://localhost:4000 --template kyc-v2
npm run perf:e2e -- --runs 30 --base-url http://localhost:4000 --template age
```

Each run issues its own test credential to a synthetic holder, paces itself under the rate limits (about 2 s per run) and writes `perf-results/auto/nfr07-<template>-<time>.csv` plus a `.json` with the
environment. The seed staff password comes from `SEED_STAFF_PASSWORD` (or `--password`; never in a screenshot). Screenshot of the summary at the end of one run: **`s3-perf-auto-run.png`**.

## 8. Report (screenshots `s3-perf-report-table.png`, `s3-perf-report-target.png`, `s3-perf-charts.png`)

```powershell
npm run perf:report -- --phone perf-results/phone/nfr07-phone-<date>.json --portal perf-results/portal/nfr07-portal-<date>.json --auto perf-results/auto/nfr07-employment-<time>.csv perf-results/auto/nfr07-kyc-v2-<time>.csv perf-results/auto/nfr07-age-<time>.csv --phone-model "<model>" --android "<version>" --expo-go "<version>"
```

It writes `docs/testing/performance/nfr-07-performance-report.md` (commit it) and `perf-results/nfr-07-report.html` (box plots and histograms, git-ignored).

- Open the Markdown report: the per-phase table (median, p95, mean, SD, 95% CI, n). Screenshot: **`s3-perf-report-table.png`**.
- The target section (system time median ≤ 3000 ms, p95 ≤ 5000 ms; verifier-visible median ≤ 3000 ms) with its PASS / FAIL lines. Screenshot: **`s3-perf-report-target.png`**.
- Open the HTML file in a browser: the box plots and histograms. Screenshot: **`s3-perf-charts.png`**.

## 9. Tests (screenshot `s3-perf-tests.png`)

```powershell
npm run test:perf
```

All tests pass (statistics and report). Screenshot: **`s3-perf-tests.png`**.

## Afterwards

- Wallet → Diagnostics → Performance log: **Clear**, then turn the switch **off**.
- Fill in the report's environment fields if they were not given on the command line; note anything unusual (a slow network moment, a retried run) in the report's notes.

## Screenshot checklist

| File                        | Shows                                                      |
| --------------------------- | ---------------------------------------------------------- |
| `s3-perf-plan.png`          | the measurement plan's phase table                         |
| `s3-perf-wallet-toggle.png` | Diagnostics → Performance log, switch on, count 0          |
| `s3-perf-wallet-export.png` | the log with ≥ 20 runs and the latest run's phases         |
| `s3-perf-auto-run.png`      | the end of one `perf:e2e` run (median / p95 per phase)     |
| `s3-perf-report-table.png`  | the report's per-phase table                               |
| `s3-perf-report-target.png` | the report's target verdicts                               |
| `s3-perf-charts.png`        | the HTML report's box plots and histograms                 |
| `s3-perf-server-timing.png` | the server's handling time (Server-Timing), durations only |
| `s3-perf-tests.png`         | `npm run test:perf` passing                                |
