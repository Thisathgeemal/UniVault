# Evidence guide: crypto benchmark on a phone (S2, 30 Nov 2026)

Measures the wallet's cryptography on a real phone and fills
[mobile-crypto-performance.md](../../testing/mobile-crypto-performance.md). Synthetic data only. Save each file in this folder under
the name given.

## Before you start

1. Phone and PC on the same Wi-Fi, as in [wallet/README.md](../../../wallet/README.md). No backend is needed.
2. Phone: **battery saver off**, charged above 50 % and not charging, cool, other apps closed, screen timeout 10 minutes
   (the wallet locks when the screen turns off).
3. Set up the wallet first (PIN), in the same Expo Go app.
4. **The flag and production mode** (PowerShell):

   ```powershell
   cd wallet
   npm run build:deps
   $env:EXPO_PUBLIC_CRYPTO_BENCHMARK = 'true'
   npx expo start --no-dev --minify --clear
   ```

   Scan the QR code with Expo Go. Keep the flag out of `.env`.

## Steps

| #   | Step             | What to do and capture                                                                                                               | File name                           |
| --- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------- |
| 1   | Bundle check     | PC: `cd wallet; npm run check:benchmark-bundle`: "without the flag … found: 0", "with the flag … 7 of 7", OK                         | `s2-bench-bundle-check.png`         |
| 2   | PC baseline      | PC: `cd crypto-core; npm run bench`: the table                                                                                       | `s2-bench-pc.png`                   |
| 3   | Open it          | Phone: Settings → Diagnostics (only "Crypto benchmark" is there: production mode) → Crypto benchmark; no red "Development mode" line | `s2-bench-open.jpg` (photo)         |
| 4   | Run              | 30 runs → **Run benchmark**. Do not touch the phone; it takes a few minutes                                                          | `s2-bench-running.jpg` (photo)      |
| 5   | Results          | Every row has figures, none "Failed"; Compatibility: all Pass                                                                        | `s2-bench-results.jpg` (photo)      |
| 6   | Share            | **Share results** → send the text to yourself → save it                                                                              | `s2-bench-<model>-30.md`            |
| 7   | Again            | Run twice more (30 runs), share each: the medians should agree within about 10 %                                                     | `s2-bench-<model>-30-2.md`, `-3.md` |
| 8   | Development mode | Optional, for the report's remark: `npm start` with the flag, run once, share. `__DEV__` is true, the times are higher               | `s2-bench-<model>-dev.md`           |
| 9   | Without the flag | `Remove-Item Env:EXPO_PUBLIC_CRYPTO_BENCHMARK`, `npx expo start --no-dev --minify --clear`: Settings has no Developer section        | `s2-bench-no-flag.jpg` (photo)      |

**Photos with another phone:** in production mode the wallet blocks screenshots on purpose.

## After the run

1. Fill the phone columns of sections 4, 5.1 and 5.2 from the shared text (the run with the middle "Verify received credential") and write section 7.
2. **scrypt outside 250–500 ms:** [wallet-pin.md](../../security/wallet-pin.md) §5 says what to change.
3. **A target missed:** section 6 of the report names the next optimisation (native SHA-256 for portraits).
4. A compatibility check that fails is an issue: record it in [sprint-2.md](../sprint-2.md).
5. Put the RS256 figure into [comparison-notes.md](../../thesis/comparison-notes.md) §2.15.
6. Remove the flag from the shell (step 9). Never set it for a release build.
