# Device test report: mobile wallet on real phones

|                  |                                                                                                                                                                                   |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Component**    | `wallet/` (UniVault mobile wallet), with the backend and the issuer portal                                                                                                        |
| **Sprint**       | Sprint 2 (carried into 30 Nov – 5 Dec 2026)                                                                                                                                       |
| **Status**       | **Draft of 1 Dec 2026; the campaign moved to the end of Sprint 4 and the plan is finished then. No case has been run yet:** every result below is empty until the tester fills it |
| **Cases**        | 111 (TC-DEV-01 to TC-DEV-111) in 14 areas                                                                                                                                         |
| **Desk version** | [device-test-checklist.md](device-test-checklist.md)                                                                                                                              |
| **Evidence**     | [s2-device-testing-guide.md](../dev-log/evidence/s2-device-testing-guide.md)                                                                                                      |

## 1. Purpose and scope

**Purpose:** to show on real phones what the automated tests cannot: the phone's own camera, biometrics, secure storage, native cryptography, app lifecycle, network changes, screen readers
and font sizes, and the whole way from the issuer portal to the wallet and back.

**In scope:** the wallet of Sprint 2 in **Expo Go** on Android and iOS, in development mode, against the backend and portal on the developer's PC; the crypto benchmark in production mode.

**Out of scope**

- **The release APK** (Sprint 5, task 5.6): cold start offline, the system's own screenshot and recents block, Android backups, the app's own permission texts and icon, uninstall and reinstall.
- **Face ID and Touch ID on iOS:** Expo Go cannot use them ([wallet-authentication.md](../security/wallet-authentication.md) §3). A development build could; how is in [wallet/README.md](../../wallet/README.md), "iOS development build". Not done in this campaign.
- Presenting a credential to a verifier (Sprint 3), notifications while the wallet is closed (Decision 034).

**Data:** synthetic people only. A photo of a real offer QR code holds a one-time code: cancel the offer, or let it expire, before saving it.

### 1.1 How results are recorded

- **Pass:** exactly what "Expected" (on iOS: the iOS line) says. **Fail:** anything else; add an entry to section 6. **Blocked:** it could not be run; say why (no such phone, depends on a failed case, or "not in Expo Go").
- The iOS line has been worked out from the code, the security documents and the platforms' documentation; **it has not been tried on an iPhone**. A difference is a finding: record what happened.

| Mark           | Meaning on iOS in Expo Go                                                     | Cases |
| -------------- | ----------------------------------------------------------------------------- | ----- |
| SAME           | Run it; the same result                                                       | 78    |
| DIFFERENT      | Run it; the iOS line is the expected result                                   | 21    |
| NOT IN EXPO GO | Cannot be run: record **Blocked** with "not in Expo Go" (or the reason given) | 12    |

- **Evidence:** `s2-device-<android|ios>-<TC id>.png`, e.g. `s2-device-android-TC-DEV-27.png`; a second picture: `…-2`. Failures always, passes where the guide asks for it.

## 2. How to run it

### 2.1 Once

1. PC: Node.js 22.22 or newer, `npm ci` in `crypto-core/`, `backend/`, `issuer-portal/`, `wallet/`. **On mains power.**
2. Both phones and the PC on one Wi-Fi without client isolation (network profile **Private**), firewall rules for 4000 and 8081, `wallet/.env` with the PC's LAN address: [wallet/README.md](../../wallet/README.md).
3. `backend/.env`: `PUBLIC_BASE_URL=http://<LAN address>:4000`, `ISSUER_KEY_PASSPHRASE`. Then `npm run db:seed`, `npm run keys:init`, `npm run dev`; portal: `npm run dev`.
4. Phone clocks automatic. Note the model, system version and Expo Go version (Expo Go → profile or settings page) for section 3.

### 2.2 Normal mode (all areas except N)

```powershell
cd wallet
npm start                        # builds crypto-core, then Metro on :8081
npx expo start --clear           # instead, when the cache must be cleared (after npm run build:deps)
```

The commit in About comes from the app config that Metro serves: **after a commit stop Metro and start it again**, then check About.

### 2.3 Benchmark mode (area N)

```powershell
cd wallet
npm run build:deps
$env:EXPO_PUBLIC_CRYPTO_BENCHMARK = 'true'
npx expo start --no-dev --minify --clear
# afterwards
Remove-Item Env:EXPO_PUBLIC_CRYPTO_BENCHMARK
npx expo start --no-dev --minify --clear     # production mode without the flag (TC-DEV-111)
```

Set up the wallet (PIN) in normal mode first. In production mode screenshots are blocked: photograph the phone with another one. Details: [s2-crypto-bench-guide.md](../dev-log/evidence/s2-crypto-bench-guide.md).

### 2.4 Test QR codes

`node scripts/evidence/s2-test-qr-codes.mjs http://<LAN address>:4000`, then open `docs/dev-log/evidence/test-qr/index.html` on the PC. Every code in it is fake.

### 2.5 Android phone

1. Expo Go from Play Store (it must support SDK 58). Save a fingerprint in the phone's settings; note whether face unlock exists.
2. Start: Expo Go → Scan QR code. Clear the app's state: Diagnostics → Reset onboarding; everything: phone settings → Apps → Expo Go → Storage → Clear data (deletes the wallet).
3. Camera permission again: Apps → Expo Go → Permissions. Largest font: Display. TalkBack: Accessibility. Reduced motion: Accessibility → Remove animations.
4. Note: manufacturer's battery or security features that close apps, the Android version, and whether the recents card showed content.

### 2.6 iPhone

1. Expo Go from the App Store: **check first that the store's version supports SDK 58**; otherwise every iOS case is Blocked.
2. Start: Camera app → Metro's QR code → Open in Expo Go. Allow **Local Network**. (Settings → Expo Go → Local Network, Camera, Paste from Other Apps.)
3. Reset: Diagnostics → Reset onboarding. Deleting Expo Go removes its preferences, but the Keychain may stay.
4. VoiceOver, Larger Text and Reduce Motion: Settings → Accessibility. Simplest: the triple-click shortcut.
5. Note: model (the benchmark does not know it), iOS version, whether Face ID or Touch ID is set up.

### 2.7 Order

A → B → C on a fresh wallet; D (Android) before H; E, F, then G, K; I and J with received credentials; L and M any time; N last. The long lockout (TC-DEV-16) and the clock cases
(TC-DEV-58, TC-DEV-71, TC-DEV-82) disturb others: do them apart and set the clock back to automatic.

## 3. Environment

One column per phone; add columns for more.

| Item                                                         | Android | iOS |
| ------------------------------------------------------------ | ------- | --- |
| Model                                                        |         |     |
| System version                                               |         |     |
| Expo Go version                                              |         |     |
| Biometrics on the phone (fingerprint / face, strong or weak) |         |     |
| Build info (Settings → About → Copy build info)              |         |     |
| Backend commit (`git rev-parse --short HEAD`)                |         |     |
| Network (router, LAN address of the PC)                      |         |     |
| Date(s)                                                      |         |     |
| Tester                                                       |         |     |

**A commit that ends in "-dirty" means that tracked files were changed:** commit first, or say here what was changed. Files that git does not know are not seen by this mark.

## 4. Test cases

| Area                                                       | Cases                   | Number  |
| ---------------------------------------------------------- | ----------------------- | ------- |
| A. Start, build info and connection                        | TC-DEV-01 – TC-DEV-04   | 4       |
| B. Onboarding and language                                 | TC-DEV-05 – TC-DEV-09   | 5       |
| C. PIN                                                     | TC-DEV-10 – TC-DEV-18   | 9       |
| D. Biometric unlock                                        | TC-DEV-19 – TC-DEV-31   | 13      |
| E. Camera and scanning                                     | TC-DEV-32 – TC-DEV-47   | 16      |
| F. Receiving a credential                                  | TC-DEV-48 – TC-DEV-58   | 11      |
| G. Vault, keys and signatures                              | TC-DEV-59 – TC-DEV-66   | 8       |
| H. App lock                                                | TC-DEV-67 – TC-DEV-78   | 12      |
| I. Offline                                                 | TC-DEV-79 – TC-DEV-85   | 7       |
| J. Status and live updates                                 | TC-DEV-86 – TC-DEV-95   | 10      |
| K. Credential detail and removal                           | TC-DEV-96 – TC-DEV-99   | 4       |
| L. Appearance and accessibility                            | TC-DEV-100 – TC-DEV-105 | 6       |
| M. Screen capture (release behaviour tried in development) | TC-DEV-106 – TC-DEV-107 | 2       |
| N. Crypto benchmark (production mode)                      | TC-DEV-108 – TC-DEV-111 | 4       |
| **Total**                                                  |                         | **111** |

### A. Start, build info and connection

#### TC-DEV-01 Open in Expo Go

- **Requirements:** NFR-05
- **Preconditions:** Metro running in development mode, phone and PC on one Wi-Fi.
- **Steps:** (1) Scan Metro’s QR code (Android: Expo Go; iOS: Camera app). (2) Wait for the bundle.
- **Expected:** The UniVault splash, then the first screen. No red error screen, no warning overlay.
- **iOS (Expo Go):** DIFFERENT. iOS asks once "Expo Go would like to find and connect to devices on your local network": Allow. Refused → iOS Settings → Expo Go → Local Network.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-02 Build info on About

- **Requirements:** NFR-05
- **Preconditions:** Onboarded, PIN set, unlocked.
- **Steps:** (1) Settings → About. (2) Compare every value with the PC (`git rev-parse --short HEAD`) and the phone’s settings. (3) Copy build info, paste it into section 3 of this report.
- **Expected:** Version, commit (with "-dirty" only if tracked files were changed), commit date, Expo SDK 58, React Native 0.88.1, system version, "Expo Go", Development. Toast "Build info copied". The pasted text has seven lines and nothing personal.
- **iOS (Expo Go):** SAME. As on Android. iOS may show its own "pasted from" notice in the other app.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-03 Backend reachable

- **Requirements:** NFR-05
- **Preconditions:** Backend running; `wallet/.env` set.
- **Steps:** (1) Settings → Diagnostics → API reachability → Run check.
- **Expected:** "Reachable: server status …".
- **iOS (Expo Go):** SAME. As on Android. Needs the Local Network permission.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-04 Crypto library on this engine

- **Requirements:** NFR-01, FR-WAL-06
- **Preconditions:** Onboarded, PIN set, unlocked.
- **Steps:** (1) Diagnostics: Hermes engine. (2) crypto-core check → Run check.
- **Expected:** Hermes On; "5 of 5 disclosures decoded", Pass.
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

### B. Onboarding and language

#### TC-DEV-05 Start language

- **Requirements:** NFR-02
- **Preconditions:** First start (Diagnostics → Reset onboarding keeps the language, so: clear Expo Go’s data, or a phone that never ran it).
- **Steps:** (1) Set the phone’s first language to Sinhala, open UniVault. (2) Repeat with English.
- **Expected:** The first screen is in the phone’s language (any other language: English).
- **iOS (Expo Go):** DIFFERENT. Deleting the Expo Go app removes its preferences; the Keychain may survive, the wallet then wipes itself. Change Settings → General → Language & Region.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-06 Choose and keep the language

- **Requirements:** NFR-02, NFR-04
- **Preconditions:** Onboarding step 1.
- **Steps:** (1) Choose සිංහල: the screen changes at once. (2) Close Expo Go completely and reopen.
- **Expected:** Still Sinhala, from the first frame, in the Sinhala font. No boxes instead of letters.
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-07 Move through the steps

- **Requirements:** NFR-04
- **Preconditions:** Onboarding.
- **Steps:** (1) Next, Back, swipe left and right through the six steps. (2) Skip on step 2. (3) Android: system Back on a middle step and on step 1.
- **Expected:** "Step X of 6" under the dots is right; Skip goes to Privacy; Back goes to the previous step; on step 1 Android Back leaves the app.
- **iOS (Expo Go):** DIFFERENT. No system Back button; swipe right on the step goes back.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-08 Privacy must be acknowledged

- **Requirements:** NFR-08
- **Preconditions:** Onboarding step 6.
- **Steps:** (1) Look at "Set up security" before ticking. (2) Open Privacy details, go back. (3) Tick "I understand", continue.
- **Expected:** The button is off until ticked. The details speak of checking with the organisations and name `privacy-v3`.
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-09 The gate

- **Requirements:** FR-WAL-07
- **Preconditions:** Onboarding finished, PIN not yet created.
- **Steps:** (1) Close Expo Go completely, reopen.
- **Expected:** The PIN setup opens, never the tabs.
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

### C. PIN

#### TC-DEV-10 Create a PIN

- **Requirements:** FR-WAL-07
- **Preconditions:** PIN setup.
- **Steps:** (1) Create PIN, enter 6 digits, confirm them.
- **Expected:** Dots only, never digits. "Securing your PIN…", then "PIN set". Nothing about keys.
- **iOS (Expo Go):** SAME. As on Android. "PIN set" then says that biometric unlock needs the full app.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-11 Weak PINs

- **Requirements:** FR-WAL-07
- **Preconditions:** PIN setup.
- **Steps:** (1) Try 000000, 123456, 654321, 121212, 112233, 123321, 159753.
- **Expected:** Each: "This PIN is too easy to guess. Avoid repeated or consecutive numbers."; the entry is emptied.
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-12 Mismatch

- **Requirements:** FR-WAL-07
- **Preconditions:** PIN setup.
- **Steps:** (1) Confirm with another PIN: message. (2) Do it three times.
- **Expected:** "The PINs don’t match. Enter your new PIN again."; after the third "Let’s start again", back at Create.
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-13 Verify

- **Requirements:** FR-WAL-07
- **Preconditions:** Onboarded, PIN set, unlocked.
- **Steps:** (1) Settings → Security → Test unlock. (2) Enter a wrong PIN, then the right one.
- **Expected:** "Checking your PIN…" full screen; wrong: a shake and "That PIN isn’t right. Try again."; right: "Unlocked with your PIN."
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-14 Hashing time

- **Requirements:** NFR-07, FR-WAL-07
- **Preconditions:** Onboarded, PIN set, unlocked.
- **Steps:** (1) Diagnostics → PIN hashing time → Run, three times; note all.
- **Expected:** A time is shown. Target 250–500 ms **in production mode** (TC-DEV-108); in development mode it is slower: note it only.
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-15 Attempts left

- **Requirements:** FR-WAL-07
- **Preconditions:** Onboarded, PIN set, unlocked.
- **Steps:** (1) Test unlock: wrong PIN three times, then four times.
- **Expected:** After 3: "2 attempts left before a short wait."; after 4: "1 attempt left …". Then the right PIN: counter cleared.
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-16 Lockout schedule

- **Requirements:** FR-WAL-07
- **Preconditions:** Onboarded, PIN set, unlocked; 10 minutes.
- **Steps:** (1) Wrong PIN 5 times. (2) After the wait one wrong PIN again, and once more after that.
- **Expected:** 30 s, then 1 min, then 5 min, with a running countdown and no keypad. (15 min and 1 h follow: optional.)
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-17 Lockout survives a restart

- **Requirements:** FR-WAL-07
- **Preconditions:** In a lockout of at least 1 minute.
- **Steps:** (1) Close Expo Go completely. (2) Reopen UniVault.
- **Expected:** Still locked out, with the remaining time. The right PIN is not accepted before the end.
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-18 Other apps cannot read it

- **Requirements:** NFR-08
- **Preconditions:** Onboarded, PIN set, unlocked.
- **Steps:** (1) Try to take a screenshot of the PIN keypad in development mode (allowed) and look at it.
- **Expected:** Dots only. (Blocking is release-only: TC-DEV-107.)
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

### D. Biometric unlock

#### TC-DEV-19 Offered in setup, Turn on

- **Requirements:** FR-WAL-07
- **Preconditions:** Android: a strong fingerprint is saved; new setup.
- **Steps:** (1) After "PIN set": Continue. (2) Read the notice. (3) Turn on, touch the sensor.
- **Expected:** "Use fingerprint to unlock?", the notice about everyone’s fingerprint on the phone, the system’s sheet, then "Unlock with fingerprint is on".
- **iOS (Expo Go):** NOT IN EXPO GO. The step is skipped: "PIN set" says why. Biometric unlock is not offered in Expo Go (PIN only, TC-DEV-30).

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-20 Turn on refused

- **Requirements:** FR-WAL-07
- **Preconditions:** As above.
- **Steps:** (1) Turn on, cancel the system’s sheet.
- **Expected:** "Unlock with fingerprint is off. You can turn it on later in Settings."; the PIN works.
- **iOS (Expo Go):** NOT IN EXPO GO. Not offered in Expo Go.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-21 Turn on in Settings

- **Requirements:** FR-WAL-07
- **Preconditions:** Android: a strong fingerprint saved on the phone; wallet unlocked, biometric unlock off.
- **Steps:** (1) Security → Unlock with fingerprint. (2) PIN, then the sensor.
- **Expected:** PIN first, then the system’s sheet; toast "Unlock with fingerprint is on".
- **iOS (Expo Go):** NOT IN EXPO GO. The switch is off and disabled.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-22 Unlock

- **Requirements:** FR-WAL-07
- **Preconditions:** Biometric unlock on.
- **Steps:** (1) Lock now; Unlock; touch the sensor. (2) Test unlock with the sensor.
- **Expected:** Unlocked without the PIN; "Unlocked with fingerprint."
- **iOS (Expo Go):** NOT IN EXPO GO. Not offered in Expo Go.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-23 Cancel → PIN

- **Requirements:** FR-WAL-07
- **Preconditions:** Biometric unlock on.
- **Steps:** (1) Test unlock; cancel the system’s sheet. (2) Enter the PIN.
- **Expected:** The wallet’s own PIN prompt with "Use fingerprint" (once) and Cancel; "Unlocked with your PIN."
- **iOS (Expo Go):** NOT IN EXPO GO. Not offered in Expo Go.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-24 Phone passcode is not offered

- **Requirements:** FR-WAL-07
- **Preconditions:** Biometric unlock on.
- **Steps:** (1) Look at the system’s sheet. (2) Use a wrong finger until it gives up.
- **Expected:** No "Use PIN / pattern / password" of the phone. Afterwards the wallet’s PIN prompt.
- **iOS (Expo Go):** NOT IN EXPO GO. Not offered in Expo Go.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-25 New fingerprint disables it

- **Requirements:** FR-WAL-07
- **Preconditions:** Biometric unlock on.
- **Steps:** (1) Phone settings: add another fingerprint. (2) UniVault: Unlock or Test unlock.
- **Expected:** PIN prompt: "Your fingerprint settings changed. Unlock with your PIN, then turn fingerprint unlock on again in Settings."; the switch is off.
- **iOS (Expo Go):** NOT IN EXPO GO. Not offered in Expo Go.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-26 All fingerprints removed

- **Requirements:** FR-WAL-07
- **Preconditions:** Biometric unlock on.
- **Steps:** (1) Phone settings: remove all fingerprints. (2) UniVault: Unlock.
- **Expected:** The same message and the PIN; Security: "No fingerprint or face is set up on this phone. …"
- **iOS (Expo Go):** NOT IN EXPO GO. Not offered in Expo Go.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-27 Not set up

- **Requirements:** FR-WAL-07
- **Preconditions:** A phone with a sensor and nothing saved.
- **Steps:** (1) Settings → Security.
- **Expected:** The switch is disabled with "No fingerprint or face is set up on this phone. …"; PIN works.
- **iOS (Expo Go):** DIFFERENT. Expo Go on iOS says "… needs the full UniVault app, not Expo Go." whether or not a face is saved.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-28 Weak face unlock explained

- **Requirements:** FR-WAL-07
- **Preconditions:** An Android phone whose only biometric is camera face unlock (else Blocked).
- **Steps:** (1) Settings → Security.
- **Expected:** "This phone’s face unlock uses the camera and isn’t secure enough for UniVault. You can use your PIN."; switch disabled.
- **iOS (Expo Go):** NOT IN EXPO GO. iPhones have no weak face unlock.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-29 No biometric hardware

- **Requirements:** FR-WAL-07
- **Preconditions:** A phone without a sensor (else Blocked).
- **Steps:** (1) Settings → Security.
- **Expected:** "Fingerprint and face unlock aren’t available on this phone."; PIN works.
- **iOS (Expo Go):** NOT IN EXPO GO. Every supported iPhone has Face ID or Touch ID.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-30 iOS in Expo Go: unsupported, PIN works

- **Requirements:** FR-WAL-07
- **Preconditions:** iPhone with Face ID or Touch ID set up, Expo Go.
- **Steps:** (1) Set up a PIN: note the line on "PIN set". (2) Settings → Security. (3) Lock now, unlock with the PIN.
- **Expected:** iOS only (Android: Blocked, not applicable).
- **iOS (Expo Go):** DIFFERENT. "Unlock with face recognition needs the full UniVault app, not Expo Go." (Touch ID phones: fingerprint); the switch is disabled; no Face ID prompt anywhere; the PIN unlocks.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-31 Turn off needs the PIN

- **Requirements:** FR-WAL-07
- **Preconditions:** Biometric unlock on.
- **Steps:** (1) Switch off: cancel the PIN prompt. (2) Switch off again: PIN.
- **Expected:** Cancelled: still on. With the PIN: off (no fingerprint button in this prompt).
- **iOS (Expo Go):** NOT IN EXPO GO. Not offered in Expo Go.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

### E. Camera and scanning

#### TC-DEV-32 Explain before asking

- **Requirements:** NFR-08, FR-WAL-06
- **Preconditions:** Camera not yet asked for this project (phone settings → Expo Go → camera "Ask every time").
- **Steps:** (1) Scan tab.
- **Expected:** Why the camera is needed, "Nothing is recorded or saved.", Continue. No system prompt yet.
- **iOS (Expo Go):** DIFFERENT. Expo Go may already have the camera: then the scanner opens at once. Note it as Blocked. iOS shows Expo Go’s permission text, not UniVault’s.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-33 Grant

- **Requirements:** FR-WAL-06
- **Preconditions:** As above.
- **Steps:** (1) Continue, allow.
- **Expected:** The viewfinder. The wallet does not lock because of the prompt.
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-34 Deny

- **Requirements:** FR-WAL-06
- **Preconditions:** Permission reset.
- **Steps:** (1) Continue, deny.
- **Expected:** "To scan a code, allow the camera." with Try again; Paste offer link is there.
- **iOS (Expo Go):** DIFFERENT. iOS asks only once: after the first "Don’t Allow" it is the "turned off" screen with Open settings (next case). There is no Try again.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-35 Deny for good

- **Requirements:** FR-WAL-06
- **Preconditions:** Permission refused.
- **Steps:** (1) Try again, deny again.
- **Expected:** "The camera is turned off for UniVault", Open settings; Paste offer link still works.
- **iOS (Expo Go):** DIFFERENT. Already after the first refusal.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-36 Open settings

- **Requirements:** FR-WAL-06
- **Preconditions:** Permission refused for good.
- **Steps:** (1) Open settings, allow the camera, come back.
- **Expected:** The phone’s settings of Expo Go; back: the wallet locks (a real departure), after the unlock the scanner works.
- **iOS (Expo Go):** DIFFERENT. Changing the camera permission may end Expo Go: it then starts again with the lock screen.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-37 Torch and leaving

- **Requirements:** NFR-08
- **Preconditions:** Camera allowed.
- **Steps:** (1) Torch on and off. (2) Switch to another tab: is the camera indicator of the phone off?.
- **Expected:** The torch follows; the camera (green dot) is off outside the Scan tab and while locked.
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-38 Scan a portal offer

- **Requirements:** FR-WAL-06, FR-ISS-01
- **Preconditions:** Portal: wallet offer QR code of a pending credential.
- **Steps:** (1) Scan it.
- **Expected:** One vibration; the summary with the LAN host in large text, the address, the credential type and the trust note.
- **iOS (Expo Go):** SAME. As on Android. iPhones: vibration needs "System Haptics" on.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-39 Offer types

- **Requirements:** FR-WAL-06
- **Preconditions:** Test QR page (how-to 2.4).
- **Steps:** (1) Scan `valid-offer` (do not continue) and `several-types`.
- **Expected:** Summary; the unknown type is shown as it is.
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-40 Damaged offer

- **Requirements:** FR-WAL-06, NFR-06
- **Preconditions:** Test QR page.
- **Steps:** (1) Scan `missing-grants`.
- **Expected:** "This credential offer is incomplete or damaged. …", Scan again.
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-41 Insecure address

- **Requirements:** NFR-06
- **Preconditions:** Test QR page.
- **Steps:** (1) Scan `http-issuer`.
- **Expected:** "This offer’s address is not secure, so UniVault won’t use it."
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-42 Not supported

- **Requirements:** FR-WAL-06
- **Preconditions:** Test QR page.
- **Steps:** (1) Scan `tx-code`, then `authorization-code`.
- **Expected:** One-time code and sign-in method: "… doesn’t support yet."
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-43 Oversized code

- **Requirements:** NFR-06
- **Preconditions:** Test QR page, code as large as the screen allows.
- **Steps:** (1) Scan `oversized`.
- **Expected:** "This code contains too much data …". If the camera cannot read it: Paste a text of over 4,096 characters instead, and note it.
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-44 Website is never opened

- **Requirements:** NFR-06, NFR-08
- **Preconditions:** Test QR page.
- **Steps:** (1) Scan `website`.
- **Expected:** "This is not a credential offer. …"; no browser opens, the address is not shown.
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-45 Verification request

- **Requirements:** FR-WAL-06
- **Preconditions:** Test QR page.
- **Steps:** (1) Scan `verification-request`.
- **Expected:** "Coming soon" / "This code asks you to show a credential. UniVault can’t do that yet."
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-46 Paste a link, clipboard emptied

- **Requirements:** NFR-08, FR-WAL-06
- **Preconditions:** A `valid-offer` link copied on the phone.
- **Steps:** (1) Scan → Paste offer link → Paste → Check link. (2) Open a notes app and paste.
- **Expected:** Summary; toast "Copied link removed from the clipboard for your security."; nothing to paste in the other app. (A keyboard’s clipboard history may keep it: known limit, note it.)
- **iOS (Expo Go):** DIFFERENT. iOS may ask "Allow Paste" twice: for Paste and for the check before emptying. Refusing the second leaves the link: note it.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-47 Clipboard is not read by itself

- **Requirements:** NFR-08
- **Preconditions:** Any text copied.
- **Steps:** (1) Open the paste screen without tapping Paste.
- **Expected:** No system notice that UniVault read the clipboard; the field is empty.
- **iOS (Expo Go):** SAME. As on Android. No "Allow Paste" question either.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

### F. Receiving a credential

#### TC-DEV-48 Review

- **Requirements:** FR-WAL-06, NFR-08
- **Preconditions:** A real offer, clocks automatic.
- **Steps:** (1) Scan → Continue.
- **Expected:** Organisation and host, type, "This credential will contain:" with names only (no values), Accept and Decline.
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-49 Decline

- **Requirements:** FR-WAL-06
- **Preconditions:** Review shown.
- **Steps:** (1) Decline.
- **Expected:** Back at the scanner; the portal still waits; nothing added.
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-50 Accept needs authentication

- **Requirements:** FR-WAL-06, FR-WAL-07
- **Preconditions:** Review shown.
- **Steps:** (1) Accept, cancel the prompt. (2) Accept again, authenticate.
- **Expected:** Cancelled: back on the review. Then fingerprint or PIN with "Accept credential".
- **iOS (Expo Go):** DIFFERENT. PIN only.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-51 End to end (Employment)

- **Requirements:** FR-WAL-06, FR-WAL-03, NFR-01
- **Preconditions:** Continuing.
- **Steps:** (1) Wait; note the seconds of "Adding your credential…". (2) View credential.
- **Expected:** "Credential added" with the values in groups and "You choose what to share"; the detail says Valid.
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-52 Portal shows Accepted

- **Requirements:** FR-ISS-01, FR-ISS-03
- **Preconditions:** The portal’s offer screen open during the last case.
- **Steps:** (1) Look at the portal within 5 seconds. (2) Open the credential in the portal.
- **Expected:** "Accepted by the holder’s wallet", QR code gone; the credential is Valid, history "by the holder’s wallet".
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-53 End to end (KYC)

- **Requirements:** FR-WAL-06
- **Preconditions:** A bank’s offer.
- **Steps:** (1) Receive it.
- **Expected:** KYC groups, Over 18 "Calculated by the issuer"; a second organisation in the list.
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-54 Used code

- **Requirements:** FR-WAL-06, NFR-06
- **Preconditions:** A photo of the QR code just used.
- **Steps:** (1) Scan it, Continue, Accept.
- **Expected:** "This QR code has expired or was already used. …"; nothing added.
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-55 Cancelled offer

- **Requirements:** FR-WAL-06
- **Preconditions:** New offer on the review.
- **Steps:** (1) Cancel it in the portal, then Accept.
- **Expected:** The same message.
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-56 Server not reachable

- **Requirements:** FR-WAL-06, NFR-03
- **Preconditions:** New offer scanned.
- **Steps:** (1) Stop the backend, Continue. (2) Start it, Try again.
- **Expected:** "Couldn’t reach the organisation. …"; Try again works.
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-57 Lock while adding

- **Requirements:** FR-WAL-07, FR-WAL-06
- **Preconditions:** New offer.
- **Steps:** (1) Accept, authenticate, at once turn the screen off. (2) Unlock.
- **Expected:** "… nothing was saved", or the credential is there if it was quicker. Never a half-added one.
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-58 Wrong clock

- **Requirements:** FR-WAL-06
- **Preconditions:** New offer.
- **Steps:** (1) Phone clock 10 minutes ahead, Accept. (2) Set it back to automatic.
- **Expected:** "… Check that the date and time on your phone are right …"; nothing added.
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

### G. Vault, keys and signatures

#### TC-DEV-59 Vault self-test (native AES-GCM)

- **Requirements:** NFR-01, FR-WAL-03
- **Preconditions:** Onboarded, PIN set, unlocked.
- **Steps:** (1) Diagnostics → Vault → Run vault self-test; note the time.
- **Expected:** Pass. `VECTORS` would mean that the phone’s AES-GCM is not the standard: stop, Critical issue.
- **iOS (Expo Go):** SAME. As on Android. (CryptoKit instead of Android’s cipher.)

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-60 Raw file is ciphertext

- **Requirements:** NFR-08, FR-WAL-03
- **Preconditions:** At least one credential.
- **Steps:** (1) Diagnostics → Vault → Show raw file. (2) Look for a name, number, type or organisation.
- **Expected:** Only `v`, `alg`, `id`, `iv`, `ct`; nothing readable.
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-61 Survives a restart

- **Requirements:** FR-WAL-03
- **Preconditions:** Credentials received.
- **Steps:** (1) Close Expo Go completely, reopen, unlock.
- **Expected:** The same credentials and statuses.
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-62 Damaged record

- **Requirements:** FR-WAL-03
- **Preconditions:** Two sample credentials.
- **Steps:** (1) Diagnostics → Corrupt one record. (2) Credentials: look; Remove it (authenticate).
- **Expected:** "Needs attention": "This credential can’t be read"; the other one works; removed only after authentication.
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-63 Key self-test

- **Requirements:** NFR-01, FR-WAL-03
- **Preconditions:** Onboarded, PIN set, unlocked.
- **Steps:** (1) Diagnostics → Holder keys → Run key self-test; note the time.
- **Expected:** Pass; the number of keys is the same before and after; ES256 (P-256).
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-64 One key per credential

- **Requirements:** FR-WAL-03, NFR-08
- **Preconditions:** Note the number of keys.
- **Steps:** (1) Receive one credential; look again. (2) Remove it; look again.
- **Expected:** One more, then one fewer.
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-65 Same installation key after a restart

- **Requirements:** FR-WAL-03
- **Preconditions:** Onboarded, PIN set, unlocked.
- **Steps:** (1) Note the shortened installation key. (2) Close Expo Go completely, reopen.
- **Expected:** The same key; no onboarding.
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-66 Signature check (RS256)

- **Requirements:** NFR-01, NFR-07
- **Preconditions:** Onboarded, PIN set, unlocked.
- **Steps:** (1) Diagnostics → Signature check (RS256) → Run; note the average.
- **Expected:** "6 of 6 test signatures as expected", Pass.
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

### H. App lock

#### TC-DEV-67 Locked on open

- **Requirements:** FR-WAL-07
- **Preconditions:** Onboarded, PIN set, unlocked.
- **Steps:** (1) Close Expo Go completely, reopen.
- **Expected:** "UniVault is locked" and one prompt; nothing of the wallet before it.
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-68 Cancel does not loop

- **Requirements:** FR-WAL-07
- **Preconditions:** Lock screen.
- **Steps:** (1) Cancel the prompt. (2) Unlock.
- **Expected:** Stays locked, no new prompt by itself; Unlock asks again; the same screen as before.
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-69 Locked after background

- **Requirements:** FR-WAL-07
- **Preconditions:** Delay Immediately.
- **Steps:** (1) Home, reopen. (2) Turn the screen off and on.
- **Expected:** Locked both times, one prompt.
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-70 Delay setting

- **Requirements:** FR-WAL-07
- **Preconditions:** Onboarded, PIN set, unlocked.
- **Steps:** (1) Security → Lock after leaving the app: 30 seconds (authenticate). (2) Leave 10 s; leave 40 s.
- **Expected:** Changing it asks for authentication. 10 s: open. 40 s: locked.
- **iOS (Expo Go):** SAME. As on Android. PIN only.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-71 Clock set back

- **Requirements:** FR-WAL-07
- **Preconditions:** Delay 5 minutes.
- **Steps:** (1) Home, set the phone’s clock back 1 hour, return. (2) Clock automatic again.
- **Expected:** Locked.
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-72 Inactive does not lock

- **Requirements:** FR-WAL-07
- **Preconditions:** Delay Immediately.
- **Steps:** (1) Pull the notification shade down and up.
- **Expected:** Still unlocked (the cover may show meanwhile).
- **iOS (Expo Go):** DIFFERENT. Control Centre and Notification Centre down and up; the app switcher opened and the same app chosen again without leaving: still unlocked.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-73 Recents cover

- **Requirements:** NFR-08, FR-WAL-07
- **Preconditions:** A credential detail with the photo open.
- **Steps:** (1) Open the recent apps.
- **Expected:** Only the navy cover with the mark, never the credential. (Android may draw its snapshot before the cover in development mode: note it; release builds use the system’s block.)
- **iOS (Expo Go):** SAME. The cover is there before iOS takes its picture.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-74 Lock now

- **Requirements:** FR-WAL-07
- **Preconditions:** Onboarded, PIN set, unlocked.
- **Steps:** (1) Security → Lock now.
- **Expected:** Locked at once, no automatic prompt.
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-75 Android back on the lock screen

- **Requirements:** FR-WAL-07
- **Preconditions:** Lock screen.
- **Steps:** (1) System Back (button or gesture). (2) Reopen.
- **Expected:** The app goes to the background; nothing behind the lock shows; still locked.
- **iOS (Expo Go):** NOT IN EXPO GO. iOS has no system Back. The edge swipe must do nothing on the lock screen: check it and note it.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-76 Long absence closes the prompt

- **Requirements:** FR-WAL-07
- **Preconditions:** Delay Immediately.
- **Steps:** (1) Test unlock, the PIN prompt is open: Home, 10 s, return. (2) Again with 40 s.
- **Expected:** 10 s: the prompt is still there. 40 s: locked, the prompt is gone, no attempt was counted.
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-77 Lockout on the lock screen

- **Requirements:** FR-WAL-07
- **Preconditions:** Lock screen.
- **Steps:** (1) Five wrong PINs, then Cancel.
- **Expected:** The countdown is on the lock screen; Unlock does not help before its end.
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-78 Diagnostics: last lock reason

- **Requirements:** FR-WAL-07
- **Preconditions:** Onboarded, PIN set, unlocked.
- **Steps:** (1) After each of: start, Home, Lock now: Diagnostics.
- **Expected:** App start / Left the app / Lock now.
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

### I. Offline

#### TC-DEV-79 Banner by itself

- **Requirements:** NFR-03
- **Preconditions:** Credentials or Diagnostics → Add mixed samples; **do not restart Expo Go while offline**.
- **Steps:** (1) Flight mode on, Wi-Fi off.
- **Expected:** "You’re offline. Your credentials are still available. …" appears without a touch.
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-80 List and detail

- **Requirements:** NFR-03
- **Preconditions:** Offline.
- **Steps:** (1) Scroll the list, open a detail, the photo, Technical details.
- **Expected:** Everything opens; badges unchanged; Check now is off ("You’re offline").
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-81 Unlock offline

- **Requirements:** NFR-03, FR-WAL-07
- **Preconditions:** Offline.
- **Steps:** (1) Lock now; PIN. (2) Home, return; fingerprint.
- **Expected:** Both unlock.
- **iOS (Expo Go):** DIFFERENT. PIN only.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-82 Stale marker

- **Requirements:** NFR-03
- **Preconditions:** Offline, a Valid sample.
- **Steps:** (1) Phone date two days ahead. (2) Set it back.
- **Expected:** "May be out of date" on the Valid and the never-checked card, not on revoked, replaced or expired ones.
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-83 Receiving is off

- **Requirements:** NFR-03
- **Preconditions:** Offline (no connection at all).
- **Steps:** (1) Scan an offer.
- **Expected:** The summary opens; Continue is off with the reason.
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-84 Wi-Fi without internet

- **Requirements:** NFR-03
- **Preconditions:** PC and phone on a router without internet.
- **Steps:** (1) Look at the banner. (2) Receive a credential.
- **Expected:** The banner shows; Continue and Accept work.
- **iOS (Expo Go):** DIFFERENT. iOS does not tell: no banner; receiving works.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-85 Back online

- **Requirements:** NFR-03
- **Preconditions:** Offline.
- **Steps:** (1) Flight mode off.
- **Expected:** The banner goes by itself and statuses are checked.
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

### J. Status and live updates

#### TC-DEV-86 Checked on start

- **Requirements:** FR-WAL-03, FR-BAK-01
- **Preconditions:** Two received credentials, backend running.
- **Steps:** (1) Open and unlock.
- **Expected:** "Checked just now" without a touch.
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-87 Live revoke

- **Requirements:** FR-BAK-01, FR-ISS-03
- **Preconditions:** Wallet open on Credentials; portal as administrator.
- **Steps:** (1) Portal: revoke the Employment credential; note the seconds.
- **Expected:** Within a few seconds the toast "Your Employment credential from … was revoked" and the badge. The portal says only "… immediately if it’s open, or the next time it’s opened."
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-88 View

- **Requirements:** FR-BAK-01
- **Preconditions:** The toast.
- **Steps:** (1) View.
- **Expected:** The credential’s detail, Revoked, "Verifiers will reject it."
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-89 Live reissue

- **Requirements:** FR-BAK-01, FR-ISS-03
- **Preconditions:** Wallet open; portal (bank).
- **Steps:** (1) Portal: reissue the KYC credential. (2) Scan the new QR code and accept.
- **Expected:** Toast "… was replaced by a newer version"; the old card is dimmed, Replaced; the new one is Valid.
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-90 Since your last visit

- **Requirements:** FR-BAK-01
- **Preconditions:** A new valid credential.
- **Steps:** (1) Home; revoke it in the portal; open and unlock.
- **Expected:** "Since your last visit: 1 credential was revoked", View, Dismiss.
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-91 Told once

- **Requirements:** FR-BAK-01
- **Preconditions:** The banner.
- **Steps:** (1) Dismiss; lock and unlock; pull to refresh.
- **Expected:** No banner and no toast again.
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-92 Nothing above the lock screen

- **Requirements:** NFR-08
- **Preconditions:** Wallet locked.
- **Steps:** (1) Revoke in the portal; look; unlock.
- **Expected:** Nothing on the lock screen; after the unlock the banner. No system notification (Expo Go, Decision 034).
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-93 Check now

- **Requirements:** FR-WAL-03
- **Preconditions:** A valid credential.
- **Steps:** (1) Detail → Check now. (2) Stop the backend, Check now.
- **Expected:** "Last checked just now"; then "Couldn’t check the status. The last known status is shown." and the age stays.
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-94 Reconnect

- **Requirements:** FR-BAK-01
- **Preconditions:** Backend stopped for a minute.
- **Steps:** (1) Start it, wait up to a minute, revoke one in the portal.
- **Expected:** The toast comes without reopening the wallet.
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-95 History

- **Requirements:** FR-WAL-03
- **Preconditions:** The changes above.
- **Steps:** (1) History tab; open one.
- **Expected:** Newest first, with the status and time; View credential. (Sample entries below in development.)
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

### K. Credential detail and removal

#### TC-DEV-96 ID numbers are masked

- **Requirements:** NFR-08
- **Preconditions:** An Employment and a KYC credential.
- **Steps:** (1) Detail: NIC or passport number. (2) Show, Hide.
- **Expected:** Dots and the last four only; the whole number after Show.
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-97 Masked again

- **Requirements:** NFR-08
- **Preconditions:** A number shown.
- **Steps:** (1) Another tab and back. (2) Show, Lock now, unlock.
- **Expected:** Hidden both times.
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-98 What is always shown

- **Requirements:** FR-WAL-03, NFR-08
- **Preconditions:** A received credential.
- **Steps:** (1) Read the sections; Copy the credential ID, paste it elsewhere.
- **Expected:** "Always shown to verifiers" and "You choose what to share"; only the ID can be copied; no other text can be selected.
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-99 Remove needs authentication

- **Requirements:** FR-WAL-07, FR-WAL-03
- **Preconditions:** A credential.
- **Steps:** (1) Remove credential → Remove → cancel the prompt. (2) Again with the PIN or fingerprint.
- **Expected:** Cancelled: still there. Then "Credential removed", and one holder key fewer.
- **iOS (Expo Go):** DIFFERENT. PIN only.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

### L. Appearance and accessibility

#### TC-DEV-100 Dark mode

- **Requirements:** NFR-05, NFR-04
- **Preconditions:** Onboarded, PIN set, unlocked.
- **Steps:** (1) Appearance → Dark: every tab, detail, scanner, lock screen. (2) Automatic, change the phone’s mode while open.
- **Expected:** Readable everywhere; Automatic follows live; the header stays navy; kept after a restart.
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-101 Largest font

- **Requirements:** NFR-04
- **Preconditions:** Phone: largest font (and display size).
- **Steps:** (1) Onboarding, PIN pad, list, detail, dialogs, lock screen.
- **Expected:** Text wraps, nothing is cut off or covered, every button can be reached by scrolling.
- **iOS (Expo Go):** SAME. As on Android. Use also Accessibility → Larger Text.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-102 Sinhala

- **Requirements:** NFR-02
- **Preconditions:** Language Sinhala.
- **Steps:** (1) Every tab, detail, scanner, receive, lock, About, a toast.
- **Expected:** Sinhala everywhere (names, versions and IDs excepted), vowel signs not cut off. Note wording for the native-speaker review.
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-103 Screen reader: cards and status

- **Requirements:** NFR-04
- **Preconditions:** TalkBack on.
- **Steps:** (1) Swipe through the list; open a card; a masked number; the photo.
- **Expected:** A card reads type, organisation, holder, status, date as one; "NIC number, hidden"; "Photo of …".
- **iOS (Expo Go):** DIFFERENT. VoiceOver instead of TalkBack; the same content, other wording of roles.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-104 Screen reader: PIN and messages

- **Requirements:** NFR-04
- **Preconditions:** TalkBack on.
- **Steps:** (1) PIN pad; a wrong PIN; a toast; the offline banner.
- **Expected:** Only the number of digits is spoken, never the digits entered; messages are announced.
- **iOS (Expo Go):** DIFFERENT. VoiceOver.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-105 Reduced motion

- **Requirements:** NFR-04
- **Preconditions:** Phone: remove animations.
- **Steps:** (1) Wrong PIN; change tabs; a toast.
- **Expected:** No shake or slide; everything else works.
- **iOS (Expo Go):** DIFFERENT. Accessibility → Motion → Reduce Motion.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

### M. Screen capture (release behaviour tried in development)

#### TC-DEV-106 Off by default in development

- **Requirements:** NFR-08
- **Preconditions:** Onboarded, PIN set, unlocked.
- **Steps:** (1) Take a screenshot of the list.
- **Expected:** Works (needed for evidence).
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-107 Diagnostics switch

- **Requirements:** NFR-08
- **Preconditions:** Onboarded, PIN set, unlocked.
- **Steps:** (1) Diagnostics → Block screenshots and recents preview: on. (2) Screenshot; recent apps; off again.
- **Expected:** The screenshot is refused or black and the recents card is blank (take a photo with another phone as evidence).
- **iOS (Expo Go):** DIFFERENT. Screen recordings are blank; whether screenshots are too depends on the iOS version: note it. The recents cover stays.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

### N. Crypto benchmark (production mode)

#### TC-DEV-108 Benchmark run

- **Requirements:** NFR-07, NFR-01
- **Preconditions:** How-to 2.3; battery saver off, over 50 %, not charging.
- **Steps:** (1) Settings → Diagnostics → Crypto benchmark; check that no "Development mode" line is there. (2) 30 runs; do not touch the phone. (3) Twice more.
- **Expected:** Every row has figures, none "Failed"; compatibility all Pass; the medians agree within about 10 %.
- **iOS (Expo Go):** DIFFERENT. The model is not reported: add it by hand.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-109 Results appended

- **Requirements:** NFR-07
- **Preconditions:** The runs above.
- **Steps:** (1) Share results; send yourself the text. (2) Paste the middle run into appendix A; fill the phone columns of mobile-crypto-performance.md.
- **Expected:** Appendix A filled; targets met, or an issue in section 6.
- **iOS (Expo Go):** SAME. As on Android. iOS figures go into appendix A only, if the performance report has no iOS column.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-110 PIN hash in range

- **Requirements:** NFR-07, FR-WAL-07
- **Preconditions:** The benchmark’s scrypt row.
- **Steps:** (1) Compare its median with 250–500 ms.
- **Expected:** In range; outside: an issue, wallet-pin.md §5 says what to change.
- **iOS (Expo Go):** SAME. As on Android.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

#### TC-DEV-111 Production mode hides the tools

- **Requirements:** NFR-06, NFR-08
- **Preconditions:** Production mode **without** the flag.
- **Steps:** (1) Settings. (2) Scan a LAN offer (http). (3) Try a screenshot.
- **Expected:** No Developer section; the http offer is refused ("not secure"); the screenshot is blocked.
- **iOS (Expo Go):** DIFFERENT. The screenshot: as in TC-DEV-107.

| Platform | Pass | Fail | Blocked | Notes | Evidence file |
| -------- | ---- | ---- | ------- | ----- | ------------- |
| Android  | ☐    | ☐    | ☐       |       |               |
| iOS      | ☐    | ☐    | ☐       |       |               |

## 5. Summary

To be filled by the tester when the campaign is over. **Not filled yet.**

| Platform | Passed | Failed | Blocked (not in Expo Go) | Blocked (other) | Not run | Total |
| -------- | ------ | ------ | ------------------------ | --------------- | ------- | ----- |
| Android  |        |        |                          |                 |         | 111   |
| iOS      |        |        |                          |                 |         | 111   |

| Area                                                           | Android P / F / B | iOS P / F / B |
| -------------------------------------------------------------- | ----------------- | ------------- |
| A. Start, build info and connection (4)                        |                   |               |
| B. Onboarding and language (5)                                 |                   |               |
| C. PIN (9)                                                     |                   |               |
| D. Biometric unlock (13)                                       |                   |               |
| E. Camera and scanning (16)                                    |                   |               |
| F. Receiving a credential (11)                                 |                   |               |
| G. Vault, keys and signatures (8)                              |                   |               |
| H. App lock (12)                                               |                   |               |
| I. Offline (7)                                                 |                   |               |
| J. Status and live updates (10)                                |                   |               |
| K. Credential detail and removal (4)                           |                   |               |
| L. Appearance and accessibility (6)                            |                   |               |
| M. Screen capture (release behaviour tried in development) (2) |                   |               |
| N. Crypto benchmark (production mode) (4)                      |                   |               |

**Conclusion:** …

## 6. Issue log

Severity: **Critical** (security, loss of a credential, or the wallet cannot be used), **Major** (a requirement is not met), **Minor** (a workaround exists), **Cosmetic**. Status: Open, Fixed, Retested, Accepted.
Issues that needed investigation also go to "Issues and resolutions" of [sprint-2.md](../dev-log/sprint-2.md).

| ID       | Test case | Device | Severity | Description | Steps to see it | Status | Fix (commit, test or Jira) |
| -------- | --------- | ------ | -------- | ----------- | --------------- | ------ | -------------------------- |
| DEV-I-01 |           |        |          |             |                 |        |                            |
| DEV-I-02 |           |        |          |             |                 |        |                            |
| DEV-I-03 |           |        |          |             |                 |        |                            |

## Appendix A: crypto benchmark

Paste the text of "Share results" (the run with the middle "Verify received credential") of each phone, and fill the phone columns of
[mobile-crypto-performance.md](mobile-crypto-performance.md) §4, §5.1, §5.2 and §7 from the Android run.

### A.1 Android

_Not run yet._

### A.2 iOS

_Not run yet._

### A.3 Single figures

| Figure                                                 | Case      | Android | iOS |
| ------------------------------------------------------ | --------- | ------- | --- |
| PIN hashing time, development mode (ms, three runs)    | TC-DEV-14 |         |     |
| Vault self-test (ms)                                   | TC-DEV-59 |         |     |
| Key self-test (ms)                                     | TC-DEV-63 |         |     |
| RS256, average per verification, development mode (ms) | TC-DEV-66 |         |     |
| "Adding your credential…" (s)                          | TC-DEV-51 |         |     |
| Revoke click → toast (s)                               | TC-DEV-87 |         |     |
