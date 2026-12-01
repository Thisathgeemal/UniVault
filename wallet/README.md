# UniVault mobile wallet

The holder's app in the UniVault trust triangle: receives SD-JWT credentials from an issuer and
presents them, selectively disclosed, to a verifier. React Native + **Expo SDK 58** (React
Native 0.88.1, React 19.3.0, Expo Router 58), TypeScript **6.0.3** (the version Expo SDK 58
requires; the rest of the repository stays on 5.9.3, see CLAUDE.md and Decision 022).

**Status (27 Nov 2026):** application shell: four tabs with a stack each (Credentials, Scan,
History, Settings), header back and Android back handling, the shared component set, credential
status badges in the issuer portal's words, the "Navy and azure" design system
([docs/design/design-system.md](../docs/design/design-system.md): light/dark from the shared
tokens, Noto Sans + Noto Sans Sinhala, WCAG AA contrast tested in both themes), the saved
language preference, About, and the dev-only Diagnostics and UI kit.
**28 Nov 2026:** onboarding on the first start (language, welcome, how it works, selective
disclosure, security, privacy with "I understand"), then **PIN setup** (create and confirm a
6-digit PIN; a salted scrypt verifier in the secure store, this device only:
[docs/security/wallet-pin.md](../docs/security/wallet-pin.md)); a **gate** opens the tabs only
when onboarding is done AND a PIN exists; **Settings → Appearance** (Automatic / Light /
Dark); a typography and layout pass over every screen.
History shows **synthetic sample data in development builds only**; Credentials shows the encrypted vault;
the Scan tab reads credential offers. Credential redemption and presentation follow. Design
doc: [docs/frontend/mobile-wallet.md](../docs/frontend/mobile-wallet.md).

## Prerequisites

| Tool           | Version                                                                                                                |
| -------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Node.js        | 22.22 or newer (the repository uses Node 26)                                                                           |
| npm            | 10 or newer                                                                                                            |
| Expo Go        | The current store version on the phone (Android or iOS). It must support **SDK 58**: Expo Go runs only the current SDK |
| Phone + laptop | On the **same Wi-Fi** (or use a tunnel, below)                                                                         |
| ngrok account  | Only for tunnel mode (`npm run start:tunnel`), see Troubleshooting                                                     |

No Android Studio or Xcode is needed for Expo Go. A development build (later, see
[docs/frontend/mobile-wallet.md](../docs/frontend/mobile-wallet.md) §12) will need them.

## Setup

From PowerShell (not Git Bash, see Troubleshooting):

```powershell
cd wallet
npm ci                                # exact versions from package-lock.json
Copy-Item .env.example .env           # then edit EXPO_PUBLIC_API_BASE_URL (next section)
npm start                             # builds crypto-core first, then Metro on :8081
```

Scan the QR code from the terminal with Expo Go (Android) or the Camera app (iOS).

`npm start` (and `test`, `typecheck`, `android`, `ios`) first runs `build:deps`, which builds
`../crypto-core` (the wallet uses its `dist/` output). The design tokens are read from the
source file `../portal-ui/src/tokens.ts`, so portal-ui needs no build.

## Reaching the backend from the phone

The phone cannot use `localhost`: on a phone, `localhost` is the phone itself.

1. Find the PC's LAN address: `ipconfig` in PowerShell → the **IPv4 Address** of the Wi-Fi
   adapter, e.g. `192.168.1.20`.
2. In `wallet/.env`:

   ```
   EXPO_PUBLIC_API_BASE_URL=http://192.168.1.20:4000/api/v1
   ```

3. Start the backend (`cd backend; npm run dev`). It already listens on **all network
   interfaces** (`app.listen(PORT)` without a host; its start-up line just prints
   `localhost`), so no backend change is needed.
4. Allow the ports through **Windows Firewall** (once, PowerShell as Administrator; Private
   network profile only):

   ```powershell
   New-NetFirewallRule -DisplayName "UniVault backend 4000" -Direction Inbound -Protocol TCP -LocalPort 4000 -Action Allow -Profile Private
   New-NetFirewallRule -DisplayName "Expo Metro 8081"      -Direction Inbound -Protocol TCP -LocalPort 8081 -Action Allow -Profile Private
   ```

   The Wi-Fi network must be set to **Private** in Windows settings. To remove the rules later:
   `Remove-NetFirewallRule -DisplayName "UniVault backend 4000"` (and the Metro one).

5. Restart `npm start` after changing `.env` (values are read at bundle time). In the app:
   **Settings → Diagnostics → API reachability → Run check** should say "Reachable".

**Tunnel instead of LAN** (guest Wi-Fi, campus networks with client isolation): tunnel the
backend too, e.g. `ngrok http 4000`, and use its `https://…/api/v1` URL. Metro itself:
`npm run start:tunnel`.

### Scan the portal's QR code with the phone

1. Phone and PC on the **same Wi-Fi** (network profile Private), firewall rules as above.
2. In `backend/.env`: `PUBLIC_BASE_URL=http://192.168.1.20:4000` (the PC's LAN address, **not localhost**: it
   is the `credential_issuer` inside the QR code). Restart the backend and create a **new** offer.
3. Issuer portal → a pending credential → wallet offer QR code. Wallet → **Scan** → allow the camera → point it
   at the code. The summary shows `192.168.1.20:4000`.
4. **Receive it, end to end:** Continue → the review shows the organisation and the claim names → **Accept** → fingerprint
   or PIN → "Adding your credential…" → "Credential added" with the values → **View credential** → Valid. In the portal
   the offer turns to collected and the credential to Valid. Both devices need the right time (the proof is accepted
   within 60 seconds). Steps and screenshots:
   [s2-wallet-receive-guide.md](../docs/dev-log/evidence/s2-wallet-receive-guide.md).

An http issuer works in development builds only, and only on a private address. Without a camera: **Paste
offer link**. Test codes (fake): `node scripts/evidence/s2-test-qr-codes.mjs http://192.168.1.20:4000`, then
open `docs/dev-log/evidence/test-qr/index.html`. Rules: [offer-scanning.md](../docs/security/offer-scanning.md).

**Everything `EXPO_PUBLIC_*` is visible in the app.** It is compiled into the JavaScript
bundle; never put a secret in one.

## Scripts

| Command                          | What it does                                                                   |
| -------------------------------- | ------------------------------------------------------------------------------ |
| `npm start`                      | Metro dev server on :8081 (LAN); scan the QR with Expo Go                      |
| `npm run start:tunnel`           | Same through an ngrok tunnel (`expo start --tunnel ngrok`, as in the spike)    |
| `npm run android` / `ios`        | Starts Metro and opens an Android emulator / iOS simulator, if installed       |
| `npm run typecheck`              | `tsc --noEmit` (TypeScript 6.0.3)                                              |
| `npm run lint`                   | Root ESLint config on `wallet/`, 0 warnings allowed                            |
| `npm test`                       | Jest (jest-expo) + React Native Testing Library                                |
| `npm run test:coverage`          | Same with coverage; fails below 99 / 96 / 99 / 99 (stmts/branches/funcs/lines) |
| `npm run doctor`                 | `npx expo-doctor`: SDK version alignment, config and dependency checks         |
| `npm run check:benchmark-bundle` | Two production exports: the normal one holds nothing of the crypto benchmark   |
| `npm run fixture:diagnostics`    | Regenerates the synthetic SD-JWT used by Diagnostics (throwaway keys)          |
| `npm run art:placeholder`        | Regenerates the placeholder icon and splash PNGs from the design tokens        |

Formatting: `npm run format:check` from the repository root.

## Structure

```
wallet/
  index.ts                 entry: crypto setup FIRST, then expo-router/entry
  app.config.ts            name, slug, version, scheme, identifiers, permission texts, splash
  metro.config.js          linked crypto-core, tokens mapping, guards (see the file header)
  jest.config.js           jest-expo + .mjs transform + tokens mapping, coverage thresholds
  app/                     Expo Router routes (every path is in src/navigation/routes.ts)
    _layout.tsx            root Stack: saved language + appearance + setup state (under the splash),
                           safe areas, theme, status bar, font, toasts, ErrorBoundary
    index.tsx              / → where the gate says (onboarding, setup or /credentials)
    onboarding/            _layout (gate) + language, welcome, how-it-works, selective-disclosure,
                           security, privacy, privacy-details
    setup/                 _layout (gate) + security (the PIN flow: create, confirm, "PIN set")
    +not-found.tsx
    (tabs)/_layout.tsx     Credentials · Scan · History · Settings (backBehavior firstRoute; gate)
    (tabs)/credentials/    _layout (Stack), index (list), [id] (detail placeholder)
    (tabs)/scan/           _layout, index (permission, scanner), paste, offer (summary), receive (review, adding, added)
    (tabs)/history/        _layout, index, [id] (placeholder)
    (tabs)/settings/       _layout, index, language, appearance, security (placeholder), about,
                           diagnostics (dev only), ui-kit (dev only)
  src/
    components/            Header, Button, Card, CredentialCard, StatusBadge, Badge, ListItem,
                           SectionHeader, LoadingState, EmptyState, ErrorState, OfflineNotice,
                           Toast, ConfirmDialog, Icon, Screen, AppText, ErrorBoundary, ChoiceList,
                           Checkbox
    onboarding/            steps, gate (THE gate rule), SetupProvider, security-setup (security status),
                           StartupProblem (Recovery / unavailable),
                           OnboardingStep, illustrations (react-native-svg)
    security/              pin (verifier, verifyPin, attempt record), pin-rules, constant-time,
                           screen-capture (release builds), setup-flow (biometric hook), keys (THE key
                           manager: private keys never leave it), key-self-test (Diagnostics),
                           secure-items (names, reads), wallet-reset (wipe, fresh install)
    offers/                parse-offer (THE reader of scanned text), pending-offer (memory only), scanner
                           parts, safe-fetch (THE fetch of offers), issuer-metadata, receive-flow (OpenID4VCI),
                           verify-credential (before every save)
    status/                status-client (signed statuses, Decision 033), live-channel (WebSocket, Decision 034), sync, toast, banner
    vault/                 the encrypted credential vault (AES-256-GCM files): vault, cipher, files,
                           record, VaultLockBridge, use-vault, dev-tools (Diagnostics)
    credentials/           status.ts: backend status → wallet state (the one mapping); claims.ts: groups, values
    theme/                 the shared tokens (design names, light/dark); useTheme; appearance
                           (Appearance setting); reduce-motion; contrast.ts
    i18n/                  i18next setup, languages, locales/en.ts, locales/si.ts (needs review)
    lib/                   crypto-setup, crypto-check, preferences (AsyncStorage), app-state
                           (restore before the first frame), format (dates)
    navigation/            routes.ts (route table), tabs.ts, TabStack, stack-options (Header),
                           status-bar, navigation-theme
    services/              api-client (EXPO_PUBLIC_API_BASE_URL, GET /health)
    config/                env (API URL parsing), app-info (versions, __DEV__ gates)
    fixtures/              synthetic SD-JWT for Diagnostics; sample-data (dev builds only)
    benchmark/             the crypto benchmark (only in bundles with EXPO_PUBLIC_CRYPTO_BENCHMARK=true)
  assets/images/           placeholder icon, adaptive icon, splash marks (generated)
  assets/fonts/            NotoSansSinhala-OFL.txt (licence of the bundled font)
  plugins/                 with-no-android-backup (Expo config plugin)
  scripts/                 fixture and artwork generators (Node, development only)
  test/                    Jest tests
```

## Storage rule

`@react-native-async-storage/async-storage` holds **non-secret preferences only** (Decision 023):
`univault.language`, `univault.appearance`, `univault.onboardingCompleted`,
`univault.privacyAcknowledgedAt` (ISO date + privacy text version), `univault.installationId` (a random
marker of this installation; missing = a new installation, everything in the secure store is wiped). It is unencrypted: never put
a key, credential, SD-JWT, claim, token, PIN or anything personal in it. Those go in secure
storage (`expo-secure-store`): today the PIN verifier (`univault.pinVerifier`), the
failed-attempt record (`univault.pinAttempts`), the biometric items and the holder keys
(`univault.holderKey.<kid>`, `univault.holderKeyIndex.<n>`, `univault.holderKeyNames.<n>`;
[holder-keys.md](../docs/security/holder-keys.md)), readable only on this phone while it is unlocked. Every
AsyncStorage key is listed in `src/lib/preferences.ts` (table in
[mobile-wallet.md](../docs/frontend/mobile-wallet.md) §9).

## First start and the gate

A fresh install opens onboarding (`/onboarding/language` … `/onboarding/privacy`), then
`/setup/security` (create and confirm the PIN; the installation key is created with it), and only
then the tabs; any URL into the tabs
before that is redirected (`src/onboarding/gate.ts`, [mobile-wallet.md](../docs/frontend/mobile-wallet.md)
§15–16). Screenshots are blocked on the PIN screen in release builds only, so development
screenshots work. To see onboarding again: **Settings → Diagnostics → Reset onboarding**
(development builds only; deletes the PIN and all holder keys, keeps the language and
appearance). **Settings → Diagnostics → Holder keys** runs a key self-test. **Settings →
Diagnostics → PIN hashing time** shows how long one PIN derivation takes on your phone (target
250–500 ms).

Credentials are kept in the **encrypted vault** ([credential-vault.md](../docs/security/credential-vault.md)):
never write credential data anywhere else. Settings → Diagnostics → Vault adds a sample credential and
runs the self-test.

**Damaged security data** opens the Recovery screen (Reset wallet) and a locked phone "Unlock your phone
and try again": [wallet-authentication.md](../docs/security/wallet-authentication.md) §10. A wallet set
up before 29 Nov 2026 is wiped once at its next start (no installationId yet).

## Testing fingerprint and face unlock on a phone

Biometric unlock stores a secret the phone releases only after its own fingerprint / face check
([docs/security/wallet-authentication.md](../docs/security/wallet-authentication.md)).

- **Android (Expo Go works):** enrol a fingerprint in the phone's settings first. After "PIN set"
  choose **Turn on**, or later **Settings → Security → Unlock with fingerprint**. **Test unlock**
  shows the fingerprint prompt; Cancel it to see the PIN prompt. Adding a new fingerprint in the
  phone's settings turns UniVault's fingerprint unlock off (you are asked for the PIN once).
- **iOS: Face ID / Touch ID need a development build**, not Expo Go (Expo Go lacks UniVault's
  Face ID permission text, so the secure store refuses). In Expo Go the wallet says so and uses
  the PIN. A development build: `npx expo run:ios` (Xcode) or an EAS development build.
- **App lock:** UniVault locks when it starts and when you leave it (home button, another app, the
  screen turning off) for longer than Settings → Security → "Lock after leaving the app"
  (Immediately by default). Pulling down the notification shade does not lock it. While it is
  away, the app-switcher preview shows only the navy UniVault cover. "Lock now" locks at once.
- **Lockout:** five wrong PINs lock PIN entry for 30 s (then 1 min, 5 min, 15 min, 1 h); closing
  the app does not end the lock. Diagnostics → Reset onboarding clears it.

### iOS development build (for Face ID; not done yet)

Face ID and Touch ID unlock need an app with UniVault's own `NSFaceIDUsageDescription` (it is in `app.config.ts`), so not Expo Go. **Nothing of this has been set up or tried**;
check each step against Expo's documentation for SDK 58 (verify). `expo-dev-client` is a new native dependency and a development build is a decision of its own (Decision 022):
do it on a branch, pin the version exactly, run `npm run doctor`, and never commit `ios/` or `android/`.

|                 | A. Mac with Xcode                                                                                                                               | B. EAS Build (no Mac)                                                                                                                                                            |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Needs           | A Mac, Xcode, CocoaPods, an Apple ID. A free Apple ID can sign for the own iPhone for 7 days (verify)                                           | An Expo account and a **paid Apple Developer Program** membership (a device build must be signed for registered iPhones)                                                         |
| Prepare         | `npx expo install expo-dev-client` (then pin it)                                                                                                | the same, and `npx eas-cli login`, `npx eas-cli build:configure` (a `development` profile with `developmentClient: true`, `distribution: internal`), `npx eas-cli device:create` |
| Build           | `npm run build:deps`, then `npx expo run:ios --device` (prebuild makes `ios/`)                                                                  | `npx eas-cli build --profile development --platform ios`                                                                                                                         |
| This repository | `../crypto-core` is a linked package and `../portal-ui/src/tokens.ts` is read by path: both exist on the Mac after cloning the whole repository | The whole repository must be uploaded, and crypto-core built on the server (an EAS hook such as `eas-build-post-install`) (verify). Without `.git` there, About says "unknown"   |
| On the iPhone   | Settings → Privacy & Security → Developer Mode on; trust the certificate (free Apple ID)                                                        | Developer Mode on; install from the link EAS shows                                                                                                                               |
| Run             | `npx expo start --dev-client`, the same Wi-Fi, allow Local Network                                                                              | the same                                                                                                                                                                         |

Then check: `http` to the PC's LAN address may be refused by App Transport Security in an own build (verify; a tunnel with https is the way round); biometric cases D of
[device-test-report.md](../docs/testing/device-test-report.md); `s2-wallet-keys-guide.md` step 11 (uninstall and reinstall). A simulator (Mac only) can imitate Face ID, but is no evidence for the
Secure Enclave and the Keychain.

## Device testing

The campaign on real phones: [device-test-report.md](../docs/testing/device-test-report.md) (cases, how-to per phone, results), [device-test-checklist.md](../docs/testing/device-test-checklist.md) (one page).
Settings → About → **Copy build info** gives what the report asks for. The commit in it is read by `build-info.ts` when Expo reads `app.config.ts`; "-dirty" means that tracked files differed
from it. Restart Metro after a commit.

## Design system

All UI follows [docs/design/design-system.md](../docs/design/design-system.md); every colour,
font, size and radius comes from `portal-ui/src/tokens.ts` through `src/theme` (never a hex value
in a component; tests fail otherwise). Status colours mean valid, expired, revoked and pending
only, each status shown as icon + word. One primary (azure) button per screen. The light/dark
theme follows the phone unless **Settings → Appearance** fixes it to Light or Dark.

## Developer screens

**Settings → Developer** (development builds only): **Diagnostics** (versions, crypto-core and
API checks, PIN hashing time, Reset onboarding) and **UI kit** (every component, variant and status in the current language and
colour scheme; switch the phone to dark mode to see the dark theme). Neither is reachable in a
release build.

## Crypto benchmark and production mode

Settings → Diagnostics → **Crypto benchmark** times the wallet's cryptography on the phone with synthetic data
([mobile-crypto-performance.md](../docs/testing/mobile-crypto-performance.md), steps: [s2-crypto-bench-guide.md](../docs/dev-log/evidence/s2-crypto-bench-guide.md)).
It exists only in bundles made with `EXPO_PUBLIC_CRYPTO_BENCHMARK=true`; otherwise Metro leaves its route and code out.

```powershell
# with the benchmark, in production mode (PowerShell, in wallet/)
npm run build:deps
$env:EXPO_PUBLIC_CRYPTO_BENCHMARK = 'true'
npx expo start --no-dev --minify --clear

# without it again
Remove-Item Env:EXPO_PUBLIC_CRYPTO_BENCHMARK
npx expo start --no-dev --minify --clear
```

`--clear` is needed whenever the flag changes (Metro caches bundles). Set the flag in the shell, not in `.env`: it must never reach a release.
In production mode (`__DEV__` false) the other Diagnostics tools are not there and screenshots are blocked. `npm run check:benchmark-bundle` proves that a
normal export is free of it. Expo Go in production mode is still not a release build (Sprint 5).

## Offline use

Unlocking, the list and the details need no network (docs/frontend/mobile-wallet.md §27). **In Expo Go the app's
JavaScript bundle (and, in development, its fonts and icons) comes from Metro on the PC, so the app cannot be
started cold while offline in development.** Show offline use by going offline (flight mode, Wi-Fi off) **after** the app
has loaded; lock and unlock work then too. Do not reload while offline. A cold start offline is checked with the
release Android build (Sprint 5, task 5.6). Steps:
[s2-wallet-offline-guide.md](../docs/dev-log/evidence/s2-wallet-offline-guide.md).

## Receiving and DPoP

Token and credential requests carry DPoP proofs (RFC 9449, `src/offers/dpop.ts`) of the key made for the credential
(Decision 031, [token-binding.md](../docs/security/token-binding.md)). A backend from before 30 Nov 2026 is refused as
`unsupported` (it does not offer DPoP): update both together. The phone's clock must be right to 60 seconds. If the
answer with the credential is lost, the wallet asks for it once more with the same token and key (Decision 032); a backend without
migration 0011 refuses that, and the credential must then be issued again.

## Status synchronisation

While it is unlocked, in the foreground and online, the wallet asks each issuer for the signed statuses of its credentials (Decision 033) and keeps one
WebSocket per issuer open that says when to ask again (Decision 034). [mobile-wallet.md](../docs/frontend/mobile-wallet.md) section 28; on the phone:
[s2-wallet-sync-guide.md](../docs/dev-log/evidence/s2-wallet-sync-guide.md). The phone's clock may be wrong by 10 minutes (receiving a credential: 60 seconds). The privacy text
changed (`privacy-v3`): onboarding is shown once more. After a change in crypto-core run `npm run build` in `crypto-core/`.

## Identifiers

| Setting                | Value                |
| ---------------------- | -------------------- |
| `android.package`      | `lk.univault.wallet` |
| `ios.bundleIdentifier` | `lk.univault.wallet` |
| `scheme` (deep links)  | `univault://`        |
| `slug`                 | `univault-wallet`    |

Changing the package or bundle id after a store release creates a different app, so these are
fixed now.

## Troubleshooting

| Problem                                                                                                   | Fix                                                                                                                                                                                                                                                                     |
| --------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Expo Go: "Project is incompatible with this version of Expo Go" / SDK mismatch                            | Update Expo Go from the store. Expo Go runs only the **current** SDK (58); an older Expo Go cannot open this project, and a newer one needs the project upgraded (`npx expo install expo@latest --fix`, a separate task).                                               |
| Expo Go keeps loading, or "Could not connect to development server"                                       | Phone and PC on the same Wi-Fi? Windows Firewall must allow TCP **8081** (rule above) and the network must be **Private**. Campus/guest Wi-Fi often blocks device-to-device traffic: use `npm run start:tunnel`.                                                        |
| Diagnostics: API "Not reachable (NETWORK_ERROR)" or "TIMEOUT"                                             | Check `EXPO_PUBLIC_API_BASE_URL` (LAN IP, port 4000, ends in `/api/v1`), the backend is running, firewall rule for **4000**. Open `http://<LAN-IP>:4000/api/v1/health` in the phone's browser to test outside the app. Restart `npm start` after editing `.env`.        |
| `npm run start:tunnel`: "Couldn't create a signed tunnel URL… not logged in"                              | That is Expo's own tunnel. This script uses ngrok (`--tunnel ngrok`, the `@expo/ngrok` dev dependency), which works without an Expo login (Sprint 1, Issue 1). If ngrok asks for an auth token, sign up at ngrok and run `npx ngrok config add-authtoken <token>` once. |
| "Cannot find native binding" (lightningcss, @parcel/watcher, …)                                           | npm optional-dependency bug (npm/cli#4828): delete `node_modules` and `package-lock.json` in `wallet/`, run `npm install`. The Windows bindings are pinned in `optionalDependencies`.                                                                                   |
| Jest fails in every file, or Metro / `expo export` cannot resolve `@univault/crypto-core`, under Git Bash | Run tests, `npm start` and `expo export` from PowerShell or cmd (the drive path issue of Sprint 1, Issue 6).                                                                                                                                                            |
| Metro: "@univault/crypto-core/node is Node.js only"                                                       | Import `@univault/crypto-core` (the universal entry). The `./node` entry uses `node:crypto`.                                                                                                                                                                            |
| Metro or Jest cannot find `crypto-core/dist`                                                              | Run `npm run build:deps` (the `start` / `test` scripts do it automatically).                                                                                                                                                                                            |
