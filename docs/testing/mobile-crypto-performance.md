# Performance of the wallet's cryptography on a phone

**Sprint:** 2 · **Requirements:** NFR-07 (performance), NFR-01 · **Decisions:** 025, 027, 028, 030
**Code:** `crypto-core/src/bench` (operations, vectors, method, targets), `wallet/src/benchmark`, `crypto-core/bench`
**Tests:** `crypto-core/test/bench.test.ts`, `optimisations.test.ts`, `wallet/test/benchmark.test.tsx`
**How to measure:** [s2-crypto-bench-guide.md](../dev-log/evidence/s2-crypto-bench-guide.md)

**Status (30 Nov 2026): the PC columns are measured; the phone columns are empty until the run on a phone.** Cells with `…` are
to be filled from the text of "Share results".

## 1. Method

- **The same code on both:** `@univault/crypto-core/bench` has the list of operations, the test vectors and the runner. The phone
  runs it in Settings → Diagnostics → Crypto benchmark, the PC with `npm run bench` in `crypto-core/`.
- **Correct before fast:** each operation first checks itself on the device against known values (section 2). A failed check is
  reported as failed and never timed.
- **Runs:** warm-up (5; scrypt 1; key generation 2), then N timed runs (30; scrypt 5; key generation 10). N can be 10, 30 or 100 on the phone
  and anything with `--runs`; scrypt and key generation never more than their defaults.
- **Reported:** minimum, median, 95th percentile (nearest rank) and maximum, in milliseconds. With 30 runs the 95th percentile is
  the 29th value; with 5 or 10 it is the maximum.
- **Clock:** `performance.now()` (monotonic; React Native provides it on Hermes). Without it, `Date.now()` with whole milliseconds; the
  environment table says which, and the compatibility check measures its smallest step.
- **Short operations** (a disclosure's hash, a salt) are called 20 times per sample; the sample is divided by 20.
- **One at a time**, with a timer turn between runs, so that the screen can draw; the pause is never inside a sample.
- **Data:** two synthetic credentials with every claim of the schemas and a portrait of exactly 40 KB (the largest allowed, Decision
  020), so the figures are the worst case. Their issuer keys were thrown away; they are bound to the published key of RFC 6979
  A.2.5, which protects nothing. Nothing is stored; the shared text holds figures and versions only.
- **Not in the figures:** the network, the secure store (reading a holder key to sign adds to "KB-JWT create"), drawing, the fingerprint.

## 2. What is checked before it is timed

| Operation           | Known values                                                                           |
| ------------------- | -------------------------------------------------------------------------------------- |
| SHA-256             | FIPS 180-4 examples; native = JavaScript for 40 KB                                     |
| Base64URL           | RFC 4648 sections 5 and 10                                                             |
| RS256               | Wycheproof signatures, good and bad (Decision 030); one OpenSSL signature per key size |
| ES256               | RFC 6979 A.2.5 (key and signature of "sample"), a changed message                      |
| KB-JWT              | RFC 9901 section 5.2; a wrong nonce is refused                                         |
| AES-256-GCM         | Test cases 13 to 16 of the GCM specification, both ways                                |
| scrypt              | RFC 7914 section 12                                                                    |
| Credential decoding | Claim names, type, portrait length                                                     |
| Received credential | Accepted with all claims; a changed disclosure and another issuer are refused          |

## 3. Targets

The targets are for the **median on the holder's phone**. NFR-07 asks for a wallet that responds without noticeable waiting (its exact wording is in
the mid-point report (verify)). The usual limits from usability work are 0.1 s (feels instant), 1 s (the flow of thought is kept)
and 10 s (attention is lost) (verify the source before the thesis). They are in `crypto-core/src/bench/targets.ts`.

| Operation                    | Target     | Why                                                                                                                    |
| ---------------------------- | ---------- | ---------------------------------------------------------------------------------------------------------------------- |
| Verify a received credential | ≤ 300 ms   | Part of "Adding your credential…", which is shown for at least 600 ms: the check must not be what the holder waits for |
| RS256 verify                 | ≤ 100 ms   | The largest step that cannot be divided: the JavaScript thread stands still for it                                     |
| KB-JWT create                | ≤ 50 ms    | Between the fingerprint and the answer to the verifier: should feel instant with signing and the network               |
| AES-GCM 40 KB                | ≤ 50 ms    | One file per credential; opening a detail must feel instant                                                            |
| scrypt PIN hash              | 250–500 ms | Must be slow for somebody who guesses (Decision 025) and bearable for the holder; outside the range is flagged         |
| SHA-256 of a disclosure      | ≤ 1 ms     | A credential has up to 16 of them                                                                                      |

## 4. Environment

| Item          | Phone                           | PC                                                |
| ------------- | ------------------------------- | ------------------------------------------------- |
| Device        | …                               | Laptop, 13th Gen Intel Core i7-13620H, Windows 11 |
| System        | …                               | win32 x64                                         |
| App           | …                               | –                                                 |
| Expo SDK      | …                               | –                                                 |
| React Native  | …                               | –                                                 |
| Engine        | …                               | Node.js 26.13.1 (V8 14.6)                         |
| `__DEV__`     | … (must be false)               | –                                                 |
| Minified      | … (false in Expo Go, section 8) | no                                                |
| Battery saver | … (by hand), charging …         | mains power                                       |
| Date          | …                               | 30 Nov 2026                                       |

## 5. Results

### 5.1 Phone and PC (ms)

PC: `npm run bench`, 30 runs, after the optimisations of section 6. "PC, no JIT" is the same on V8 with its compilers off
(`npm run bench:interpreter`): **closer to Hermes, which has no JIT, but not a phone**; big-integer, hash and cipher code that is native in V8 stays fast.

| Operation                                                 | Target  | Phone median | Phone p95 | Phone status | PC median  | PC p95 | PC, no JIT median | PC, no JIT p95 |
| --------------------------------------------------------- | ------- | ------------ | --------- | ------------ | ---------- | ------ | ----------------- | -------------- |
| SHA-256 of a disclosure (JavaScript)                      | ≤ 1     | …            | …         | …            | 0.0062     | 0.0129 | 0.0850            | 0.10           |
| SHA-256 of 40 KB (JavaScript)                             | –       | …            | …         | …            | 0.23       | 0.25   | 25.9              | 27.7           |
| SHA-256 of a disclosure (native)                          | –       | …            | …         | …            | 0.0020     | 0.0033 | 0.0021            | 0.0026         |
| SHA-256 of 40 KB (native)                                 | –       | …            | …         | …            | 0.0285     | 0.0398 | 0.0312            | 0.0326         |
| Base64URL encode 40 KB                                    | –       | …            | …         | …            | 0.33       | 0.63   | 1.72              | 2.02           |
| Base64URL decode 40 KB                                    | –       | …            | …         | …            | 0.21       | 0.28   | 2.22              | 2.53           |
| Salt (128 random bits)                                    | –       | …            | …         | …            | 0.0015     | 0.0022 | 0.0027            | 0.0030         |
| Decode SD-JWT (Employment, 40 KB portrait)                | –       | …            | …         | …            | 0.93       | 0.98   | 51.4              | 62.0           |
| Decode and check disclosures (Employment, 40 KB portrait) | –       | …            | …         | …            | 0.96       | 1.39   | 50.8              | 55.2           |
| Decode SD-JWT (KYC, 40 KB portrait)                       | –       | …            | …         | …            | 0.98       | 1.12   | 51.9              | 66.7           |
| Decode and check disclosures (KYC, 40 KB portrait)        | –       | …            | …         | …            | 1.00       | 1.25   | 52.0              | 71.1           |
| RS256 verify (2048 bits)                                  | ≤ 100   | …            | …         | …            | 0.0881     | 0.0989 | 0.17              | 0.19           |
| RS256 verify (3072 bits)                                  | ≤ 100   | …            | …         | …            | 0.17       | 0.20   | 0.26              | 0.38           |
| ES256 key pair and thumbprint (not stored)                | –       | …            | …         | …            | 0.66       | 0.92   | 1.08              | 1.41           |
| ES256 sign                                                | –       | …            | …         | …            | 0.67       | 0.97   | 2.13              | 3.84           |
| ES256 verify                                              | –       | …            | …         | …            | 2.49       | 2.94   | 3.91              | 5.02           |
| Choose 2 claims (40 KB portrait kept back)                | –       | …            | …         | …            | 1.13       | 1.96   | 51.4              | 59.2           |
| KB-JWT create                                             | ≤ 50    | …            | …         | …            | 0.76       | 1.47   | 3.60              | 4.92           |
| KB-JWT verify (verifyKeyBinding)                          | –       | …            | …         | …            | 2.75       | 3.87   | 5.51              | 7.44           |
| AES-256-GCM encrypt 40 KB (native)                        | ≤ 50    | …            | …         | …            | 0.0726     | 0.14   | 0.0712            | 0.13           |
| AES-256-GCM decrypt 40 KB (native)                        | ≤ 50    | …            | …         | …            | 0.0717     | 0.17   | 0.0717            | 0.0926         |
| Vault file: seal 40 KB                                    | –       | …            | …         | …            | phone only | –      | –                 | –              |
| Vault file: open 40 KB                                    | –       | …            | …         | …            | phone only | –      | –                 | –              |
| scrypt PIN hash (N=4096, r=8, p=1)                        | 250–500 | …            | …         | …            | 12.5       | 13.1   | 4921              | 5207           |
| Verify received credential (Employment, 40 KB portrait)   | ≤ 300   | …            | …         | …            | 1.15       | 1.38   | 52.8              | 68.8           |
| Verify received credential (KYC, 40 KB portrait)          | ≤ 300   | …            | …         | …            | 1.19       | 1.34   | 53.8              | 106            |

The PC is far below the range of the PIN hash, as expected: the parameters are for phones ([wallet-pin.md](../security/wallet-pin.md) §5).
**"PC, no JIT" needs seconds for scrypt:** if the phone is over 500 ms too, the PIN parameters are the first thing to look at.

### 5.2 Compatibility

| Check                                     | Must be                                      | Phone | Details |
| ----------------------------------------- | -------------------------------------------- | ----- | ------- |
| `crypto.getRandomValues` from expo-crypto | pass                                         | …     | …       |
| BigInt arithmetic                         | pass                                         | …     | …       |
| TextEncoder and TextDecoder               | pass (Sinhala, strict mode)                  | …     | …       |
| Base64URL                                 | pass (own helper; `atob`, `btoa` are unused) | …     | …       |
| `Intl.Collator('si')`                     | pass (nine Sinhala names in order)           | …     | …       |
| `performance.now()` resolution            | pass (a step of 0.1 ms or less)              | …     | …       |
| Native AES-256-GCM                        | pass                                         | …     | …       |
| Native SHA-256                            | pass                                         | …     | …       |

## 6. Optimisations (30 Nov 2026)

Each is proved to change nothing but the time: `crypto-core/test/optimisations.test.ts` compares results **and errors** with the code from before
for usual and unusual input (not canonical, not UTF-8, nested, duplicate, malformed).

1. **Own Base64URL decoder** (`base64url.ts`). The library looks each character up with `indexOf()`; ours reads a table, four characters at a time.
2. **A disclosure is decoded and hashed once** (`sd-jwt-verifier.ts`). `verifySdJwt()` decoded and hashed every disclosure for the check and again
   for the claims. The decoded ones are handed to the library now; text that is not strict UTF-8 still goes the library's way.
3. **`decodeSdJwt()` reads disclosures with our decoder** and gives anything unusual to the library as a whole.
4. **RSA modulus to a big integer** with one table-based conversion instead of one string per byte (`rs256.ts`).

Median of three alternating runs (ms):

| Operation                              | JIT before | JIT after | No JIT before | No JIT after |
| -------------------------------------- | ---------: | --------: | ------------: | -----------: |
| Verify received credential, Employment |       4.98 |      1.14 |         110.8 |         51.6 |
| Verify received credential, KYC        |       4.86 |      1.17 |         111.3 |         52.9 |
| Decode SD-JWT, Employment              |       2.31 |      0.96 |          57.0 |         50.8 |
| Check disclosures, KYC                 |       2.30 |      0.99 |          57.6 |         53.5 |
| Choose 2 claims                        |       2.19 |      1.02 |          54.6 |         54.4 |
| Base64URL decode 40 KB                 |       1.26 |      0.20 |          4.47 |         2.19 |
| RS256 verify, 2048 bits                |       0.11 |     0.085 |          0.20 |         0.16 |
| RS256 verify, 3072 bits                |       0.20 |      0.17 |          0.32 |         0.26 |

**Looked at and not done:**

- **Caching the issuer's key:** reading it was about 20 % of an RS256 verification (0.02 ms) and is now a few percent. The wallet verifies one signature per
  received credential and one per issuer and status request, so a cache would never be used twice.
- **The kid read before verification** (`verify-credential.ts`) decodes only the header, some 100 characters. The credential itself is decoded once now.
- **Native SHA-256 for large disclosures:** decide with the phone's figures. Without a JIT the JavaScript hash is nearly all of the
  remaining time (73 KB of Base64URL per portrait: about 47 of 52 ms), so this is **the first thing to do if the target is missed**. It needs an
  asynchronous path in crypto-core (`validateDisclosures()` is synchronous), and the same result must be proved as above.

## 7. Conclusions from the phone (to be written)

- Is every correctness and compatibility check passed? …
- Which targets are met, which not? …
- scrypt: keep N = 2^12, or change it ([wallet-pin.md](../security/wallet-pin.md) §5)? …
- Native against JavaScript SHA-256 for 40 KB: … times. Do the native path? …
- Cost of RS256 in JavaScript ([comparison-notes.md](../thesis/comparison-notes.md) §2.15): … ms of … ms.

## 8. Discussion and limits

- **Expo Go in production mode is not a release build.** `npx expo start --no-dev --minify` sets `__DEV__` to false and bundles the release code path,
  but the phone still loads JavaScript source and Hermes compiles it on the phone; a release build ships Hermes bytecode that was compiled ahead with
  optimisation. Found on 30 Nov: for Hermes, Expo's server also sends **unminified** source in this mode (`--minify` has no effect there), so the
  benchmark reports `Minified: false`. That costs loading time, not time per operation. Release-build measurements follow in **Sprint 5** (task 5.6).
- **Development mode is slower** (`__DEV__` true): never use those figures; the screen warns.
- **One phone is one phone.** Repeat on the slowest one available; name the model with every figure.
- **Heat, other apps and battery saver** change the results. The median is robust, the maximum is not.
- **The PC is a comparison, not a prediction.** V8 compiles hot code; Hermes interprets. "No JIT" shows which operations depend on that (hash, Base64URL, scrypt),
  but V8's big integers and RegExp are native.
- **Not a side-channel or security measurement.**
- **Worst-case data:** a credential without a photo is far smaller than 40 KB.
- **iOS** does not give an app its model name, and no platform gives the battery-saver state without another native module: noted by hand.
- **The flag must never be set for a release.** It is read from the environment at build time only; `npm run check:benchmark-bundle` (wallet) proves that a
  normal export holds nothing of the benchmark.
