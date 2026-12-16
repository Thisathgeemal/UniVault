# Mobile wallet (React Native + Expo)

**Sprint:** 2 · **Requirements:** NFR-02 (English / Sinhala), NFR-05, NFR-06 · **Decision:**
022 (Expo Router + Expo Go for Sprint 2) · **Code:** [`wallet/`](../../wallet/) ·
**Setup:** [wallet/README.md](../../wallet/README.md)

The holder's app. This document describes the project as initialised on 27 Nov 2026
(navigation, theme, languages, shared code, Diagnostics) and the **application shell** added the
same day: a stack per tab, the shared component set, credential status badges, light/dark
theming with a contrast rule, saved preferences and the developer UI kit. On 28 Nov 2026 it gained
**onboarding** (first start), the **gate** that keeps the wallet closed until onboarding and
security setup are done (section 15), and the **Appearance** setting (section 7); later that
day the **PIN** (section 16, [wallet-pin.md](../security/wallet-pin.md), Decision 025) and the
**wallet typography and layout pass** (section 17). Credential redemption (OpenID4VCI),
biometrics, app lock, the encrypted vault and presentations are added by the next Sprint 2 tasks
and will extend this document.

## 1. Stack

| Part        | Choice                                                                                                                                                                                                             |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Runtime     | Expo **SDK 58** (expo 58.1.0), React Native 0.88.1, React 19.3.0, Hermes                                                                                                                                           |
| Navigation  | Expo Router 58 (file-based): a root Stack, JavaScript bottom tabs (`expo-router/js-tabs`)                                                                                                                          |
| Language    | TypeScript **6.0.3**, strict (`exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`)                                                                                                                            |
| i18n        | i18next 27.2.7 + react-i18next 18.0.3 + expo-localization                                                                                                                                                          |
| Preferences | `@react-native-async-storage/async-storage` 2.2.0 (language, appearance, onboarding flags; section 9)                                                                                                              |
| Drawings    | `react-native-svg` 15.16.0 (`npx expo install`; the onboarding illustrations, section 15)                                                                                                                          |
| PIN         | `expo-secure-store` 58.0.3, `expo-screen-capture` 58.0.6 (`npx expo install`), `@noble/hashes` 2.4.0 (scrypt)                                                                                                      |
| Holder keys | `@noble/curves` 2.4.0 (ES256 / P-256, pure JavaScript), `@univault/crypto-core` (thumbprint, base64url); section 20                                                                                                |
| Fonts       | Noto Sans 400/500/600 + Noto Sans Sinhala 400/600 (`@expo-google-fonts/*` 0.4.2, OFL, per-weight imports), expo-font                                                                                               |
| Icons       | `@expo/vector-icons` (Ionicons), decorative only                                                                                                                                                                   |
| Gestures    | `react-native-gesture-handler` 3.3.0, `react-native-reanimated` 4.7.1, `react-native-worklets` 0.13.0 (`npx expo install`; in Expo Go SDK 58; babel-preset-expo adds the worklets plugin; swipe-to-dismiss toasts) |
| Tests       | Jest 30 + jest-expo 58 + React Native Testing Library 14                                                                                                                                                           |
| Shared code | `@univault/crypto-core` (universal entry), `@univault/portal-ui/tokens`                                                                                                                                            |

Every version is pinned exactly; the Expo-managed packages were added with `npx expo install`
so they match SDK 58, and `npm run doctor` (expo-doctor) checks the alignment (20/20 checks).

**Why TypeScript 6.0.3 here only:** Expo's version registry, `npx expo install --check` and
expo-doctor all expect `typescript ~6.0.3` for SDK 58, and Expo Go runs only the current SDK.
The other packages stay on 5.9.3; never TypeScript 7 (typescript-eslint does not support it).
Root lint parses every package with the root's TypeScript 6.0.3 and typescript-eslint 8.73.0
(supports TypeScript ≥ 4.8.4 < 6.1.0) and uses no type-aware rules, so the mix lints cleanly.

## 2. Structure

```
wallet/
  index.ts                  entry: src/lib/crypto-setup first, then expo-router/entry
  app/                      routes (Expo Router), section 3
  src/components/           the shared components, section 5
  src/credentials/          status.ts: backend status → wallet state, tone and icon (section 6)
  src/onboarding/           steps.ts, gate.ts (THE gate rule), SetupProvider, security-setup.ts
                            (PIN verifier + installation key), OnboardingStep, illustrations (section 15)
  src/security/             pin.ts (verifier, verifyPin, attempt record), pin-rules.ts,
                            constant-time.ts, screen-capture.ts, setup-flow.ts (section 16);
                            keys.ts (THE key manager), key-self-test.ts (section 20)
  src/theme/                theme from the shared tokens (light/dark), useTheme(), appearance.tsx
                            (Appearance setting), reduce-motion.ts, contrast.ts
  src/i18n/                 i18next; languages.ts; locales/en.ts, locales/si.ts
  src/lib/                  crypto-setup.ts, crypto-check.ts, preferences.ts, app-state.ts, format.ts
  src/navigation/           routes.ts (THE route table), tabs.ts, TabStack.tsx, stack-options.tsx,
                            status-bar.tsx, navigation-theme.ts
  src/services/             api-client.ts (EXPO_PUBLIC_API_BASE_URL)
  src/config/               env.ts (API URL rules), app-info.ts (versions, __DEV__ gates)
  src/fixtures/             synthetic SD-JWT for Diagnostics; sample-data.ts (dev builds only)
```

## 3. Navigation

### 3.1 Map

A root Stack holds onboarding, security setup and the tab navigator; **each tab has its own
Stack**, so a tab keeps its place when you switch away and back, and the tab bar stays visible
inside a tab. The gate (section 15) decides which of the three a holder may see.

```mermaid
flowchart TD
  Root["app/_layout.tsx<br/>root Stack + providers"] --> Index["/ (index.tsx)<br/>redirect by the gate"]
  Index -.-> CL
  Index -.-> OB["onboarding/_layout.tsx<br/>six steps (section 15)"]
  Index -.-> SU["setup/security<br/>PIN (section 16)"]
  Root --> OB
  Root --> SU
  Root --> Tabs["(tabs)/_layout.tsx<br/>bottom tabs, backBehavior firstRoute"]
  Root --> NF["+not-found<br/>unknown univault:// link"]

  Tabs --> CS["Credentials Stack"]
  Tabs --> SS["Scan Stack"]
  Tabs --> HS["History Stack"]
  Tabs --> ST["Settings Stack"]

  CS --> CL["/credentials<br/>list"] --> CD["/credentials/[id]<br/>detail (placeholder)"]
  SS --> SC["/scan<br/>QR scanner"]
  SC --> SP["/scan/paste"]
  SC --> SO["/scan/offer<br/>summary"]
  SC --> SV["/scan/request<br/>verification request"]
  SP --> SO
  SO --> SR["/scan/receive<br/>review, adding, added"]
  HS --> HL["/history<br/>list"] --> HD["/history/[id]<br/>detail (placeholder)"]
  ST --> SI["/settings"]
  SI --> LA["/settings/language"]
  SI --> AP["/settings/appearance"]
  SI --> SE["/settings/security<br/>placeholder"]
  SI --> AB["/settings/about"]
  SI -- "dev builds only" --> DI["/settings/diagnostics"]
  SI -- "dev builds only" --> UK["/settings/ui-kit"]
```

| Route                   | File                              | Screen                                                                                                      |
| ----------------------- | --------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `/`                     | `index.tsx`                       | Redirect where the gate says: onboarding, setup or `/credentials`                                           |
| `/credentials`          | `(tabs)/credentials/index.tsx`    | The vault grouped by organisation: needs attention, sections, EmptyState (section 25)                       |
| `/credentials/[id]`     | `(tabs)/credentials/[id].tsx`     | What is always shown, what the holder chooses, technical details, Remove (section 26)                       |
| `/scan`                 | `(tabs)/scan/index.tsx`           | Camera permission steps, QR scanner, why a code cannot be used (section 23)                                 |
| `/scan/paste`           | `(tabs)/scan/paste.tsx`           | Paste offer link                                                                                            |
| `/scan/offer`           | `(tabs)/scan/offer.tsx`           | Offer summary (from memory, never from the route)                                                           |
| `/scan/receive`         | `(tabs)/scan/receive.tsx`         | Receive a credential: review, adding, added, problems (section 24)                                          |
| `/scan/request`         | `(tabs)/scan/request.tsx`         | Verification request: who asks, what for, which credentials could answer (from memory; section 30)          |
| `/history`              | `(tabs)/history/index.tsx`        | Dev: sample entries; release: EmptyState                                                                    |
| `/history/[id]`         | `(tabs)/history/[id].tsx`         | With, when, link to the credential; unknown id → "not found"                                                |
| `/settings`             | `(tabs)/settings/index.tsx`       | Language, Security, About; Developer section (dev builds)                                                   |
| `/settings/language`    | `(tabs)/settings/language.tsx`    | English / සිංහල radio group, saved                                                                           |
| `/settings/appearance`  | `(tabs)/settings/appearance.tsx`  | Automatic / Light / Dark radio group, saved (section 7)                                                     |
| `/settings/security`    | `(tabs)/settings/security.tsx`    | Unlock with fingerprint switch, what the phone supports, Test unlock, Change PIN (coming soon); section 18  |
| `/settings/lock-delay`  | `(tabs)/settings/lock-delay.tsx`  | "Lock after leaving the app": Immediately / 30 s / 1 min / 5 min (section 19)                               |
| `/settings/about`       | `(tabs)/settings/about.tsx`       | Description, build info with Copy (version, commit, SDK, system, mode), Noto Sans Sinhala licence (OFL 1.1) |
| `/settings/diagnostics` | `(tabs)/settings/diagnostics.tsx` | Dev builds only (section 11)                                                                                |
| `/settings/ui-kit`      | `(tabs)/settings/ui-kit.tsx`      | Dev builds only (section 10)                                                                                |
| `/onboarding/*`         | `onboarding/*.tsx`                | The six onboarding steps and Privacy details (section 15)                                                   |
| `/setup/security`       | `setup/security.tsx`              | Create and confirm the 6-digit PIN, "PIN set" (section 16)                                                  |
| `/setup/biometrics`     | `setup/biometrics.tsx`            | "Use fingerprint to unlock?" (only with strong biometrics; section 18)                                      |
| anything else           | `+not-found.tsx`                  | "Page not found" + Go to my credentials                                                                     |

### 3.2 Typed, stable route names

Every path comes from **`src/navigation/routes.ts`** (`ROUTES.credentials`,
`ROUTES.credential(id)`, …; ids are URL-encoded as one segment). No screen writes a path string.
`test/routes.test.tsx` checks `ROUTE_FILES` against the files in `app/` in both directions and
renders every route on the real tree. Expo Router's own typed routes
(`experiments.typedRoutes`) stay **off**: their types are generated into the git-ignored
`.expo/types` by `expo start`, so a fresh clone (CI, `npm run typecheck`) would check against
different types than a developer machine.

### 3.3 Back navigation

- **Header back button:** the shared `Header` (drawn by every Stack through
  `src/navigation/stack-options.tsx`) shows a back button (iOS chevron, Android arrow, spoken
  "Back", 44 pt) only when the stack has a screen to go back to, so a tab's root never has one.
- **Deep links:** each tab stack sets `unstable_settings.anchor = 'index'`, so a link straight
  to `/credentials/<id>` still has the list underneath and Back goes to the list.
- **Android hardware back button** (follows the platform norm): pops the current tab's stack; at
  a tab's root it goes to the Credentials tab (`backBehavior: 'firstRoute'`); only at the
  Credentials root is it left unhandled, so Android closes (backgrounds) the app.
  `ConfirmDialog` closes on back (`onRequestClose` = cancel). `test/navigation.test.tsx`
  simulates `BackHandler` and checks each step.
- **Not found:** unknown routes render `+not-found`; unknown credential / history ids show a
  "not found" state with a way back to the list.

The deep-link scheme is `univault://` (`app.config.ts`). OS-level handling of
`openid-credential-offer://` links is a development-build feature (section 12).

## 4. Shared code and design tokens

### 4.1 crypto-core

- `@univault/crypto-core` is a `file:../crypto-core` dependency, built by the `pre*` hooks
  (`build:deps`), like the backend. Only the **universal entry** (`"."`) is used; Metro refuses
  `@univault/crypto-core/node` with an explanatory error (it needs `node:crypto`).
- **Metro** (`metro.config.js`): crypto-core is a watch folder (the npm symlink points outside
  `wallet/`), and modules resolve from `wallet/node_modules` first, then crypto-core's own
  `node_modules` (`@sd-jwt/core`, `@noble/hashes`). Paths are built with `path.join`, and the
  block list accepts either separator, so it works on Windows.
- **Hermes setup** (`src/lib/crypto-setup.ts`, imported first by `index.ts`): installs
  `crypto.getRandomValues` from `expo-crypto` (Hermes has none; spike limitation L3) and
  checks `TextEncoder`, `TextDecoder` (needed by `@owf/identity-common`, L4) and `BigInt` (L5),
  throwing a clear error at start-up if one is missing. No base64 polyfill: `@sd-jwt/core` and
  `@owf/identity-common` carry their own base64url code (no `atob`, `btoa` or `Buffer`).
  `crypto.subtle` is not available and not used.
- **Jest** runs the same code: `.mjs` files (`@sd-jwt/core`, `@owf/identity-common` are
  ESM-only) get jest-expo's Babel transform, and `modulePaths` resolves the symlinked files'
  imports from `wallet/node_modules`.

### 4.2 Design tokens

- **Single source:** `portal-ui/src/tokens.ts` ("Navy and azure", Decision 024; plain data:
  light and dark colours with the design-system names, usage tokens, status sets, component
  token sets, font families, the type scale, spacing, layout lengths, radii).
  `portal-ui/theme.css` is **generated** from it by `npm run build` in portal-ui
  (`renderThemeCss()`), and a portal-ui test fails if the committed CSS differs from what the
  tokens generate (the portal CSS changes with the tokens on purpose).
- **Wallet:** imports `@univault/portal-ui/tokens`. portal-ui is **not** an npm dependency of
  the wallet: a `file:` link exposed portal-ui's own development copy of React (for its web
  tests) to expo-doctor's duplicate-native-module check. Instead the specifier is mapped
  straight to the **source** file `portal-ui/src/tokens.ts` (plain TypeScript, no imports), so
  a fresh clone needs no portal-ui build: Metro (`resolveRequest`), TypeScript (`paths`) and Jest
  (`moduleNameMapper`). `app.config.ts` imports `../portal-ui/src/tokens.ts` (Expo's config
  loader; hence `allowImportingTsExtensions`), and the artwork script loads it with Node's
  built-in type stripping. Proven on 27 Nov 2026 with `portal-ui/dist` deleted: typecheck,
  tests, `npx expo export --platform android` and expo-doctor all pass.
- **`src/theme`** IS the tokens: `lightColors` / `darkColors` with the design-system names
  (section 7), the type scale (px = points), spacing on a 4 pt base, radii. No colour, size or radius
  value is written in the wallet: a test scans `src/` and `app/` for hex colours, and ESLint's
  `react-native/no-color-literals` rejects colour literals in styles.

## 5. Components (`src/components`)

Themed only from the tokens, accessible (section 8) and tested (`test/components.test.tsx`).
Text comes in already translated (`t()`); the few fixed words a component shows itself (Back,
Cancel, Try again, Loading…, Dismiss message, Status last checked …) it translates itself.

| Component                 | One line                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AppText`                 | Themed text in the design type scale (`display` … `caption`; `mono` = system monospace, Diagnostics only), tones text / muted / subtle / accent / error / on-brand / on-brand-muted, Noto Sans or Noto Sans Sinhala by weight, dynamic type (capped 2×)                                                                                                                                                                               |
| `Screen`                  | `bg` page, safe-area aware (left/right; the Header handles the top), space-4 sides and top, space-6 between sections and at the bottom, at most 560 pt wide (centred on tablets), scrolls by default; `list`: the child is a list with the same layout (`SCREEN_CONTENT`)                                                                                                                                                             |
| `Header`                  | Title (wraps; h2 20 on tab roots, h3 16 on detail screens), optional back button, up to two icon actions; taller bar (space-4 / space-3 around the title on roots, space-2 on detail) below the safe-area inset; side padding space-4; `tone` brand (every tab screen and every screen inside a tab: on-brand title, back arrow and actions) or surface (outside the tabs); focus ring on its buttons (`focus-ring-on-brand` on navy) |
| `Button`                  | Design kinds `primary` (accent), `secondary` (surface + border-strong), `text` (accent-text), `destructive` (status-revoked), `onBrand` (role-tag-bg, on navy only); `loading` and `disabled`; optional icon; 44 pt, radius-md, label 16 / 600                                                                                                                                                                                        |
| `ChoiceList`              | A single choice as a radio group (`radio` + `checked`, filled / empty radio icon, selected = accent fill): labels only, body 16, rows ≥ 56 pt (Language, Appearance, onboarding language)                                                                                                                                                                                                                                             |
| `Checkbox`                | A `checkbox` row with its checked state, box / ticked-box icon, 44 pt, wrapping label ("I understand")                                                                                                                                                                                                                                                                                                                                |
| `Card`                    | `surface` with a hairline `border` and an optional `h3` header title                                                                                                                                                                                                                                                                                                                                                                  |
| `CredentialCard`          | `brand` card, radius-lg: issuer initial on a role-tag-bg circle, issuer and expiry `on-brand-muted`, title and holder `on-brand`, StatusBadge in its own pill, optional last check (caption); **replaced: dimmed** (`surface-sunken`, `border`, `text-muted`, no opacity) with "Replaced by a newer version"; one pressable element whose label has everything; organisation name at most two lines                                   |
| `ClaimRow`                | One claim: label above value(s), read as "label, value"; hidden ID number with Show / Hide, photo thumbnail, Copy; its own state, so everything is hidden again when it is unmounted                                                                                                                                                                                                                                                  |
| `Collapsible`             | A section closed until its title is pressed (button, expanded / collapsed announced)                                                                                                                                                                                                                                                                                                                                                  |
| `CredentialSkeleton`      | Grey blocks without data while a credential is decrypted (busy, "Loading…")                                                                                                                                                                                                                                                                                                                                                           |
| `PhotoView`               | A photo over the whole screen with Close and Android back; **not a Modal** (that would be above the lock screen)                                                                                                                                                                                                                                                                                                                      |
| `CredentialSectionHeader` | Heading of a group in the credential list: name (`h3`, at most two lines), web address and count (captions, text-muted); one spoken heading with the full name                                                                                                                                                                                                                                                                        |
| `StaleMarker`             | "May be out of date" in an expired-colours pill with its own icon, next to a StatusBadge and never instead of it (section 27)                                                                                                                                                                                                                                                                                                         |
| `StatusBadge`             | A credential's state: icon + word in its status set's pill (section 6)                                                                                                                                                                                                                                                                                                                                                                |
| `Badge`                   | Pill (radius-sm) with a word and optional icon: a status set (valid, expired, revoked, pending) or neutral                                                                                                                                                                                                                                                                                                                            |
| `ListItem`                | Row inside a Card (min 56 pt): leading icon (text-muted), optional field `label` above the title (14, muted), title (16), subtitle and trailing value (14, muted), chevron; a pressable row is one button                                                                                                                                                                                                                             |
| `SectionHeader`           | `h3` heading above a group; `Section` = heading + content kept together (space-2), the Screen puts space-6 between sections                                                                                                                                                                                                                                                                                                           |
| `PinPad`                  | Six dots (filled / outlined) announced as "3 of 6 digits entered" (never the digits, polite live region) and a 1–9 / 0 / Delete pad, keys ≥ 56 pt, the position left of 0 an invisible spacer (no border or fill, not focusable or announced), no system keyboard, shake on error unless reduce motion; controlled (the parent clears the value on completion)                                                                        |
| `BottomActions`           | Footer of onboarding and setup screens: surface, border top, full-width buttons stacked (primary first), space-4 + bottom inset, ≤ 560 pt; `tone="brand"` on a full-navy screen (the lock screen: no footer of its own, no border)                                                                                                                                                                                                    |
| `Toggle`                  | On/off switch in the tokens (accent / border-strong track, surface thumb that moves), role `switch` with checked and disabled announced, 44 pt; controlled                                                                                                                                                                                                                                                                            |
| `SuccessState`            | Success after a setup step: circle-check in accent inside a 96 pt brand-soft circle (never status colours), `h2` heading (announced) and one line, centred as one group; the check mark scales in (250 ms) unless reduce motion                                                                                                                                                                                                       |
| `ProcessingState`         | Indeterminate spinner (native) + message ("Securing your PIN…", "Checking your PIN…") as one busy progressbar, announced on appearance; `fullScreen`: a step of its own, large spinner and message centred; used with `withMinimumDuration` (≥ 600 ms) and `yieldToUi` from `src/lib/timing.ts`                                                                                                                                       |
| `LoadingState`            | Spinner + visible message, announced as busy                                                                                                                                                                                                                                                                                                                                                                                          |
| `EmptyState`              | Decorative icon (text-muted on surface-sunken) or drawing (on a brand-soft panel), title, explanation, optional action                                                                                                                                                                                                                                                                                                                |
| `ErrorState`              | Alert icon (revoked colours), title, message announced as an alert, optional "Try again"                                                                                                                                                                                                                                                                                                                                              |
| `OfflineNotice`           | Offline banner: `status-expired-bg` with `status-expired-text` and an offline icon, a `message`, announced politely (list, detail, scanner, offer summary, review; section 27)                                                                                                                                                                                                                                                        |
| `Toast`                   | `ToastProvider` + `useToast().show({ message, tone })`: inverted (text colour as background), one at a time, FIFO queue (max 3), 4 s, close button; swipe left / right to dismiss (past 35 % of its width or a flick ≥ 800 pt/s, else springs back; timer paused while touched), a screen-reader "dismiss" action, reduce motion: no slide (gesture-handler + reanimated; `GestureHandlerRootView` in the root layout)                |
| `ConfirmDialog`           | Modal title + message, Confirm / Cancel, destructive variant, loading; back button and backdrop (brand scrim) cancel                                                                                                                                                                                                                                                                                                                  |
| `Icon`                    | The one wrapper over `@expo/vector-icons` Ionicons: theme colour, decorative unless given a `label`                                                                                                                                                                                                                                                                                                                                   |
| `ErrorBoundary`           | Friendly fallback with "Try again"; reports the error name only                                                                                                                                                                                                                                                                                                                                                                       |

## 6. Credential status badge

`src/credentials/status.ts` holds the ONE mapping from the backend's effective status (the public
status endpoint, `effectiveStatus()`) to the wallet state, `walletStatusFromBackend()`, plus two
wallet-only states. Each state uses one of the design system's four status colour sets, with its
own icon and word. Anything else (including `pending`, which never reaches a wallet) is shown as
"Not checked yet" rather than guessed.

| Backend effective status | Wallet state | Colour set | English         | Sinhala          | Icon (Ionicons)    |
| ------------------------ | ------------ | ---------- | --------------- | ---------------- | ------------------ |
| `valid`                  | `valid`      | valid      | Valid           | වලංගුයි            | `checkmark-circle` |
| `expired`                | `expired`    | expired    | Expired         | කල් ඉකුත් වූ         | `time` (clock)     |
| `revoked`                | `revoked`    | revoked    | Revoked         | අවලංගු කළ         | `ban`              |
| `superseded`             | `replaced`   | pending    | Replaced        | ප්‍රතිස්ථාපනය කළ    | `swap-horizontal`  |
| – (stale / offline)      | `notChecked` | expired    | Not checked yet | තවම පරීක්ෂා කර නැත | `cloud-offline`    |
| – (request running)      | `checking`   | pending    | Checking…       | පරීක්ෂා කරමින්…      | `sync` (refresh)   |

- **Design rules:** stale or offline status uses the expired colours; verification failures and
  anomalies (later) use the revoked colours; status colours mean nothing else. A status icon
  never sits directly on navy: on a credential card it is always in its `status-*-bg` badge (radius-sm)
  (tested).
- **Same words as the issuer portal:** the four shared labels ("Valid" replaced "Active" on
  27 Nov 2026) are copied from the portal's `credentials.statuses` in `en.ts` and `si.ts`, and the
  credential type names from its `credentialTypes`. `test/status.test.tsx` imports the portal's
  locale files and fails if any of them differ. The portal says "Replaced" / "ප්‍රතිස්ථාපනය කළ"
  for `superseded` everywhere (badge, holder page, dashboard).

## 7. Theming and contrast

- **"Navy and azure"** ([design-system.md](../design/design-system.md), Decision 024): light and
  dark. The same token names in both themes (`theme.colors.brand`, `textMuted`, `statusValidBg` …),
  values from `portal-ui/src/tokens.ts`. In dark, `brand` is lighter than `bg`, so credential
  cards still stand out, and `accent` is a lighter azure with a deep navy label.
- **Appearance setting** (Settings → Appearance, below Language; `src/theme/appearance.tsx`):
  "Automatic" (default), "Light" or "Dark", in that order, labels only (no helper text; the
  helper line tried earlier on 28 Nov was removed) (Sinhala ස්වයංක්‍රීය / ආලෝකමත් / අඳුරු, for native review);
  the Settings row shows the current label. The stored values are unchanged (`system` | `light` |
  `dark`): "Automatic" is only the new label for `system` (it was "Use device setting" until 28 Nov),
  so choices saved before the rename still work (tested). The **effective scheme** is the choice,
  or the phone's scheme (`useColorScheme()`) for Automatic; only then do live system changes
  apply. `useTheme()` reads it, so every screen,
  Header, the tab bar, dialogs and toasts change at once; the navigation container gets a theme
  from the same tokens (`navigation-theme.ts`) and the phone's root view the theme's `bg`
  (`expo-system-ui`). Native UI follows through `Appearance.setColorScheme()` (set in the same
  event as the choice; `unspecified` hands it back to the phone). Saved as `univault.appearance`
  and restored with the language before the first frame (no flash of the wrong theme).
- **Status bar** (`src/navigation/status-bar.tsx`): ONE `<StatusBar>` whose style is computed,
  never set imperatively: light content while a screen with the navy header is focused (every
  tab screen and every screen inside a tab: the brand stack header calls
  `useBrandStatusBarWhileFocused()`), and on the lock screen and privacy cover, in both themes;
  otherwise (onboarding, setup, not found) dark content on light, light content on dark. So a
  theme change, even a live system change, never leaves dark icons on navy.
- **60-30-10 in the wallet:** `bg` screens, a `surface` bottom tab bar with a `border` top edge
  and `surface` list rows; the `brand` header on every tab screen and every screen inside a tab
  (tall on the tab roots, compact with an on-brand back arrow inside a tab; one `Header` from
  `useStackScreenOptions('brand')` in `TabStack`; light status-bar content) and `brand`
  credential cards (radius-lg); onboarding, setup and the lock screen keep their full-screen
  layouts; `accent` for the one
  primary action per screen and the active tab icon and label (inactive: `text-muted`).
- **Type:** the design scale (display 32/40 … caption 12/18, body 16/26), Noto Sans 400/500/600
  and Noto Sans Sinhala 400/600 (a 500 label uses Sinhala 600), the same sizes in both scripts.
  Only the five weights are bundled (per-weight imports; a package's index would add about 20
  unused font files; a test guards it). Mono: the system monospace on Diagnostics only (bundling
  JetBrains Mono for one developer screen was not worth the app size).
- **Contrast rule:** every pairing the design system uses (`DESIGN_PAIRS`) and every component
  pair (`colorPairs()`, built from `toneColors` / `buttonColors`) in `src/theme/contrast.ts` must
  meet **WCAG AA in light and dark**: 4.5:1 normal text; 3:1 large text, icons, input borders and
  the focus ring. Translucent `role-tag-bg` is composited over `brand`. `test/contrast.test.ts`
  checks 105 pairs in light and 104 in dark (since 28 Nov also the onboarding illustration lines on
  navy, the progress dots, the checkbox and point icons; lowest unchanged: text 4.58:1 light,
  4.90:1 dark; borders 3.08:1 light, 3.24:1 dark). One source pairing fails in dark: `text-subtle` on `brand-soft` 4.04:1, so
  wallet text on a brand-soft panel uses `text-muted` (5.77:1). Disabled controls (55 % opacity)
  are exempt, as in WCAG.
- **No hex anywhere:** no colour literal in `src/` or `app/` (`test/theme.test.ts`,
  `portal-ui/test/tokens.test.ts`, ESLint `react-native/no-color-literals`).

## 8. Accessibility and languages

- **Touch targets:** every pressable (buttons, header back/actions, list rows, credential cards,
  language options, tab items, toast close) has `minHeight` (and for icon buttons `minWidth`)
  44 pt (Apple HIG; Android's 48 dp through padding).
- **Roles and labels:** buttons `role="button"` with a label and disabled/busy state; language
  options are `radio`s in a `radiogroup` with `checked` and an explicit label; screen, card,
  section and dialog titles are `header`s; ErrorState and toasts are `alert`s; LoadingState is
  a busy `progressbar`; a CredentialCard is ONE button whose label reads type, issuer, holder,
  expiry and status; icon-only buttons always have a spoken label; decorative icons (`Icon`
  without `label`) are hidden from screen readers.
- **No colour-only meaning:** every status has its own icon AND its own words; selected tabs
  switch to a filled icon; the selected language shows a filled radio icon.
- **Dynamic type:** text scales with the OS text size (`allowFontScaling` stays on; capped at 2×
  by `maxFontSizeMultiplier` so extreme sizes do not break layouts). Screens scroll; text
  wraps (`flexShrink`, no `numberOfLines`); containers use `minHeight`, never fixed heights (the
  avatar and icon circles too); dialog buttons stack vertically.
- **Languages (NFR-02):** every string, including accessibility labels, goes through `t()`. The
  start language is Sinhala if the phone's first preferred language is Sinhala, otherwise
  English, unless a choice was saved (section 9). `si.ts` is marked "needs native-speaker
  review"; a test checks key parity, Sinhala script and placeholders. Architecture, the lint rule against literal
  text, dates, plurals, native prompts, the pseudo-locale and the review process: section 34.
- **Fonts:** Noto Sans and Noto Sans Sinhala are bundled and loaded with expo-font before the
  splash screen hides (if loading fails, the system font is used). While the UI is in Sinhala,
  text uses Noto Sans Sinhala; the design line heights are generous enough for its vowel signs
  in both scripts (the old 1.7 Sinhala multiplier is gone).

## 9. Preferences and the storage rule

- **AsyncStorage holds non-secret preferences only** (Decision 023). `src/lib/preferences.ts`
  lists every key in `PREFERENCE_KEYS`; `test/preferences.test.tsx` checks nothing else is ever
  written and each key only ever gets its allowed values:

  | Key                              | Values                                                                  | Written by                                          | Read for                                                                 |
  | -------------------------------- | ----------------------------------------------------------------------- | --------------------------------------------------- | ------------------------------------------------------------------------ |
  | `univault.language`              | `en` \| `si` (same name as the portals' key)                            | Settings → Language, onboarding language step       | i18n before the first frame                                              |
  | `univault.appearance`            | `system` (shown as "Automatic") \| `light` \| `dark` (missing = system) | Settings → Appearance                               | the effective theme                                                      |
  | `univault.onboardingCompleted`   | `true` (missing = not done)                                             | Privacy step, "Set up security" (with the next key) | the gate                                                                 |
  | `univault.lockDelay`             | `immediately` \| `30s` \| `1m` \| `5m` (missing = immediately)          | Settings → Security → Lock after leaving the app    | the app lock                                                             |
  | `univault.privacyAcknowledgedAt` | JSON `{ "at": ISO instant, "version": "privacy-v4" }`                   | Privacy step, "Set up security" (one `multiSet`)    | the gate (version must be current)                                       |
  | `univault.installationId`        | 32 hex characters, random                                               | first start, wallet reset                           | fresh-install detection: missing → wipe (wallet-authentication.md §10.4) |
  | `univault.perfLogEnabled`        | `true` (missing = off); DEVELOPMENT BUILDS ONLY                         | Diagnostics → Performance log                       | whether a share writes its NFR-07 timings (§32, Decision 067)            |
  | `univault.perfLog`               | JSON array of ≤ 200 timing entries (`parsePerfLog()`); DEV ONLY         | `perfFinish()` after a share, while the log is on   | Diagnostics → Export / Clear (§32)                                       |

  A wallet reset (Recovery; Diagnostics → Reset onboarding) removes `SETUP_PROGRESS_KEYS` (the two
  onboarding keys, the installationId and the two performance log keys) and every secure-store item, and keeps the language and appearance. The onboarding flags only choose the first
  screen; they protect nothing. Whether security is set up is NOT a preference: it is "a PIN
  verifier and the installation key exist in the secure store". (The placeholder `univault.securitySetupCompleted` of
  the onboarding task was removed with the PIN.)

- **Secure store (`expo-secure-store`)**: `univault.pinVerifier` (the scrypt verifier) and
  `univault.pinAttempts` (failed-attempt record for app lock), both
  `WHEN_UNLOCKED_THIS_DEVICE_ONLY`, no OS prompt, excluded from Android backup (section 16); with the
  same options `univault.holderKey.<kid>` (one private key each) and `univault.holderKeyIndex.<n>`
  (public metadata, 3 entries per page) with `univault.holderKeyNames.<n>` (section 20). Every name has the
  prefix `univault.` and comes from `src/security/secure-items.ts` or `keys.ts`.

- **Never in AsyncStorage:** keys, credentials, SD-JWTs, claims, tokens, PINs or anything
  personal. AsyncStorage is unencrypted (device backups, rooted phones). Those go in **secure
  storage** (`expo-secure-store`: iOS Keychain / Android Keystore); credentials go in the encrypted
  vault (its task).
- **No flash of the wrong language, theme or screen:** the root layout keeps the splash screen
  up until the fonts and `restoreAppState()` (`src/lib/app-state.ts`: language applied, appearance,
  setup state) are done, so the first frame is already in the right language and theme, on the
  screen the gate allows (tested with held storage reads). A failing
  read falls back to the device language; a failing write still switches the language for this
  session, and the toast says it could not be saved.

## 10. UI kit (development builds only)

`/settings/ui-kit` shows every component and variant in the current language and colour
scheme: buttons in every kind × normal / disabled / loading (on-brand buttons on a navy panel),
every StatusBadge state, every badge tone, a CredentialCard per status (sample data), list items,
headers (with back and two actions), loading / empty / error states, the **OfflineNotice**, the
**disclosure panel** token set for the later disclosure screen (`componentTokens.disclosurePanel`:
`brand-soft` panel, `text` title, `text-muted` body, `accent-text-on-soft` link), and Toast
(single, queue of three) and ConfirmDialog (normal and destructive) triggers. For screenshots and
visual review. It is the one screen with several primary buttons (it is a catalogue).

**Hidden in release builds:** Settings shows no Developer section, and the screen itself says
"only available in development builds". The screen gates on an inline `!__DEV__ ||
!uiKitEnabled()`, which Metro folds in a release build, so the kit's code is dropped from the
bundle (checked with `npx expo export --platform android`: its test IDs are absent; a test keeps
the inline gate). The synthetic sample data (`src/fixtures/sample-data.ts`) is gated at the
screens but still imported, so its invented strings remain in the release bundle, never shown;
it goes when the vault replaces it.

## 11. Diagnostics (development builds only)

Gated by `__DEV__` (false in release builds; the Settings link is hidden and the screen says
"only available in development builds"). Since 28 Nov the screen gates on an inline
`!__DEV__ || !diagnosticsEnabled()`, so Metro drops its checks (and Reset onboarding) from release
bundles (checked with `npx expo export --platform android`: their test IDs are absent).

| Check                   | What it does                                                                                                                                                                                                                                   |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| App and device          | App version, Expo SDK, platform + OS version, Hermes on/off, API base URL (or what is wrong with it)                                                                                                                                           |
| crypto-core check       | Decodes `src/fixtures/diagnostics-credential.ts` with `decodeSdJwt`, re-validates every digest with `validateDisclosures`, checks the `vct` and the 5 expected claim names: "5 of 5 disclosures decoded" + Pass/Fail                           |
| Reset onboarding        | `onboardingResetEnabled()` (dev only): a ConfirmDialog, then removes the onboarding and privacy flags and deletes every UniVault secure-store item (keeps language and appearance); the gate opens `/onboarding/language`                      |
| Holder keys             | Number of keys, shortened installation kid, algorithm, created date; **Run key self-test**: temporary key → sign → verify with the public key → a changed message must fail → delete → Pass / Fail and the time. Public data only (section 20) |
| Screen capture          | "Block screenshots and recents preview" (`Toggle`, off by default, in memory only): turns on the release builds' whole-wallet block (`FLAG_SECURE` on Android) to try it in Expo Go (wallet-authentication.md §9)                              |
| Signature check (RS256) | Six published Wycheproof signatures (three valid, three not) through crypto-core's `verifyRs256()`, five times each: "6 of 6 test signatures as expected", Pass / Fail and the average time per verification on this phone (Decision 030)      |
| PIN hashing time        | One scrypt derivation with the default PIN parameters on random data (never a PIN): shows N / r / p, memory and the time in ms, to compare with the 250–500 ms target on a real phone (wallet-pin.md §5)                                       |
| API reachability        | `GET <EXPO_PUBLIC_API_BASE_URL>/health` (8 s timeout): Reachable with the server status (`ok` / `degraded`) and HTTP code, or the error code (`NETWORK_ERROR`, `TIMEOUT`, …)                                                                   |

The fixture is synthetic: invented claims, an `.example` issuer, signed by a throwaway RS256 key
that `npm run fixture:diagnostics` generates and discards (no private key exists anywhere; the
holder `cnf` key is public only). The same fixture is checked in Jest.

## 12. Expo Go now, development build later

| Feature                                                                                               | Expo Go (Sprint 2)                      | Needs a development build                 |
| ----------------------------------------------------------------------------------------------------- | --------------------------------------- | ----------------------------------------- |
| Navigation, theme, i18n, fonts, Diagnostics                                                           | ✅                                      |                                           |
| SD-JWT decode / present (crypto-core, @noble, pure JS)                                                | ✅ (spike: Hermes OK)                   |                                           |
| Random bytes, SHA digests, AES (`expo-crypto`)                                                        | ✅                                      |                                           |
| Camera QR scanning (`expo-camera` 58.0.14), haptics (`expo-haptics` 58.0.8)                           | ✅                                      |                                           |
| Secure key storage (`expo-secure-store`), fingerprint / device passcode (`expo-local-authentication`) | ✅                                      |                                           |
| Face ID on iOS (with UniVault's permission text)                                                      | ❌ (Expo Go falls back to the passcode) | ✅                                        |
| Push notifications (revocation alerts)                                                                | ❌ (removed from Expo Go on Android)    | ✅                                        |
| OS-level `openid-credential-offer://` links opening the app                                           | ❌ (Expo Go owns the links)             | ✅ (own scheme / intent filters)          |
| Native RSA (`react-native-quick-crypto`)                                                              | ❌                                      | ✅ (not planned: Decision 007 uses ES256) |
| Own icon, splash and app name on the home screen                                                      | ❌ (Expo Go's)                          | ✅                                        |

Decision 022 records the switch criterion: an EAS development build when push notifications or
OS-level offer links are needed (Sprint 4–5 at the latest for the Android release).

## 13. Configuration and privacy

- **`EXPO_PUBLIC_API_BASE_URL`** (`wallet/.env`): the backend base URL **including `/api/v1`**
  as reachable from the phone (LAN IP or tunnel, never `localhost`). Empty means not set;
  the `.env.example` placeholder is refused; a loopback host is flagged in Diagnostics.
- **Everything `EXPO_PUBLIC_*` is public** (compiled into the bundle). eslint-plugin-expo
  enforces reading it as `process.env.EXPO_PUBLIC_…` in full, so Expo can inline it.
- **App config** (`app.config.ts`) holds no secrets; `extra` has one member, `build`: the git commit (short hash, "-dirty" when tracked files differ from it) and its date, read by
  `build-info.ts` on the computer, "unknown" without git. A test checks it. Settings → About shows it with the SDK, React Native and system versions, Expo Go or standalone, and the mode
  (`src/config/build-info.ts`); **Copy build info** copies seven lines of plain text (English) through `copyText()`: no address, identifier or anything of the holder's.
  Permission texts: camera ("scan QR codes: credential offers… verification requests") and
  Face ID ("unlock your wallet and confirm before you share a credential"). Android shows its own
  permission wording; the app will explain each permission on screen before asking.
- **Backend:** listens on all interfaces already (`app.listen(PORT)` without a host); the
  Windows Firewall must allow TCP 4000 (backend) and 8081 (Metro). To scan offers with a phone,
  `PUBLIC_BASE_URL` must be the PC's LAN address (e.g. `http://192.168.1.20:4000`, not localhost) or a tunnel (it is the OpenID4VCI
  `credential_issuer` in the QR code).
- **Logging:** no request or response bodies, claim values or error messages are logged; the
  ErrorBoundary reports error names only, and Diagnostics shows counts and pass/fail only.

## 14. Tests

`wallet/test/` (Jest + React Native Testing Library), 45 files, 1894 tests. `test/setup.ts`
fails any test that writes an unexpected `console.error` or `console.warn` (fix the cause;
the allow-list for unavoidable third-party noise is empty), so the suite runs silent. It also
installs AsyncStorage's official in-memory mock (emptied before every test, then seeded with a
holder who finished onboarding and has a PIN verifier for `TEST_PIN` and an installation key in an in-memory secure-store
mock, `test/setup-state.ts`, so the gate opens the tabs; `expo-crypto`'s random fill comes from
Node's CSPRNG; gate and onboarding tests start from `freshInstall()`,
`seedOnboardedWithoutSecurity()` or `seedPinWithoutKey()`), the per-weight font
mocks and expo-font's `useFonts`, and the splash-screen mock for the root layout, gesture-handler's Jest setup and a small reanimated
mock (`test/mocks/reanimated.ts`, also mapped over `react-native-reanimated/mock` in
`jest.config.js`, because reanimated 4.7's own mock loads the real module and throws under
jest-expo; worklets is made unavailable so gesture-handler uses its JS path). Never `spyOn` +
restore the AsyncStorage mock's functions: restoring a `jest.fn` removes its in-memory
implementation (use `mock…Once`).

| File                          | Tests | Covers                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ----------------------------- | ----: | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `onboarding.test.tsx`         |    91 | **The gate** (rule; first start → onboarding; onboarded without security → setup; both → tabs; typed tab URLs and `/setup/security` redirected; finished holders can't re-enter; an old privacy-text version re-runs onboarding); every step in **en and si**; language applies at once; **Next / Back / swipe / Skip**, Skip never passes Privacy; **"I understand" required, acknowledgement stored with date and version**; Privacy details; **Android back** (exit on step 1, previous step after, also after Skip); **"Step X of Y"** labels and live region (en, si); **reduce motion** (stack and dialog); **dark theme** and large-text-safe layout, one primary per step; setup placeholder (dev only, inline gate); **Reset onboarding** (confirm, keeps language and appearance, failure, hidden in release)                                                                                                                                                                                                                                                                                                                                  |
| `benchmark.test.tsx`          |    56 | The crypto benchmark: flag (app and Metro), every operation with the wallet’s own code, compatibility, environment, screen, share text without secrets, texts ([mobile-crypto-performance.md](../testing/mobile-crypto-performance.md))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `pin-rules.test.ts`           |    60 | Six digits only; every weak pattern (all the same, 20 sequences incl. wrapping, repeated blocks, counting pairs, mirrored, the common list, none duplicating a rule); 2,053 of 1,000,000 refused; ordinary PINs pass; the message has no PIN                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `pin.test.ts`                 |    21 | Verifier `{ v, alg, params, salt, hash }`; random salt per setup; WHEN_UNLOCKED_THIS_DEVICE_ONLY + no prompt on every call; nothing in AsyncStorage; verifyPin right / wrong / malformed / failing (never throws), constant-time compare used, stored parameters used; bounds; gate check; delete; attempt record; Diagnostics timing                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `app-lock.test.tsx`           |    33 | The return rule (delay, clock backwards, unknown time) and the prompt exemption window (min(delay, 30 s), 30 s for Immediately); away during a prompt: 5 s stays unlocked, 2 min (5 min delay) locks + dismisses as cancelled with no attempt counted, a cancel while still away after the window locks, within it does not, the lock screen's own prompt is untouched, a late fingerprint success after the dismissal does not count; whole-wallet screen capture blocked in release, the dev Diagnostics switch on / off and never saved; starts locked after setup, never in onboarding / setup; one automatic prompt, cancel → no loop, Unlock retries, wrong PIN stays locked; deep link shown after unlock; Android back leaves the app; lockout countdown on the lock screen; content hidden and untouchable; background → active with Immediately locks, 'inactive' alone never, 30 s delay (10 s / 31 s), clock backwards; privacy cover on inactive / background; our own prompt never re-locks; fingerprint auto prompt and Use PIN; Lock now (no auto prompt) and Diagnostics reason; the delay screen, saved and restored; onLock listeners |
| `biometrics.test.tsx`         |    59 | Capability mapping (no hardware, not enrolled, weak only, strong, strong without key binding, iOS Expo Go, native failure) and kind names; **enable stores 32 random bytes with `requireAuthentication` and this-device-only** (iOS read-back, Android prompt on store), failures leave nothing; **unlock only when the secret is released**, cancel / lockout / error classified; **invalidated → off + secret deleted**; **a boolean `authenticateAsync` success is never accepted**; authenticate(): no PIN, biometric once, fallback to the PIN prompt, one "Use fingerprint" retry, pinOnly, notice on changed biometrics; **attempt limits** (schedule, refused while locked, restart persistence, reset), countdown text and announcements every 10 s (fake clock); Settings → Security (status, switch on / off with PIN, Test unlock results, Change PIN); setup step shown / skipped with its line; **nothing secret in logs, results, routes or AsyncStorage**                                                                                                                                                                                |
| `pin-flow.test.tsx`           |    30 | PinPad keys, labels, ≥ 56 pt, dots "n of 6 digits entered", Delete, shake / reduce motion; flow intro → create (weak refused) → confirm (mismatch, retry, back to create after 3, start again, save failure) → "PIN set" → tabs; biometric hook route; Android back; gate (no verifier → setup, verifier → tabs, no tab flash); screen capture only when !**DEV**; **the PIN never in logs, routes, storage or errors**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `appearance.test.tsx`         |    27 | Exactly Automatic / Light / Dark with **no helper text** (en and si), **a saved `system` still shows as Automatic**, the Settings row shows the selected label; effective scheme; native `Appearance.setColorScheme`; each option applies at once (screen, header, tab bar, other tabs, dialog) and is saved; not-saved toast; simulated restart: first frame already dark; "Automatic" follows a simulated live system change, Light / Dark ignore it; status bar per theme and light on the navy header; root view colour                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `navigation.test.tsx`         |    18 | Real `app/` tree: `/` → Credentials, four labelled tabs, tab switching, each stack in and back, deep link keeps the list, Android BackHandler steps, not-found and unknown ids                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `routes.test.tsx`             |    16 | Route table = files in `app/` (both ways), a Stack per tab, id encoding, every route renders at its path, `/` redirect                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `design-system.test.tsx`      |    54 | One primary per screen; brand header on the Credentials home only; screens on `bg`; active tab in `accent`; **wallet typography and layout on every route, onboarding step and the PIN screen** (only scale sizes, text-muted ≤ 14, headings 24 / 20 / 16, centred text only for hero headings, drawing labels and buttons; button labels 16 / 600; rows ≥ 56 pt; screen padding, section gap, 560 pt)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `components.test.tsx`         |    39 | Every component: the five Button kinds (token colours, radius-md, 44 pt), Badge status sets + neutral (radius-sm), roles / labels / states, hidden decorative icons, Header insets and tones, CredentialCard in brand with the badge in its own pill, OfflineNotice, Toast queue and timing, ConfirmDialog back/backdrop, AppText type scale and fonts                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `status.test.tsx`             |    26 | Backend → wallet mapping, unknown values → Not checked yet, **the status mapping table** (set, icon, English, Sinhala), distinct icon + word per state, **label parity with the issuer portal (en + si)**, type names                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `contrast.test.ts`            |   221 | WCAG maths incl. translucent compositing; no status colour on navy; text-subtle still lighter than text-muted; the before/after of the 27 Nov fixes; the one light-only pair; 105 pairs in light and 104 in dark (incl. the dimmed replaced card,. onboarding illustrations, progress dots, checkbox), each ≥ 4.5:1 (text) or 3:1 (borders, focus, icons)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `dark-mode.test.tsx`          |     3 | System dark mode: screens and components render with the dark values of the same token names                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `preferences.test.tsx`        |    16 | Language save/load, unknown value, storage failures, Language screen + toast, **simulated restart: first frame already in the saved language**; appearance and onboarding keys (defaults, malformed acknowledgement, reset keeps language and appearance, failures), `restoreAppState` never rejects; **storage rule: only the five listed keys, each only with its allowed values**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `pin-check.test.tsx`          |    16 | The shared PIN check flow: the full-screen "Checking your PIN…" with no keypad, text or Cancel; ≥ 400 ms; Back ignored while checking; correct → straight on (announced, no success screen); wrong → digits cleared, shake, "That PIN isn't right. Try again." above the keypad (announced); "2 / 1 attempts left before a short wait."; reduce motion: no shake; the limit → straight to the countdown; a lock from before, ending by itself; a throwing check counts as wrong; the lock screen, Test unlock and turning biometric unlock off use it; no other code verifies a PIN                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `status-colours.test.ts`      |    11 | Status colours only for status: every wallet file scanned (tokens, the status tables, `tone` values; comments ignored) against the allow-list (StatusBadge, Badge, StateIcon, AppText error, theme, contrast, Diagnostics, UI kit); the success state uses accent / brand-soft                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `toast.test.tsx`              |    13 | Swipe rule (35 %, flick ≥ 800 pt/s the same way); right / left past the threshold slide out and dismiss, a short drag springs back, a fast flick dismisses, the measured width; the timer pauses while the finger is down and resumes with the time left; each toast dismissed once (the next survives); close button, screen-reader "dismiss" action, auto-dismiss; reduce motion: no slide, no spring                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `ui-kit.test.tsx`             |    15 | Every kind / state / status / card, on-brand, inverse and text-on-brand buttons on navy, the swipe hint, OfflineNotice, disclosure panel tokens, Toast and ConfirmDialog triggers; **release build: no link, "not available", inline `__DEV__` gate**; sample data hidden in release                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `i18n.test.tsx`               |     7 | Language switch changes text and font; About (version, SDK, font licence); key parity, Sinhala script, placeholders; review marker; device language                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `i18n-rules.test.tsx`         |    44 | The literal-text lint rule (invalid / valid cases, the whole wallet clean), no empty values, plural pairs and `{ count }` usage, Sinhala plural categories and the PluralRules stand-in, dates in both languages + ISO fallback, live switch (header, tabs, card dates), persistence across a restart, first start from the phone language, spoken language, no backend message text, iOS permission texts per language, the pseudo-locale (not saved, dev only) (§34)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `theme.test.ts`               |     6 | Theme = the tokens (design names, light and dark), 4 pt spacing, radii, 44 pt, type scale and fonts per weight and script, tones and button colours, no hex colour in `src/` or `app/`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `build-info.test.tsx`         |    22 | Commit from git ("-dirty", "unknown"), only `extra.build` in the app config, system and environment, About, Copy build info (seven lines, nothing secret)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `app.test.tsx`                |    10 | Root layout waits for fonts and language, hides the splash, system-font fallback; only the five font weights imported; app config identifiers, permission texts, token colours, no secrets                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `diagnostics.test.tsx`        |     8 | Facts shown; crypto check pass/fail; health reachable/unreachable; missing URL disables the check; release build shows "not available"                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `crypto.test.ts`              |    11 | crypto-core check on the fixture; forged disclosure, wrong vct / claims, garbage fail; no private key in the fixture; Hermes polyfill and capability checks                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `keys.test.ts`                |    60 | P-256 generation, kid = thumbprint, sign / verify against Node crypto, `signJwt`, installation key once, secure-store options, item sizes, paged index, **damaged index** (unparseable, wrong count, missing first / last page, gap, duplicate, unreadable) never overwritten, **killed after every write** of create / delete / wipe leaves no orphan, failed writes, the key limit, randomness check, no private material anywhere, self-test                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `recovery.test.tsx`           |    38 | Reading: retry, probe, damaged vs unavailable; every security status; Recovery for each kind of damage (also by deep link, without onboarding), never a new PIN; Reset wallet deletes everything with the prefix and restarts onboarding; unavailable deletes nothing and afterwards starts locked; missing / existing / unreadable installationId; interrupted reset; the secure-store name rule                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `vault.test.ts`               |   105 | GCM vectors, format, wrong key, tampering, swapping, nonces, put / get / list / delete, locking, cache, key, index rebuild, unreadable records, atomic writes, **missing files and interrupted deletions, index version (rollback)**, status, start-up check, wipes, **no plaintext anywhere**, developer tools                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `credential-sections.test.ts` |    43 | `displayStatus()` for every case (cached valid but past its date, never checked, the instant of expiry), grouping, sorting (case, accents, Sinhala, ties), order in a section, totals, hosts, last-checked texts (en, si)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `claim-view.test.ts`          |    47 | `buildClaimView()` on real SD-JWTs: Employment and KYC sections, order, formatting, masking, unknown, nested and hostile content (no address is ever loaded), the label chain, built-in labels = the schemas' names, stored labels                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `credential-detail.test.tsx`  |    42 | Real `app/` tree: sections, a sentence per status, Check now, masking (again after leaving and after a lock), copy, photo, technical details, Remove, locked → nothing, only the id in the route, skeleton and errors, dark, large text, Sinhala                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `offline.test.tsx`            |    61 | `useConnectivity()`, NetInfo's requests off (with the real NetInfo), `isStale()` boundaries, banner, marker, detail texts, receiving blocked only without any connection, unlock / list / detail / photo offline, **the no-network audit**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `status-client.test.ts`       |    69 | The signed status answers (Decision 033): every check, chunks, nonce, clocks                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `status-sync.test.ts`         |    78 | `refreshStatuses()` (grouping, server time, final states, all or nothing, offline, lock), history and news in the vault, live channel (proofs by the right keys, backoff, every protocol error, close), endpoint rules, the sync                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `status-sync-ui.test.tsx`     |    23 | Real `app/` tree: every trigger, channel closed on lock / background / offline, toast, banner, no repeats, History                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `credential-list.test.tsx`    |    23 | Real `app/` tree: sections and their order, headers, card labels, replaced card, live expiry, empty state → Scan, pull-to-refresh, **only index summaries are read**, dark, large text, Sinhala and its review markers                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `vault-ui.test.tsx`           |    25 | Credentials list and detail, error card and Remove, lock and unlock, missing key → Recovery, Diagnostics card (hidden in production), Android backup plugin, Add mixed samples                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `parse-offer.test.ts`         |   108 | Classification, every valid and invalid offer, addresses (production and development), sizes, by-reference fetch (success, redirects, type, 16 KB, timeout while connecting or reading, abort), no code in results, nothing opens a scanned address                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `scan.test.tsx`               |    53 | Permission steps, camera only while focused / active / unlocked, one code then stop, haptics, torch, every problem, paste, **clipboard read only on Paste and cleared**, summary, pending offer cleared on lock / cancel / leaving, **the code never in logs, routes, storage, files or screens**, Sinhala review markers                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `keys-flow.test.tsx`          |    13 | Real `app/` tree: key after the PIN and before the biometric step, keys that turn up before the PIN is saved, failure + Try again, gate closed without it, "Finish setting up" needs the PIN, Reset onboarding deletes keys (and its failure), Diagnostics card                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `api-client.test.ts`          |     9 | URL from `EXPO_PUBLIC_API_BASE_URL` (empty, placeholder, invalid, loopback); `GET <base>/health`; degraded, network error, timeout, non-JSON                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |

Coverage (30 Nov 2026): 99.48 % statements, 97.56 % branches, 99.29 %
functions, 99.95 % lines; thresholds 99 / 96 / 99 / 99.

## 15. Onboarding and the gate

First start: six short screens, then security setup, then the wallet. Plain words, short
sentences (NFR-04), every string through `t()` in English and Sinhala (Sinhala needs
native-speaker review).

### 15.1 Flow

```mermaid
flowchart TD
  Start(["App start, deep link or typed URL"]) --> Restore["Root layout, splash screen up:<br/>restoreAppState() = language, appearance, setup state"]
  Restore --> Gate{"Gate<br/>src/onboarding/gate.ts"}
  Gate -- "onboarding not complete" --> L["1 Language<br/>/onboarding/language"]
  Gate -- "onboarded, no PIN verifier<br/>or no installation key" --> S["/setup/security<br/>create and confirm the PIN"]
  Gate -- "both complete" --> T["Tabs<br/>/credentials"]

  L -- Next --> W["2 Welcome"]
  W -- Next --> H["3 How it works"]
  H -- Next --> D["4 You choose what to share"]
  D -- Next --> P5["5 Your wallet is protected"]
  P5 -- Next --> PR["6 Your privacy"]
  W -. Skip .-> PR
  H -. Skip .-> PR
  D -. Skip .-> PR
  P5 -. Skip .-> PR
  PR -- "Privacy details" --> PD["/onboarding/privacy-details"]
  PD -- Back --> PR
  PR -- "I understand + Set up security:<br/>saves onboardingCompleted + privacyAcknowledgedAt" --> Gate
  S -- "PIN set → Continue:<br/>verifier and installation key in the secure store" --> Gate
  T -- "Diagnostics → Reset onboarding (dev only)" --> Gate
```

Back, Android's back button and a swipe right go to the previous step; a swipe left is Next. On
the first step Android's back button leaves the app.

### 15.2 The gate rule

`requiredArea(state)` in **`src/onboarding/gate.ts`** is the one rule; every layout that can be
opened applies it through `useGateRedirect(area)` and redirects with `<Redirect>`: `app/index.tsx`
(app start, `univault://`), `app/(tabs)/_layout.tsx`, `app/onboarding/_layout.tsx`,
`app/setup/_layout.tsx`. So a deep link or typed URL to any tab screen is redirected the same way
as the app start.

| Onboarding complete? | Security set up? | The holder sees                                               |
| -------------------- | ---------------- | ------------------------------------------------------------- |
| No                   | (any)            | `/onboarding/language` (also for `/setup/security` and tabs)  |
| Yes                  | No               | `/setup/security` (also for every tab URL and onboarding URL) |
| Yes                  | Yes              | The tabs (onboarding and setup URLs open `/credentials`)      |

- **Onboarding complete** = `onboardingCompleted` AND a privacy acknowledgement whose version is
  the current `PRIVACY_POLICY_VERSION` (`privacy-v3` since the status sync; `privacy-v4` since 6 Dec 2026: what the verification service records about a check). Changing the privacy text means bumping the
  version, which sends every holder through onboarding again.
- **Security set up** = `readSecurityStatus()` is `complete` (`src/onboarding/security-setup.ts`), the
  ONE function for it: a well-formed PIN verifier AND the installation key exist in the secure store
  (sections 16 and 20). `damaged` and `unavailable` never reach the gate: `StartupProblem` replaces the
  app (section 21). It is
  async; the root layout awaits it under the splash screen, so the tabs never flash first (tested
  with a held secure-store read).
- **No route skips security setup:** the tabs need both; `/setup/security` has no link into the
  tabs; Skip lands on Privacy, never past it; swipes never move forward from Privacy.
- State: `SetupProvider` (`src/onboarding/SetupProvider.tsx`) holds it, restored under the splash
  screen, and changes it only through `acknowledgePrivacy()`, `completeSecuritySetup()` (re-checks
  for the verifier after "PIN set") and `resetOnboarding()`. Each updates the state at once (the gate redirects
  straight away) and saves it; a failed save is reported in a toast and the holder continues for
  this session.

### 15.3 Screens

| Step | Route                              | Purpose                                                                                                                                                                                                                         |
| ---: | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
|    1 | `/onboarding/language`             | Choose English / සිංහල first: calm: h2 hero, the note in 14 muted, options at body size in 56 pt rows, applied at once and saved like Settings                                                                                   |
|    2 | `/onboarding/welcome`              | "UniVault keeps your digital identity on your phone." You decide what to share                                                                                                                                                  |
|    3 | `/onboarding/how-it-works`         | Issuer → holder → verifier: a building, a phone with a credential card and a person at a counter joined by accent arrows, with the role names under them; then three numbered rows (You receive it / You keep it / You show it) |
|    4 | `/onboarding/selective-disclosure` | You choose what to share, with the example "Prove you are over 18 without showing your birthday" in a card                                                                                                                      |
|    5 | `/onboarding/security`             | PIN or fingerprint before every share, encrypted on this phone, works without the internet                                                                                                                                      |
|    6 | `/onboarding/privacy`              | What stays on the phone, what is shared and only when you approve, nothing sent to UniVault when you share; "Privacy details" link; **"I understand" checkbox required** before "Set up security"                               |
|    – | `/onboarding/privacy-details`      | Static text (on the phone, sharing, what UniVault receives, removing the app) and the text version; shared header with Back                                                                                                     |
|    – | `/setup/security`                  | The PIN flow (section 16): intro, create, confirm, "PIN set"                                                                                                                                                                    |

### 15.4 Navigation, accessibility and design

- **Frame (one visual language, design-system.md "Onboarding visual pattern"):** `OnboardingStep`
  (`src/onboarding/OnboardingStep.tsx`): `bg` screen, Skip (text button, explanation steps 2–5
  only) at the top, ONE illustration in a `brand-soft` area (`radius-lg`, the same size on every
  step), the hero heading (`h2` 20, centred) and its short supporting text (`lead`, centred, at
  most 320 pt; 14 muted on the language step), then left-aligned rows: `OnboardingNumberedStep`
  (accent number circle, 16 / 600 title, 14 muted sentence; How it works) or `OnboardingPoint`
  (icon in a brand-soft circle, body sentence; security, privacy). The content fades in (220 ms)
  only with reduce motion off (the setting is cached, so a new step never starts a fade it should
  not). Footer: `BottomActions` with the progress dots, Next (**the one primary**; Privacy: "Set up
  security", disabled until "I understand" is ticked) and Back below it, full width. The content
  scrolls; no fixed heights around text.
- **Back:** Back, Android's back button (a `BackHandler` listener while the step is focused) and a
  swipe right `dismissTo` the previous step: pop to it, or replace the current screen with it after
  a Skip or a deep link, so Back always means "previous step". On step 1 Android's back button
  calls `BackHandler.exitApp()`. The native swipe-back gesture is off in the onboarding stack.
- **Swipe:** a horizontal move of at least 60 pt that is mostly sideways (touch start / end on the
  step; taps and vertical scrolling don't count). Left = Next (not on Privacy), right = Back.
- **Screen readers:** the progress is one `progressbar` element labelled "Step X of 6" (Sinhala:
  "පියවර 6 න් X වැන්න") with `accessibilityValue` and a polite live region; the same words are visible
  under the dots. The dots show progress by length and colour (the current dot is longer; done
  dots `accent`, the rest `border-strong`). Illustrations are decorative (hidden); the role names
  under the three-step drawing are text.
- **Reduce motion:** `useReduceMotion()` (`src/theme/reduce-motion.ts`, read at start and followed
  live); `useStackScreenOptions()` sets `animation: 'none'` for every stack (onboarding, setup,
  root and the tabs' stacks) and `ConfirmDialog` appears without fading.
- **Illustrations** (`src/onboarding/illustrations.tsx`): simple original flat drawings with
  `react-native-svg`, no text inside, no stock art, logos or gradients, token colours only on the
  `brand-soft` panel: `text` outlines, `surface` fills, small `brand` details with `on-brand`
  marks, `accent` arrows and ticks, `text-muted` details (navy alone is 1.08:1 on dark brand-soft,
  so every shape has an outline). Their pairs are in the contrast test (both themes). The setup
  intro reuses the security drawing on the same panel. The UI kit shows no illustrations.
- **Dark theme and large text:** tested per step (dark tokens on the screen, panel and button; no
  `numberOfLines` or `adjustsFontSizeToFit` on any text, wrapping footer); clipping at the largest
  OS font size is checked on the phone (evidence guide `s2-wallet-onboarding-guide.md`).

### 15.5 Reset onboarding (development builds only)

Diagnostics → Onboarding → "Reset onboarding" asks first (ConfirmDialog, destructive), then
`resetOnboarding()` removes `univault.onboardingCompleted` and `univault.privacyAcknowledgedAt`
and deletes the PIN verifier, the attempt record and every holder key from the secure store (language and appearance
stay), and the gate opens
`/onboarding/language`. Hidden in release builds (`onboardingResetEnabled()`, inside Diagnostics'
inline `__DEV__` gate; absent from the exported bundle).

## 16. PIN (security setup)

Details and the threat model: [docs/security/wallet-pin.md](../security/wallet-pin.md);
Decision 025.

### 16.1 Flow (`app/setup/security.tsx`)

```mermaid
flowchart TD
  I["Intro: Set up your PIN<br/>'Create a 6-digit PIN…'"] -- "Create PIN" --> C["Create your PIN<br/>(PinPad)"]
  C -- "weak (pin-rules)" --> C
  C -- "6 digits, OK" --> F["Confirm your PIN"]
  F -- "mismatch 1–2:<br/>'The PINs don't match…'" --> F
  F -- "3rd mismatch / Start again:<br/>'Let's start again'" --> C
  F -- "match" --> SV["full screen: keypad gone,<br/>'Securing your PIN…' (≥ 600 ms)"]
  SV -- "failed: 'Something went wrong.<br/>Please create your PIN again.'" --> C
  SV -- "PIN saved, installation key created" --> OK["PIN set (check mark, announced)"]
  SV -- "PIN saved, key failed" --> FN["Finish setting up:<br/>'Something went wrong…' Try again"]
  FN -- "Try again" --> SV
  OK -- "Continue: stepAfterPinCreated()" --> B{"strong biometrics?"}
  B -- "yes" --> BIO["/setup/biometrics<br/>Use fingerprint to unlock?"]
  BIO -- "Turn on: full-screen progress (OS prompt)<br/>→ 'Unlock with fingerprint is on' → Continue" --> G["Gate → tabs"]
  BIO -- "Not now" --> G
  B -- "no: one line on 'PIN set' says why" --> G
```

- The entry is in state until its 6th digit, then cleared at once; the first PIN waits in a ref
  until it is confirmed and hashed, then cleared (also after 3 mismatches, Start again, Android
  back or a failed save). Nothing goes into route params: the whole flow is one screen.
- **Biometric step:** `stepAfterPinCreated()` (`src/security/setup-flow.ts`, decided when the PIN
  is saved) returns the `/setup/biometrics` route for available-strong phones (that screen calls
  `completeSecuritySetup()` after Turn on or Not now); otherwise setup completes and "PIN set"
  shows why biometric unlock is not offered (section 18).
- **Processing state** (design-system.md): on a match the keypad goes at once and the screen
  becomes the full-screen `ProcessingState` "Securing your PIN…" (one busy progressbar, announced;
  no technical words); `yieldToUi()` lets it draw before scrypt starts and `withMinimumDuration()`
  keeps it up for at least 600 ms (`src/lib/timing.ts`). "PIN set" appears only after the save
  resolved, as the `SuccessState` (large check mark, "PIN set" announced, "You'll use this PIN to
  open UniVault and approve every share.", Continue). A failure goes back to Create PIN with
  "Something went wrong. Please create your PIN again." (no detail; nothing stored).
- **Fingerprint step** (`app/setup/biometrics.tsx`): Turn on → full-screen "Turning on unlock with
  fingerprint…" (at least 600 ms, the OS prompt on top) → `SuccessState` "Unlock with fingerprint
  is on" + Continue (completes setup); cancel or failure → back to the question with the message.
- **PIN check** (`src/security/PinCheck.tsx`, design-system.md "PIN checking pattern"): THE
  flow for verifying a PIN, used by `authenticate()`'s PIN prompt (section 18) and so by every
  PIN entry point: title, reason and keypad; the 6th digit → full-screen "Checking your PIN…"
  (`ProcessingState fullScreen`, ≥ 400 ms, no Cancel, Back ignored); correct → `onSuccess()` at
  once; wrong → keypad again with the digits cleared, a shake and "That PIN isn't right. Try
  again." (+ "2 attempts left before a short wait." / "1 attempt left…"); the limit → the lockout
  countdown.
- Android back: confirm → create → intro → (unhandled) the app goes to the background; it is
  ignored while saving.
- **Screen capture** is blocked on this screen in release builds only (`useBlockScreenCapture`).
- Hero heading `h2` centred (also "PIN set"); the sentence under it left-aligned; full-width
  buttons in `BottomActions` on the intro, confirm (Start again, secondary) and success steps; the pad steps have no primary. The intro drawing sits on a
  `brand-soft` panel like onboarding.

### 16.2 Rules, verifier, gate

- **Rules** (`src/security/pin-rules.ts`): 6 digits; refused: all the same, consecutive (up,
  down, wrapping), repeated blocks, counting pairs, mirrored, a short common-PIN list (2,053 of
  1,000,000). One message: "This PIN is too easy to guess. Avoid repeated or consecutive numbers."
- **Verifier** (`src/security/pin.ts`): `{ v: 1, alg: "scrypt", params: { N: 4096, r: 8, p: 1,
dkLen: 32 }, salt, hash }` (hex) in the secure store under `univault.pinVerifier`;
  `verifyPin()` re-derives with the stored parameters and compares in constant time.
- **Gate:** no well-formed verifier or no installation key → `/setup/security`; both → the tabs.
- **Diagnostics → PIN hashing time** measures the real time on the phone (section 11).

## 17. Wallet typography and layout

The rules are in [design-system.md](../design/design-system.md), "Wallet typography and layout",
and are tested on every route (`test/design-system.test.tsx`). Applied on 28 Nov 2026:

| Where                                      | Change                                                                                                                                                                                                                                                   |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AppText`                                  | `tone="muted"` without a variant is `bodySm` 14: every hint, notice and description below became 14 in text-muted                                                                                                                                        |
| `Button`                                   | Label 16 / 600 (was `label` 14 / 500)                                                                                                                                                                                                                    |
| `Screen`                                   | Sides and top space-4, space-6 between sections (was 16) and at the bottom, content ≤ 560 pt and centred                                                                                                                                                 |
| `Card`, `Section`, `SectionHeader`         | Card gap space-2; new `Section` keeps a heading with its content (space-2); section headings `h3` 16 / 600 in text (were `label` 14 muted)                                                                                                               |
| `ListItem`                                 | Min 56 pt (was 44); title 16 (was 14 / 500); subtitle and trailing value 14 muted (were 12 / 16) and left-aligned (value was right-aligned); new `label` for field names; no double side padding inside cards                                            |
| `EmptyState`, `ErrorState`, `LoadingState` | Left-aligned (were centred); messages 14 muted                                                                                                                                                                                                           |
| `ChoiceList`, `Checkbox`                   | Option and box labels 16 (were 14 / 500); options ≥ 56 pt                                                                                                                                                                                                |
| `CredentialCard`                           | Issuer name 14 (was the 12 caption; the expiry stays a caption: metadata)                                                                                                                                                                                |
| Credentials list, History list             | Sample-data notice 14 muted                                                                                                                                                                                                                              |
| Credential detail, History detail          | Field name small above its value ("Issuer" / issuer name) instead of the value in 12 under a 14 title; placeholder sentence 14 muted                                                                                                                     |
| Scan, not-found, unknown ids               | Empty state left-aligned                                                                                                                                                                                                                                 |
| Settings                                   | Preferences / App / Developer as `Section`s (h3 headings, space-6 apart); 56 pt rows                                                                                                                                                                     |
| Language, Appearance                       | Hint 14 muted; options 16 and 56 pt                                                                                                                                                                                                                      |
| About                                      | Licences as a `Section`                                                                                                                                                                                                                                  |
| Diagnostics                                | Row names 14 muted with the value in text (were 14 / 500 name, muted 16 value); descriptions 14 muted; new PIN hashing card                                                                                                                              |
| UI kit                                     | Every group a `Section`; on-navy sample label 14 (was a caption); disclosure-panel body 14                                                                                                                                                               |
| Onboarding steps                           | Hero heading centred; second welcome sentence and the over-18 example in body text (were muted); language note 14 muted; drawing labels 14 (were 12); Back and Next full width and stacked in `BottomActions` (were side by side) with the primary first |
| Setup (PIN)                                | New screen built to the rules (hero centred, pad centred, buttons full width)                                                                                                                                                                            |

**Headings and header, final sizes (28 Nov 2026, after the UI refinements):** every heading one
step below the first pass, body text unchanged: header titles h2 20 on tab roots (were h1 24 for a
moment, h2 before) and h3 16 on detail screens; `Screen` titles h2 (were h1); onboarding and setup
hero headings h2 (were h1; the language step was already h2); empty / error state and dialog
titles h3 (were h2); section and card headings stay h3. The header bar is taller: space-4 above
and space-3 below the title on roots, space-2 / space-2 on detail screens (were space-1).

## 18. Biometric unlock and Settings → Security

Design, threat reasoning and platform table: [wallet-authentication.md](../security/wallet-authentication.md)
(Decision 026).

- **`authenticate({ reason, pinOnly? })`** (`src/security/authenticate.tsx`, `AuthenticationProvider`
  in the root layout, `useAuthenticate()`): the one way to confirm the holder. One OS prompt that
  must RELEASE the unlock secret (never a boolean), then the PIN prompt: a full-screen modal
  around the shared `PinCheck` flow (the reason, the keypad, the full-screen "Checking your PIN…",
  the wrong-PIN message with the attempts left, the lockout countdown), "Use fingerprint" once,
  Cancel (not while checking). Results: `{ ok, method }` or `{ ok: false, reason }`.
- **Capability** (`src/security/biometrics.ts`, expo-local-authentication 58.0.3): available-strong
  | available-weak-only | not-enrolled | no-hardware | unsupported-in-expo-go, named for the UI as
  "fingerprint", "face recognition" or "fingerprint or face".
- **Secure store** (Decision 023): `univault.biometricUnlockSecret` (32 random bytes, hex;
  `requireAuthentication: true`, this device only) and `univault.biometricEnabled` (`true` /
  `false`, not authenticated); the attempt record `univault.pinAttempts` now drives the limits
  (4 free, then 30 s, 1 min, 5 min, 15 min, 1 h).
- **Setup step** `/setup/biometrics`: "Use fingerprint to unlock?" / "Your fingerprint stays on
  this phone. UniVault never sees it." / Turn on (primary) / Not now (secondary).
- **Settings → Security**: Unlock section (the `Toggle` "Unlock with fingerprint": ON = PIN, then the OS
  prompt stores the secret, OFF = PIN, then the secret is deleted; disabled with a hint when the
  phone is not available-strong; the status line under it); Test section (**Test unlock**, a
  secondary button: the method used or why not; in every build, changes nothing); PIN section
  (**Change PIN**: shown, "Coming soon").
- **Shared-biometrics notice** (`SharedBiometricNotice`): on the setup step above the buttons and
  in Settings under the switch (with "You can always use your PIN only."): anyone whose
  fingerprint / face is saved on the phone could unlock (wallet-authentication.md §8).
- **Onboarding privacy** gained the icon row "Your fingerprint or face data never leaves your
  phone."

## 19. App lock

Rules and the state diagram: [wallet-authentication.md](../security/wallet-authentication.md) §9
(Decision 026 consequences).

- **`LockProvider`** (`src/security/app-lock.tsx`) in the root layout, inside
  `AuthenticationProvider`, around the navigator: `locked` (memory only), `lock(reason)`,
  `unlock()` (= `authenticate()`; unlocks only on ok), `onLock(listener)`, `lastLockReason`,
  `delay` / `setDelay`. Starts locked when the gate's area is the tabs.
- **Lock screen** (above the navigator; design-system.md "Lock screen pattern"): ONE `brand`
  surface like the privacy cover, the mark (`shield-checkmark` + "UniVault"), "UniVault is
  locked" (`on-brand`), "Unlock to continue" (`on-brand-muted`) and the PIN lockout countdown
  (`on-brand`) centred as one group; at the bottom (`BottomActions tone="brand"`, bottom inset)
  Unlock (`inverse`: on-brand fill, brand label) and Use PIN (`textOnBrand`, only with biometric
  unlock on); focus ring `focus-ring-on-brand`. Light status-bar content in both themes.
- **Privacy cover**: navy + mark whenever the app is not active (not during our own prompts).
- **Long absence during a prompt** (follow-up): our prompts are exempt for min(delay, 30 s) only;
  after that the app locks and the prompt is dismissed (`useAuthControl().dismissPrompts()`,
  resolved as cancelled, no attempt counted); every prompt that resolves re-checks
  (`onAuthActivityEnd`). The lock screen's own prompt is untouched.
- **Screen capture**: release builds block it for the whole wallet (`useAppScreenCaptureBlock()`
  in the `LockProvider`, key `univault-app`; the Android recents card is blank); development
  builds only with Diagnostics → "Block screenshots and recents preview" (memory only, off by
  default).
- **Settings → Security**: a Lock section with "Lock after leaving the app" (the current value as
  trailing text; `/settings/lock-delay` choice screen) and **Lock now** (secondary).
- **Preference** `univault.lockDelay` = `immediately` | `30s` | `1m` | `5m` (Decision 023 table,
  section 9).
- **Diagnostics** (dev): "Last lock reason" (App start / Left the app / Lock now / Not locked yet)
  and the "Screen capture" card with the switch.
- **Tests:** `test/setup.ts` turns the start-up lock off (`lockOnAppStart`) for the other test
  files; `test/app-lock.test.tsx` turns it on.

## 20. Holder keys

Details, storage and limits: [holder-keys.md](../security/holder-keys.md); Decision 027.

- **`src/security/keys.ts`** is the only module that touches private keys: `createKey(purpose)` →
  `{ kid }`, `listKeys()`, `getPublicJwk(kid)`, `getInstallationKey()`, `sign(kid, bytes)`,
  `signJwt(kid, header, payload)`, `deleteKey(kid)`, `deleteAllKeys()`, `inspectKeys()` (start-up check). Nothing returns a private key.
- **Reused from crypto-core:** `computeEcJwkThumbprint`, `bytesToBase64Url`, `base64UrlToBytes`.
- **Installation key:** identifies the wallet installation only; created in setup (section 16).
  **Each received credential gets its own key**, so verifiers cannot link credentials by `cnf.jwk`.
- **Setup phase `finish`** (`/setup/security`): the key could not be created (Try again, no second
  PIN entry), or a PIN is stored without a key (`SetupState.security === 'key-missing'`): "Finish setting up", Continue
  → PIN prompt (`authenticate`, `pinOnly`) → key → the wallet. The PIN is never created again.
- **Randomness:** `secureRandomBytes()` in `src/lib/crypto-setup.ts`.

## 21. Security data, Recovery and fresh installs

Rules, states and detection: [wallet-authentication.md](../security/wallet-authentication.md) §10.

- **Start-up** (`restoreAppState` → `restoreSetupState`): `ensureInstallation()` (wipe a new
  installation) → onboarding flags → `readSecurityStatus()` (also removes pending keys).
- **`StartupProblem`** (`src/onboarding/StartupProblem.tsx`) replaces the app in the root layout:
  `recovery-screen` (h2, the text, one destructive "Reset wallet" + ConfirmDialog) or
  `unavailable-screen` ("Unlock your phone and try again.", Try again).
- **`useSetup().reload()`** reads everything again and mounts the app anew (a new `key`), so the lock
  starts from the saved state. Used when setup or the lock screen finds the security data changed.
- **`createFirstPin()`** is the only PIN save of setup; it writes only when the status is `fresh`.
- **New Sinhala strings** (`startup.*`) are marked for native-speaker review in `si.ts`.

## 22. Credential vault

Format, threat model and limits: [credential-vault.md](../security/credential-vault.md); Decision 028.

- **`src/vault/vault.ts`**: `put(record, status?)` → id, `get(id)`, `list()`, `delete(id)`, `wipe()`,
  `inspectVault()`. Credential data goes through it only; `cipher.ts` (AES-256-GCM, `expo-crypto`),
  `files.ts` (the only user of `expo-file-system`), `record.ts` (payloads and parsers).
- **`VaultLockBridge`** (in the `LockProvider`) opens and closes it; **`use-vault.ts`** gives screens the
  list or a record while unlocked and focused, and drops it on every lock.
- **Screens:** Credentials tab (cards, empty state, `UnreadableCredentialCard`), credential detail.
  A missing file is an error card too ("This credential is missing from this phone"); only its Remove
  deletes the entry and the holder key. A rolled-back index → `reload('damaged')` → Recovery.
  The list and `displayStatus()`: section 25.
- **Diagnostics → Vault** (development builds): count, add a sample, add mixed samples, self-test, raw file,
  corrupt one.
- **Android backups:** `plugins/with-no-android-backup.js` (development and release builds, not Expo Go).
- New Sinhala strings are marked for native-speaker review in `si.ts`.

## 23. QR scanner and credential offers

Rules and limits: [offer-scanning.md](../security/offer-scanning.md).

### 23.1 Permission

| Permission                  | Shown                                                      | Button                        |
| --------------------------- | ---------------------------------------------------------- | ----------------------------- |
| Not read yet                | Loading                                                    | –                             |
| Never asked                 | Why the camera is needed ("Nothing is recorded or saved.") | Continue → the system prompt  |
| Refused, may be asked again | The same, "To scan a code, allow the camera."              | Try again → the system prompt |
| Refused for good            | The same, in the phone's settings                          | Open settings                 |
| Allowed                     | Scanner                                                    | Torch                         |

`permissionStep()` (`src/offers/camera-permission.ts`); read again whenever the tab becomes usable. "Paste
offer link" is on every one of these screens.

### 23.2 Scanner

The `CameraView` is mounted only while the tab is focused, the app active, the wallet unlocked and no code
read (`Viewfinder.tsx`). First code → haptic, stop, **classify** (`classifyScannedCode()`, §23.3) and route (`use-offer-reader.ts`): an offer opens the
summary, a verification request the request screen, anything else its message and **Scan again**. The camera stays off until **Scan again** or the holder comes back to the tab (the reader
is reset when the scanner loses focus and re-armed when it is shown again): never two flows from one code. The paste screen has a **Paste** button, the only thing
that reads the clipboard; a valid pasted link is removed from it (toast). Leaving or locking drops a running parse or fetch.

| Scanned or pasted                                                                   | Result                                                                     |
| ----------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Credential offer, valid                                                             | Summary                                                                    |
| Credential offer with `tx_code`                                                     | "This offer needs a one-time code, which UniVault doesn't support yet."    |
| Only another grant (`authorization_code`)                                           | "This organisation uses a sign-in method UniVault doesn't support yet."    |
| Incomplete, damaged or twice-defined                                                | "This credential offer is incomplete or damaged. …"                        |
| Address not secure                                                                  | "This offer's address is not secure, …"                                    |
| Over 4 KB (or a fetched offer over 16 KB)                                           | "This code contains too much data …"                                       |
| `credential_offer_uri` not loaded                                                   | "The offer could not be loaded. …"                                         |
| Verification request, `openid4vp://` with a supported `client_id` and `request_uri` | Verification request screen (section 30)                                   |
| Verification request by value                                                       | "UniVault can't check who sent this request, so it won't use it. …"        |
| Another client identifier prefix                                                    | "This organisation identifies itself in a way UniVault doesn't support. …" |
| Another scheme (`openid://`, `haip://` …) or `request_uri_method` other than GET    | "This request isn't supported by UniVault, …"                              |
| Verification request incomplete, or its address not secure                          | Its own message                                                            |
| Anything else                                                                       | "This isn't a UniVault code. …" (never opened, never shown)                |

### 23.3 The classifier (`src/scan/classify.ts`)

**One pure function for everything the camera or the Paste screen delivers:** `classifyScannedCode(text, { allowPrivateHttp, platformOrigin })` →
`{ kind: "credential_offer", offer | offerUri }` | `{ kind: "verification_request", clientId, requestUri }` | `{ kind: "invalid", reason }`. **No network call:** an offer by value is
checked completely, an offer by reference only by its address (it is fetched after routing, by `parseOffer()`), a request only by its link (fetched by the request screen). The reader
(`use-offer-reader.ts`) is its only caller for scanning; `parseOffer()` and `parseRequestLink()` use it too (the latter is an adapter for the request flow's callers and tests). The offer
rules were moved here unchanged from `parse-offer.ts` (2 Dec 2026).

| Reason                           | When                                                                                                         | Screen ("This code can't be used" +)                                                                                     |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| `too_large`                      | Over 4096 characters or UTF-8 bytes (read unread)                                                            | "This code contains too much data."                                                                                      |
| `not_univault_code`              | Web links, text, Wi-Fi, `javascript:`, other apps' schemes, `univault://`                                    | "This isn't a UniVault code. … UniVault never opens links from QR codes."                                                |
| `duplicate_parameter`            | A parameter twice (e.g. two `client_id`)                                                                     | "This code is damaged: a part of it appears twice. …"                                                                    |
| `offer_malformed`                | Offer incomplete or damaged (neither or both of `credential_offer` / `credential_offer_uri`, bad JSON …)     | "This credential offer is incomplete or damaged. …"                                                                      |
| `offer_insecure_issuer`          | Issuer or offer address not https (http only to the private network in development)                          | "This offer's address is not secure, …"                                                                                  |
| `offer_unsupported_grant`        | Only another grant (`authorization_code`)                                                                    | "This organisation uses a sign-in method UniVault doesn't support yet."                                                  |
| `offer_unsupported_tx_code`      | The offer needs a `tx_code`                                                                                  | "This offer needs a one-time code, …"                                                                                    |
| `request_scheme_unsupported`     | `openid://`, `openid-vc://`, `haip://`, `haip-vp://`, `eudi-openid4vp://`, `mdoc-openid4vp://`               | "This request isn't supported by UniVault, … Nothing was shared."                                                        |
| `request_malformed`              | No query, a broken pair, no or empty or huge `client_id`, no `request_uri`, `request_uri` no address         | "This request is incomplete or damaged. …"                                                                               |
| `request_by_value_unsupported`   | `request`, or `dcql_query` / `response_type` without `request_uri`                                           | "UniVault can't check who sent this request, …"                                                                          |
| `request_client_unsupported`     | A `client_id` without `verifier_attestation:`                                                                | "This organisation identifies itself in a way UniVault doesn't support. …"                                               |
| `request_uri_insecure`           | `request_uri` over http to anything but the wallet's own platform (the origin of `EXPO_PUBLIC_API_BASE_URL`) | "This request's address is not secure, …"                                                                                |
| `request_uri_method_unsupported` | `request_uri_method` other than absent or `get` (POST with a `wallet_nonce` is not supported)                | "This request isn't supported by UniVault, … Nothing was shared."                                                        |
| `wallet_not_configured`          | A well-formed request, but the wallet has no `EXPO_PUBLIC_API_BASE_URL` (nothing can be checked)             | The request screen's "UniVault can't check this request" (Details: `wallet-api-base-url`), as before (Sprint 3, Issue 4) |

An offer by reference that cannot be loaded after routing: "The offer could not be loaded. …" (`offer_fetch_failed`, not a classifier reason).

- **A new code replaces an open flow:** a read offer clears a pending verification request, a read request clears a pending offer (`use-offer-reader.ts`): only the newest code is ever acted on,
  and nothing of the older one stays in memory.
- **Changed on 2 Dec 2026** (the classifier):
  - Plain links now say "This isn't a UniVault code" (before: "This is not a credential offer").
  - `request_uri_method=post` is refused (before: ignored and fetched with GET).
  - An http `request_uri` must be the wallet's own platform (before: any private-network address in development; the request screen refused other origins only later).
  - The other OpenID4VP schemes have their own message.
- Sinhala strings for review (marked in `si.ts`): `scan.problem.not-univault` (changed), `scan.problem.duplicate`, `scan.problem.request-not-supported` (new).
- Evidence: [s3-qr-scanner-guide.md](../dev-log/evidence/s3-qr-scanner-guide.md); synthetic codes to refuse: `node scripts/evidence/s3-qr-samples.mjs` (written to the git-ignored `scripts/evidence/out/`).

### 23.4 Summary

"Offered by" + the host (h2, host and port), the full address, the types (Employment, KYC by name, others as
they are), "Only accept credentials from organisations you trust.", **Continue** and Cancel. Continue takes
the pending offer and starts the receive flow (section 24). Without a pending offer (deep link, after a lock, after leaving) it says "No offer to show".

## 24. Receiving a credential

`app/(tabs)/scan/receive.tsx` shows the state of `src/offers/receive-flow.ts` (a store in memory; never the route).
Backend side: [openid4vci-api.md](../api/openid4vci-api.md).

```mermaid
sequenceDiagram
    actor H as Holder
    participant W as Wallet
    participant B as Issuer (backend)
    H->>W: Continue (offer summary)
    W->>B: GET openid-credential-issuer, oauth-authorization-server metadata
    W-->>H: Review: organisation, host, type, claim names
    H->>W: Accept
    W->>H: authenticate() (biometrics or PIN)
    W->>B: GET jwt-vc-issuer, key set
    W->>W: createKey('credential')
    W->>B: POST token (code, DPoP proof of the new key)
    B-->>W: use_dpop_nonce, DPoP-Nonce
    W->>B: POST token (code, new DPoP proof with the nonce)
    B-->>W: access token (token_type DPoP)
    W->>B: POST nonce
    B-->>W: c_nonce, DPoP-Nonce
    W->>W: key proof (ES256), signed by the same key
    W->>B: POST credential (DPoP access token, DPoP proof with ath, key proof)
    B-->>W: SD-JWT
    W->>W: verify everything, only then vault.put()
    W-->>H: Credential added
```

| Step           | Screen                                                                                                                                                                                                                                          |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Loading        | "Getting the details from the organisation…"                                                                                                                                                                                                    |
| Review         | Organisation (its metadata name, else the host) and the host, the type, "This credential will contain:" with the claim names in the wallet's language (no values), "You choose which of these to share …", the trust note. **Accept** / Decline |
| Authentication | `authenticate({ reason: "Accept credential" })`; cancelled → back to the review                                                                                                                                                                 |
| Adding         | "Adding your credential…" (`ProcessingState`, at least 600 ms). Back, the back gesture and Android back are off; another tab is fine, it goes on                                                                                                |
| Added          | `SuccessState` (accent), "Credential added", what is always visible, then the values in the portal's groups, each with "You choose what to share". **View credential** / Done                                                                   |
| Problem        | Plain words, below                                                                                                                                                                                                                              |

Leaving the screen (Decline, Back, another tab) ends the flow, except while adding. A lock ends it at every step.

| Problem       | When                                                                                     | Try again                                           |
| ------------- | ---------------------------------------------------------------------------------------- | --------------------------------------------------- |
| `used`        | `invalid_grant`: the code is expired, used, cancelled                                    | No: a new QR code                                   |
| `network`     | Metadata or keys not reachable; token request without an answer, 429 or 5xx              | Yes: metadata again, or from the key and token step |
| `lost`        | Connection lost after the code was used (a lost credential answer: after one repetition) | No: the organisation may need to issue it again     |
| `failed`      | The issuer refused (a refused proof or nonce: once more with a fresh nonce, first)       | No: check the phone's clock, then a new QR code     |
| `unverified`  | Any check of the received credential failed                                              | No                                                  |
| `not-saved`   | Verified, but the vault could not store it                                               | No: issue again                                     |
| `unsupported` | The metadata does not match the offer, or needs something the wallet does not support    | No                                                  |
| `interrupted` | Locked while adding                                                                      | No: a new QR code                                   |

- **One key** signs the DPoP proofs (RFC 9449, `src/offers/dpop.ts`) and the key proof, and is the one in the credential (Decision
  031). `use_dpop_nonce` is repeated once per request with the server's nonce and a new proof; it does not use up the code or
  the `c_nonce`. A token that is not of type `DPoP` is discarded; an issuer whose metadata does not offer DPoP with ES256 is
  `unsupported` before the code is used. Proofs, nonces and the token are in memory for one attempt.
- **A lost credential response is repeated once** (Decision 032): after one second, with a fresh `c_nonce`, fresh proofs, the same
  token and key, unless the token has expired. The issuer then delivers the same credential again; the copy that arrives is verified
  and stored like any other. An answer that is not JSON (a proxy's error page) counts as lost. Counted apart from a refused nonce or
  proof. A lock ends the wait at once. If the repetition fails too, the attempt ends as `lost`: the token and key are not kept.
- **The new key is deleted on every failure**; it stays only with a stored credential.
- **Point of no return:** once the vault has written the file, the credential is stored with its key, even if the lock
  comes in that instant (then no "nothing was saved" message is shown).
- **A retry after a token request without an answer** can find the code used: it then says `used`.
- **Stopping the app while adding** (killed by the system) leaves an unused key, which is harmless, and possibly a
  credential that the issuer has signed and nobody has. Keys are never deleted automatically (Decision 028).
- **One credential per offer**, of a type the wallet knows; every endpoint on the issuer's own origin; a nonce
  endpoint and anonymous token access are required. Stricter than the specification; other issuers may need more.
- Values and options are shown with the issuer portal's words (`src/credentials/claims.ts`; a test compares them).

**Tests:** `receive-flow.test.ts` (protocol, every problem, lock at every step, secrets), `receive.test.tsx` (screens),
and `backend/test/wallet-receive.test.ts`: the same wallet code against the **real backend** over HTTP.

## 25. Credential list

The Credentials tab (30 Nov 2026), `app/(tabs)/credentials/index.tsx`. Built **only from `vault.list()`'s index
summaries**: no credential is decrypted for it (a test counts the decryptions). The index summary therefore holds the
issuer's identifier and `receivedAt` too (credential-vault.md §3).

### 25.1 Rules (`buildCredentialSections(summaries, now)`, `src/credentials/sections.ts`, pure)

- **Needs attention first:** unreadable and missing entries, with their cards and Remove. They are not in the totals
  (an unreadable one's organisation may be unknown).
- **One section per issuer identifier**, not per name: two organisations with the same name, or on the same server,
  stay apart. The heading shows the name in the newest credential and the web address's host.
- **Sections:** by name in the UI language's alphabet (case and accents ignored), then host, then identifier.
- **In a section:** valid, not checked, expired, revoked, replaced; then the newest `receivedAt` first.
- **Summary line:** "3 credentials from 2 organisations" (readable ones); hidden when there are none.

### 25.2 Status shown (`displayStatus(summary, now)`, `src/credentials/status.ts`, pure)

The cached status and the phone's clock; the first row that matches. It works **offline**.

| Cached status                    | Date (`now >= expiresAt` = past) | Shown           |
| -------------------------------- | -------------------------------- | --------------- |
| `revoked` + reason `device_lost` | any                              | Deactivated     |
| `revoked`                        | any                              | Revoked         |
| `superseded`                     | any                              | Replaced        |
| any other                        | past                             | Expired         |
| never checked                    | not past                         | Not checked yet |
| `expired`                        | not past                         | Expired         |
| `valid`                          | not past                         | Valid           |

- **Deactivated** (13 Dec 2026, Decision 087): a revoked credential whose holder key the issuer deactivated in a recovery case (the
  phone was reported lost). Only the live channel says so, to this wallet (its subscription proof shows it holds the key): the
  status cache keeps `reason: 'device_lost'`. Revoked colours, its own icon (`phone-portrait`) and word; the detail says
  "Deactivated — this device was reported lost. The organisation can issue it again to your new device. Verifiers will reject this
  copy." (EN + SI, SI marked for native-speaker review). Not in `USABLE_STATUSES`: never offered for sharing.
- The expiry instant is inclusive, like the backend's `effectiveStatus()`.
- **Never checked and past its date is Expired:** the date is signed, so no check is needed.
- **Cached `expired` stays Expired** although the phone's date is earlier: a clock that is behind must not turn the
  issuer's answer into Valid.
- **Limit:** the phone's clock can be set back, so a cached `valid` can look valid for longer. This is only what the
  holder sees; the verifier (Sprint 3) must check the date itself.
- **Last check** (`lastCheckedText()`): just now, minutes, hours, days; the date from 30 days on and for a time in the
  future; nothing if never checked. Translated strings, not `Intl.RelativeTimeFormat` (not certain to exist on Hermes).
- `useNow()` reads the clock on focus, when the app comes back, and every minute while the screen is shown, so a card
  becomes Expired on screen. The detail screen uses the same rule.

### 25.3 Screen

- `SectionList` with the Screen layout; headings scroll with the list (large text would cover the screen otherwise).
- **Card label:** type, organisation, holder, status, ("Replaced by a newer version",) expiry, last check. "Expired on"
  also on a revoked or replaced card whose date has passed.
- **Replaced** cards are dimmed with tokens, not opacity, so their contrast is checked (section 7).
- **Empty wallet:** drawing, "Your wallet is empty", "Scan a QR code" → Scan tab.
- **Pull to refresh:** `refreshStatuses()` (section 28), then the vault is read again. The list also follows every status
  change by itself (`onVaultChange()`), and shows the banner of section 28.4.
- **Diagnostics → Vault → Add mixed samples** (development builds only; not in the release bundle): an employer and a
  bank, every state and one unreadable credential, synthetic.

Evidence guide: [s2-wallet-list-guide.md](../dev-log/evidence/s2-wallet-list-guide.md).

## 26. Credential detail

`app/(tabs)/credentials/[id].tsx` (30 Nov 2026). `vault.get(id)` → `decodeSdJwt()` (decoding only: the signature was
verified before saving) → `buildClaimView(decoded, labels, locale, now)` (`src/credentials/claim-view.ts`, pure).

### 26.1 Sections

| Section                       | Content                                                                                                                                            |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Header card                   | Type, organisation, web address, StatusBadge                                                                                                       |
| Status                        | One sentence per state (`displayStatus()`, section 25.2), "Last checked …", **Check now** (`refreshStatuses([id])`, section 28; off while offline) |
| Always shown to verifiers     | Issuer, type, issued on, expires on (expired on), credential ID, and **every other visible claim** (KYC: verification date)                        |
| You choose what to share      | Every disclosure, in the portal's groups; unknown claims and the photo in "Other details"                                                          |
| Technical details (collapsed) | Format, vct, algorithm, issuer key, wallet key, issuer identifier, received on, schema version, status address                                     |
| Remove credential             | Destructive, with a confirmation and `authenticate()`: record and holder key (`vault.remove()`), back to the list, toast                           |

- **From the signed credential, not from the vault's summary:** the second and third section are what a verifier can get.
  Nothing visible is left out: what is neither in "Always shown" nor a disclosure is in the technical details, except
  the holder key itself (`cnf`; its ID is there) and the digests.
- **Remove authenticates** (`useRemoveCredential()`, also for the error cards in the list): dialog → closed → `authenticate()`
  ("Remove credential") → `vault.remove()`. Cancelled, a wrong PIN, or a lock meanwhile: nothing is deleted.
- **Remove:** for an expired, revoked or replaced credential the dialog does not say that the organisation still considers
  it valid.

### 26.2 Labels (`src/credentials/claim-labels.ts`)

The first that exists: the issuer's name in this language (stored with the credential, credential-vault.md §3) → the
wallet's built-in name in this language (copied from the schemas' `x-univault.display`; a test compares) → the issuer's
name in the other language → the readable claim name ("employee_id" → "Employee id"). Credentials received before
30 Nov 2026 have no stored names.

### 26.3 Formatting

| Value              | Shown                                                                                                          |
| ------------------ | -------------------------------------------------------------------------------------------------------------- |
| Date, instant      | "12 Oct 2027", Asia/Colombo                                                                                    |
| true / false       | Yes / No; `age_over_18` with "Calculated by the issuer"                                                        |
| Fixed option       | The portal's word ("Permanent")                                                                                |
| Address            | One line each: line 1, line 2, city, district, postal code, country                                            |
| Other object, list | Indented lines "Name: value", at most six levels                                                               |
| ID number          | Hidden except the last four (section 26.4)                                                                     |
| Photo              | 96 pt thumbnail, full size on tap. **Only a JPEG or PNG data URI**: anything else is never loaded (no request) |
| Empty              | –                                                                                                              |
| Text               | Without invisible or reordering characters; cut after 500 characters                                           |

### 26.4 Masking and dropping

- NIC, passport and driving licence numbers (by claim name, also inside another claim) show six dots and the last four
  characters: the length is not shown, and a number of four or fewer is hidden completely. Screen readers say "hidden".
  Show / Hide per number; no authentication (the wallet is unlocked).
- **Hidden again by construction:** Show is state of the row, and the whole content is unmounted on every lock and when
  the screen is left (tab, back). The decrypted record is then dropped from the screen **and from the vault's cache**
  (`vault.forget(id)`); coming back decrypts again. What is still being decoded then is not shown.
- Locked: not even the skeleton. The photo is an overlay in the screen, not a Modal.
- The route holds the vault id only. Nothing is logged; a decoder's message is never shown (it could quote the credential).
- **Copy:** the credential ID only (`copyText()`; the clipboard is never read here). No text is selectable.

Evidence guide: [s2-wallet-detail-guide.md](../dev-log/evidence/s2-wallet-detail-guide.md).

## 27. Offline use (NFR-03)

Unlocking, the list, the detail and the photo need no network. Receiving a credential does, and (later) sharing. Online, the open wallet
also asks the issuers for statuses by itself (section 28); nothing waits for that, and offline nothing is asked.

### 27.1 Connectivity (`src/lib/connectivity.ts`, `@react-native-community/netinfo` 12.0.1, in Expo Go)

`useConnectivity()` → `online` | `offline` | `unknown`. It changes texts and switches off what cannot work; nothing that
works offline is ever blocked. `unknown` counts as online.

| Phone says                                       | Result    |
| ------------------------------------------------ | --------- |
| Not connected                                    | `offline` |
| Connected, Android: the system finds no internet | `offline` |
| Connected                                        | `online`  |
| Nothing yet                                      | `unknown` |

- **NetInfo must make no requests.** By default it asks `https://clients3.google.com/generate_204` every minute (every 5 s
  after a failure) on iPhones, which do not say themselves whether there is internet. It is switched off
  (`reachabilityShouldRun: () => false`) before the first subscription. Switched off, NetInfo reports
  `isInternetReachable: false` there **although connected**, so that value is believed on Android only, where the system
  provides it. An iPhone on a Wi-Fi without internet therefore counts as online; a request then fails as before.
- **The banner is a guess, so it blocks nothing in receiving.** `useNoNetwork()` is true only with **no connection at all**
  (`isConnected === false`); only then are Continue and Accept off. On a Wi-Fi without internet (Android says offline) the
  issuer may be on that Wi-Fi, so the attempt is allowed; if it cannot be reached, "Couldn't reach the organisation.
  Check your connection and try again." appears.

### 27.2 Staleness (`isStale(summary, now)`, `src/credentials/stale.ts`, pure)

A status may be out of date when it was **never checked**, or checked **more than 24 hours ago**
(`STATUS_STALE_AFTER_HOURS`; exactly 24 hours is not stale).

- **Never stale: expired, revoked, replaced.** They are final. A revoked credential could only become valid again by being
  reinstated, which UniVault does not support (Decision 012); the holder gets a new credential.
- A check is dated by the issuer's clock, so up to **10 minutes in the future** is fresh ("just now"); further ahead (the phone's clock was set
  back) is stale: its age is not known.
- **The badge never changes** because of it. The card adds "May be out of date" (`StaleMarker`), also in its spoken label.

### 27.3 Screens

| Screen             | Offline                                                                                                                            |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| List               | Banner: "You're offline. Your credentials are still available. Status last checked … (the most recent check)."                     |
| List, empty wallet | Banner: "You need an internet connection to add a credential."                                                                     |
| Detail             | The same banner (its own check); a stale status adds "Connect to the internet to check it again."; Check now off, "You're offline" |
| Scanner            | No connection at all: says that one is needed; scanning, pasting and reading a code work (an offer by reference cannot be read)    |
| Offer summary      | No connection at all: the same notice, Continue off; the offer stays                                                               |
| Review             | No connection at all: the same notice, Accept off; Decline works                                                                   |

Online, a stale status shows the marker and "Last checked …" without the request to connect.

### 27.4 No-network audit

- **Test mode** (`test/no-network.ts`): for the unlock, list, detail, photo, vault, onboarding and navigation tests, fetch,
  XMLHttpRequest, WebSocket and EventSource fail at once, and a test in which anything tries fails. It is on for those
  files in every run. Result: **nothing tried.** Deliberate attempts are caught (tested). The status sync (section 28) is off in these tests, except in
  one that runs the list, the detail and pull-to-refresh **with the sync on and the phone offline**: nothing tried either.
- **Source:** only `safe-fetch.ts` (receive flow, status client) and `api-client.ts` (Diagnostics, development) can fetch, and only `live-channel.ts` opens a WebSocket. Pictures come
  only from the credential (`data:`), drawings are code, no package that calls home is installed (tested).
- **Release bundle** (30 Nov, Android and iOS export): the five text fonts and the icon font are files in the app;
  NetInfo's configuration is in it. Addresses in the bundle are texts of libraries (documentation links, NetInfo's unused
  default, Expo's asset server for Expo Go projects).
- **Limit:** Jest cannot see native requests. The cold start offline of the release build (Sprint 5, task 5.6) is the proof.
- **Development:** Expo Go loads the bundle, fonts and icons from Metro, so a cold start offline is not possible there.

Evidence guide: [s2-wallet-offline-guide.md](../dev-log/evidence/s2-wallet-offline-guide.md).

## 28. Status synchronisation and live notifications

30 Nov 2026, Decisions 033 and 034 ([status-api.md](../api/status-api.md) §11, [status-events-api.md](../api/status-events-api.md)).

```mermaid
sequenceDiagram
    autonumber
    participant P as Issuer portal
    participant I as Issuer (backend)
    participant L as Live channel (live-channel.ts)
    participant R as refreshStatuses()
    participant V as Vault index
    participant S as Screens
    Note over L,R: unlocked, in the foreground, online: StatusSync starts
    R->>I: POST …/status { nonce, credentialIds } (per issuer)
    I-->>R: signed answer
    R->>V: one save: statuses + history entries
    V-->>S: "statuses" changed: list, detail, banner read again
    L->>I: WebSocket …/events
    I-->>L: challenge
    L->>I: subscribe: one proof per credential, by its own holder key
    I-->>L: subscribed
    L->>R: pull this issuer (what happened before)
    P->>I: revoke
    I-->>L: status-changed { credentialId }
    L->>R: pull this one credential
    R->>I: POST …/status
    I-->>R: signed: revoked
    R->>V: revoked + history entry
    V-->>S: badge, toast "Your … was revoked" [View]
```

### 28.1 Pull (`refreshStatuses(ids?)`, `src/credentials/refresh-statuses.ts`)

- **Grouped by issuer:** one request series per issuer identifier, with the ids of its credentials only (50 at a time, a nonce each). Read from the index:
  **no credential is decrypted** for it.
- **All or nothing per issuer,** one save. A problem keeps the last statuses and their age; other issuers are stored all the same.
- **`checkedAt` is the issuer's time** from the signed answer, never the phone's.
- **Final states stay** (`nextStatus()`): revoked is never changed again, replaced only to revoked, whatever an answer says.
- `unknown` (the issuer has no such credential) keeps the last status and its age. Ids that no issuer can know (samples) are not asked about.
- Requests of one issuer run one after another. Offline: nothing is asked. A lock ends everything; nothing half-done is stored. Never throws, never logs.

| When                                               | Who is told about a change |
| -------------------------------------------------- | -------------------------- |
| App start and unlock                               | Banner                     |
| Back in the foreground (still unlocked)            | Banner                     |
| A connection again                                 | Banner                     |
| The live channel is (re)connected (that issuer)    | Banner                     |
| `status-changed` from the issuer (that credential) | Toast                      |
| Pull to refresh; Check now (that credential)       | Toast; a failure too       |

### 28.2 Live channel (`src/status/live-channel.ts`, `sync.ts`, `StatusSync.tsx`)

- **While unlocked, in the foreground and not offline:** one WebSocket per issuer that holds credentials which can still change (not for replaced ones, nor for revoked ones once
  their key was asked about: a revoked credential is subscribed ONCE more so the issuer can say whether its key was deactivated, then `keyChecked` is stored). `inactive` (the
  notification shade) counts as the foreground.
- The endpoint is `univault_events_endpoint` from the issuer's metadata, on the issuer's own origin, `wss` exactly when the issuer is https. An issuer without it is left alone.
- **The challenge is answered with one proof per credential, signed by that credential's holder key** (`signJwt()`; no key leaves `keys.ts`). Nonces and proofs are in memory for that message.
- **A message only makes the wallet ask.** Nothing but the credential's id is used, and only if it was subscribed. Anything that is not the protocol ends the connection.
- **Reconnect:** 1 s, doubled up to 60 s, half of it random; from the start again after a connection that lasted a minute. "Subscribed" must come within 15 s. Every (re)connect pulls.
- **Heartbeat:** `{ type: "ping" }` every 30 s once subscribed; no `{ type: "pong" }` within 10 s → closed, reconnected, pulled.
- **Closed at once** on lock, in the background, offline, and when the credentials of the issuer change (then opened anew).
- **Deactivated keys** (Decision 087): `subscribed` may carry `deactivated: [credentialId]`. `onAnswered` stores those credentials as
  revoked with reason `device_lost` (a history entry and a toast if they were not revoked yet) and marks every revoked target
  `keyChecked`; the channel is then reopened without them. A channel whose every key is deactivated ends without reconnecting.

### 28.3 What is stored

In the **encrypted vault index**, in the same save as the status ([credential-vault.md](../security/credential-vault.md) §3): the status, and a history entry `{ id, credential, credentialType,
issuerName, status, at, seen }` for each status that changed (at most 200). A first "valid" is no change. Only on this phone; wiped with the vault; lost with a damaged index.

### 28.4 Telling the holder

- **Toast:** "Your Employment credential from … was revoked" / "… was replaced by a newer version", **from the refreshed status**, with **View**; 8 s. It is dropped on every lock (`sensitive`), so
  nothing of a credential is above the lock screen.
- **Banner** on the Credentials tab: "Since your last visit: 1 credential was revoked", **View** (the credential, or History for several), **Dismiss**. Neutral colours: it is no badge.
- **Told once** (`seen`): when the toast is shown, or the banner dismissed or followed. A toast that a lock prevented becomes the banner's. An expiry is no news (the date was known), but is in History.
- **History:** type, organisation, new status and the time the issuer answered; View credential. Samples below it in development builds only.
- **No system notifications** (nothing while the wallet is closed or locked): Expo Go on Android has no remote push since SDK 53 (Decision 034).

### 28.5 Limits

- The issuer sees when the wallet is open, its address, and which of its credentials it holds. The privacy text says so (`privacy-v3`: every holder sees onboarding once more).
- The phone's clock may be wrong by 10 minutes (subscription proofs and status answers); beyond that neither works and the last statuses stay.
- A connection that dies silently is noticed within 40 s (below that, a change waits).
- A change that a pull finds in the same second as the live message is the banner's, not the toast's.
- Not run on a phone yet.

Evidence guide: [s2-wallet-sync-guide.md](../dev-log/evidence/s2-wallet-sync-guide.md).

## 29. Who is asking: verifier identity (Decision 039)

The pieces of section 30. Threat model and diagram: [verifier-identity.md](../security/verifier-identity.md).

- **`src/verifier/verifier-identity.ts`:** `fetchVerifierIdentity(verifierId)` asks the platform **of the wallet's configuration** (`EXPO_PUBLIC_API_BASE_URL`) and nobody else: its keys at `/.well-known/univault-platform`, then the signed metadata
  (`safeFetch()`, `Accept: application/jwt`). Checked: ES256 signature of the platform, `typ`, `iss`, `sub` and `verifier_id`, time (± 10 minutes), every member, https addresses. The result is a `VerifierIdentity` (branded: nothing else makes one, but the
  UI kit's samples) or a problem: `not-configured`, `unknown-verifier`, `network`, `invalid`. Never throws.
- **`verifyRequestObject(token, identity)`:** `typ` `oauth-authz-req+jwt`, kid and signature by a key of that identity, `client_id`, `aud`, time. Nonce, response address and query are for the flow to check.
- **`VerifierIdentityCard`:** brand-soft panel (`componentTokens.disclosurePanel`): name in the holder's language (else English) as an h2, "Legal name: …" (when it differs), host, "Verified by UniVault" (accent; its accessibility label says what it means) or "This
  organisation hasn't been verified by UniVault" (expired colours, announced), a **caution line when a name mixes alphabets** (§30.1), privacy policy (https only, opens the browser after a confirmation that names the host: the only `Linking.openURL` of the wallet, a test).
  The profile's free-text `purpose` is no longer shown (Decision 046: the request screen shows the template's purpose). Without a valid identity: an error, **never a name**; Try again only for `network`.
- **UI kit:** verified, unverified, invalid.
- The wallet's address and the backend's `PUBLIC_BASE_URL` must be the same, also on the LAN.
- Not run on a phone yet. Sinhala texts need review.

## 30. Verification request (Decision 041)

From the scanned (or pasted) code to the screen; Continue leads to the consent and sharing of §31. Backend side: [verification-sessions-api.md](../api/verification-sessions-api.md).

```mermaid
sequenceDiagram
    actor H as Holder
    participant W as Wallet
    participant P as Platform (backend)
    H->>W: scan openid4vp://?client_id=…&request_uri=…
    W->>W: parseRequestLink(): size, prefix, address
    W->>P: GET request_uri (own platform only, no redirects)
    P-->>W: request object (JWS) with the attestation
    W->>P: GET platform keys
    W->>W: attestation, signature, client_id, times, mode, response_uri, nonce, DCQL
    W->>W: which credentials answer? (names of claims only)
    W-->>H: who asks, what for, Required, credentials, time left
    H->>W: Continue (§31) or Decline
```

| File                                   | What                                                                                                                                                                                                 |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/verifier/parse-request.ts`        | The link: `openid4vp://` only, 4 KB, `client_id` with `verifier_attestation:`, `request_uri` by `checkUrl()` (https; http to private addresses in development). By value and other prefixes: refused |
| `src/verifier/verification-request.ts` | `loadVerificationRequest()`: THE check. Never throws                                                                                                                                                 |
| `src/verifier/verifier-identity.ts`    | `verifyAttestedRequest()`: platform key → attestation → request                                                                                                                                      |
| `src/verifier/dcql.ts`                 | `readDcql()` / `parseDcql()` (required = in every claim set, optional = the rest), `answers()` (every REQUIRED claim), `isClaimSet()`                                                                |
| `src/verifier/pending-request.ts`      | The request, **in memory only**; cleared on every lock (`PendingOfferLock`), on leaving and by Decline; a running check is aborted                                                                   |
| `useVaultMatches()` (`use-vault.ts`)   | Decrypts the credentials of the types asked for one by one, compares `vct` and claim **names**, forgets them                                                                                         |
| `app/(tabs)/scan/request.tsx`          | The screen                                                                                                                                                                                           |

**Checks** (any failure: an error and **never a name**):

| What             | Rule                                                                                                                                                                                                                                                        | Otherwise   |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| Addresses        | `request_uri` and `response_uri` on the wallet's own platform (scheme, host, port); `response_uri` one of the attestation's `redirect_uris`                                                                                                                 | untrusted   |
| Attestation      | `typ` `verifier-attestation+jwt`, signed by a key of `/.well-known/univault-platform`, `iss` = the platform, `sub` = `client_id` without prefix                                                                                                             | untrusted   |
| Request          | `typ` `oauth-authz-req+jwt`, signed by the key in `cnf`, the same `client_id`, `aud` `https://self-issued.me/v2`                                                                                                                                            | untrusted   |
| Time             | `iat` / `exp` of both ± 10 minutes, at most an hour long                                                                                                                                                                                                    | ended       |
| `nonce`, `state` | 16 to 512 / up to 512 URL-safe characters (§5.2)                                                                                                                                                                                                            | untrusted   |
| Mode             | `vp_token`, `direct_post`; no `redirect_uri`, `transaction_data`, `scope`; `client_metadata` with `dc+sd-jwt` (RS256, ES256 if named)                                                                                                                       | unsupported |
| DCQL             | `dc+sd-jwt`, UniVault's `vct` values only, claims at the top level; no `credential_sets`, `trusted_authorities`, `values`. **Refused as a whole**, never in part (`dcql-unsupported`)                                                                       | unsupported |
| `claim_sets`     | Every claim with an id; the sets are **every combination of the optional claims** with all required ones, each once (any order), as UniVault's templates make them. Alternatives, a missing combination, a set twice: `dcql-claim-sets-unsupported` (§31.1) | unsupported |
| Answer           | 4xx: ended · 429, 5xx, no connection: network (Try again)                                                                                                                                                                                                   |             |

**Screen** (order and rules: §30.1): `VerifierIdentityCard` (name in the holder's language, legal name, host, badge or warning, mixed-alphabet caution, privacy policy); the **purpose**; per query a card with the claims' names and **Required** / Optional (wallet's own labels, a claim in no `claim_sets` entry is not asked for); "The organisation
that issued the credential is always shown too."; the matching credentials with their status, no values; time left. **Continue** only with a usable credential (valid or not checked yet) for every query and time left; otherwise "You don't have a credential that matches this request." or "… is no longer valid …", with Decline.

- **A refusal names its check** (`RequestCheck`, `src/verifier/verifier-identity.ts`: a fixed code such as `attestation-key-unknown` or `response-uri-platform`, never an address, key or value). Development builds show it under a closed **Details**
  (`requestDetailsEnabled()`, inline `__DEV__`); release builds show the generic message only. Without a usable `EXPO_PUBLIC_API_BASE_URL` (`not-configured`) the screen says "UniVault can't check this request", not the identity error: the fault is the wallet's, not the organisation's (Sprint 3, Issue 4).
- **Time left** is counted from the fetch with the request's own lifetime: a phone clock that is wrong does not matter. Spoken as whole minutes.
- **Decline** forgets the request at once and tells the verifier in the background (`declineRequest()` → `sendDecline()`): `error=access_denied` and the request's `state`, form-encoded, to the attested `response_uri` (OpenID4VP 1.0 §8.2, §8.5). No claim, no nonce. A
  network failure never keeps the holder on the screen; the verifier's session then expires (Decision 042).
- **What is asked is not limited by the wallet:** a verifier with software of its own could ask for any claim of a known type. The holder sees all of it.
- Labels are the wallet's, not the request's; an unknown claim is shown by its readable name.
- The platform learns that a wallet fetched the request (it hosts it).
- Not run on a phone yet. Sinhala texts need review.

Evidence guide: [s3-verification-request-guide.md](../dev-log/evidence/s3-verification-request-guide.md).

### 30.1 The review screen: who, why, what (3 Dec 2026, Decision 046)

The first screen after a scan. Top to bottom (`test/verification-request-ui.test.tsx` checks the order):

| Part                         | What                                                                                                                                                                                                                                                                                                                           | Source (never the QR code)                                                                      |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| Who asks                     | Display name (h2, Sinhala name in Sinhala), "Legal name: …", website **host** only; "Verified by UniVault" / the unverified warning; a refused identity: "We can't confirm who is asking" (no name); no platform: "UniVault can't check this request"                                                                          | The platform-signed attestation ([verifier-identity.md](../security/verifier-identity.md) §1.2) |
| Caution                      | "Check this name carefully: it mixes different alphabets …" when the display, Sinhala or legal name mixes alphabets (`mixesScripts()`, `src/lib/scripts.ts`; same rule the backend refuses, §1.1 there)                                                                                                                        | The same names                                                                                  |
| Purpose                      | The wallet's words for `univault_purpose: { template_id, version }` (`src/verifier/purpose.ts`): "Confirm your employment details" / "Confirm your identity" / "Confirm you are 18 or older", with "Set by UniVault for this kind of request, not written by the organisation." Unknown or missing: **"Purpose not provided"** | The verifier-signed request; words shipped in the wallet                                        |
| Details requested            | "Asks for: <type>" (`credentialTypes.*`) and the claim **names** with Required / Optional; no value, and nothing in this list says whether the wallet holds them                                                                                                                                                               | The signed DCQL; the wallet's labels                                                            |
| Your credentials             | The matching credentials (status, no values): matched **on the phone**, no request                                                                                                                                                                                                                                             | The vault                                                                                       |
| Time left, Continue, Decline | Continue → the consent (§31); Decline → `access_denied`                                                                                                                                                                                                                                                                        |                                                                                                 |

- **Decline is on both screens** (review and consent); both call `declineRequest()` (exactly one POST: `error=access_denied` and `state`).
- **Expired:** the request counts as expired `REQUEST_EXPIRY_MARGIN_MS` (5 s) before its end (counted from the fetch with its own lifetime: an answer sent in the last seconds would arrive late). Then "This request has expired. Ask the organisation for a new QR code." (an alert),
  Continue and Share are off, and **nothing is sent, Decline included** (the verifier's session is over; Decline only forgets the request). Within the 10-minute tolerance a request whose `exp` has passed by the phone's clock is still judged by its lifetime, not by the clock.
- **Back, another tab, a lock, closing the app without a choice: no response is sent.** The request is forgotten (memory only) and the verifier's session expires (Decision 042). The holder may not want the verifier to learn even that they looked; declining is a choice.
- **Nothing before consent** (tests): from the scan to the review and the consent the wallet makes at most two requests, both GET: the `request_uri` and the **platform's public keys** (`/.well-known/univault-platform`, needed to check the attestation; no holder data).
  The keys are cached in memory for an hour (refreshed once on an unknown `kid`, [verifier-identity.md](../security/verifier-identity.md) §2), so **a later scan makes only the GET of the `request_uri`** (tested). No POST,
  no wallet metadata, no credential data; matching makes no request. After Decline: exactly one POST (`error`, `state`), nothing else.
- **Accessibility:** the badge, the unverified warning and the caution have labels (the last two are alerts); the expired line is an alert; strings in English and Sinhala.
- **Sinhala strings for review** (marked in `si.ts`, new on 3 Dec 2026): `purposes.*`, `request.purposeTitle`, `request.purposeUnknown`, `request.purposeUnknownHint`, `request.purposeHint`, `request.fieldsTitle`, `verifier.verifiedLabel`, `verifier.legalName`, `verifier.mixedScripts`;
  verifier portal `profile.problems.mixedScripts`.
- **Limitations:** the purpose comes from a signed id, but a verifier with its own software could pair one template's purpose with other claims (the holder still sees every claim); the name rule does not catch look-alikes in one alphabet; not run on a phone.

Evidence guide: [s3-verifier-identity-guide.md](../dev-log/evidence/s3-verifier-identity-guide.md).

### 30.2 The wallet header for verification events (4 Dec 2026, Decision 062)

The verifier records verification events for security analytics ([docs/analytics/verification-events.md](../analytics/verification-events.md)). So that it does not have to read a
User-Agent, the wallet tells it its platform and app version, and nothing else:

```
UniVault-Wallet: android/0.1.0
```

- **Built only by `walletHeader()`** (`src/config/app-info.ts`): `Platform.OS` android / ios, anything else `unknown`; `expoConfig.version` if it is `x.y.z`, else `0.0.0`. No installation id, device model, OS version, language
  or build commit.
- **Sent only on the verification calls:** the GET of the `request_uri` (`loadVerificationRequest()`), the decline POST (`sendDecline()`) and the presentation POST (`sendPresentation()`, both tries). Not on the platform keys,
  offers, issuer metadata, statuses or the live channel. The request still goes through `safeFetch()` (the request_uri) or the attested `response_uri` rules; the header adds no new address.
- **Server side:** parsed strictly (`^(android|ios)/\d{1,3}\.\d{1,3}\.\d{1,3}$`, ≤ 32 characters), else `unknown`; the raw header is never stored.
- **Tests:** `test/wallet-header.test.ts` (values per platform and version, sent on the three calls and only there, the only header names `accept`, `content-type`, `univault-wallet`);
  `backend/test/wallet-verifier.test.ts` runs the wallet's code against the real backend.
- **The holder is told (6 Dec 2026, `privacy-v4`):** Privacy details has a section "What is recorded when you share" (`onboarding.privacyDetails.loggingTitle` / `logging`, after "What is shared, and when"): the verification service
  keeps a short record of each check (when, the outcome as a code, platform and app version, a network code that changes every day and cannot be turned back into an internet address), never the holder's details, what was shared or who
  they are, deleted after 180 days. `PRIVACY_POLICY_VERSION` is `privacy-v4`, so every holder who acknowledged `privacy-v3` sees onboarding's privacy step once more (the existing re-consent rule of the gate; PIN, keys and
  credentials stay). `test/onboarding.test.tsx` checks the version, the re-consent and the new section. **Sinhala review:** the `si.ts` text of both keys is marked `// needs native-speaker review` (sprint-3.md, Sun 6 Dec).

## 31. Sharing a credential (consent, presentation, history)

After Continue (§30), on the same route (a route change would forget the request): **consent → Share = `authenticateForShare()` (a fresh check, an AuthProof: §31.2) → sending → outcome**. Backend side: `verifyPresentationForSession()`
([presentation-verification.md](../verification/presentation-verification.md)).

```mermaid
sequenceDiagram
    actor H as Holder
    participant W as Wallet
    participant P as Platform (backend)
    H->>W: Continue
    W-->>H: consent: who asks (badge or warning, purpose), the credential, EXACTLY the claims and values
    H->>W: Share
    W->>H: authenticateForShare(): biometric or PIN, every share (§31.2)
    W->>W: request out of memory; createPresentation() (only those disclosures) + KB-JWT (aud, nonce, sd_hash), signed by the credential's key
    W->>P: POST response_uri vp_token, state (form-encoded)
    P-->>W: 200 { univault_outcome: accepted | rejected } / 400
    W->>W: history entry (claim names only)
    W-->>H: "Accepted by …" / "Not accepted by …" / "Shared with …" / expired / couldn't reach / unknown
```

| File                                       | What                                                                                                                                                                                                            |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/verifier/share.ts`                    | `claimsToShare()` (every required claim + ONLY the optional ones the holder turned on, checked to be one claim set; disclosures only), `buildPresentation()` (crypto-core), `vpTokenOf()`, `sendPresentation()` |
| `src/verifier/pending-request.ts`          | `sharePendingRequest()`: takes the request out of memory at once, builds and sends, records the history; never throws                                                                                           |
| `src/vault/vault.ts`, `record.ts`          | `recordActivity()` / `activity()` (Decision 090, §31.4): history v2 in the encrypted index (`activity`, at most 500): every attempt, verifier snapshot, **claim names**                                         |
| `app/(tabs)/scan/request.tsx`              | Consent (`Consent`, `SharedClaims`), sending, `Outcome`                                                                                                                                                         |
| `app/(tabs)/history/index.tsx`, `[id].tsx` | Sharings in the History tab and their page                                                                                                                                                                      |

- **Matching** (`useVaultMatches()`, §30, local, no network): the `vct` and every **required** claim (optional ones may be missing); usable = valid or not checked yet. None: "You don't have a credential that matches this request." and Decline (sends `access_denied`). Several: a radio choice per query (type and issuer).
- **Consent:** `VerifierIdentityCard` (verified badge, or the unverified warning) and the purpose (§30.1); per query the credential ("From your Employment credential, issued by …") and **only the claims asked for**, required ones with their values, optional ones
  behind a switch that is **off** (§31.1) (values decrypted through `useVaultRecord()` only while shown, dropped on lock and leaving; ID numbers masked as everywhere); "Other details in this credential won't be shared."; "You're sharing X of Y requested details"; Share, Decline, Back.
- **A credential that becomes invalid during consent** (revoked or replaced by the live status channel, expired, deleted; sprint-3.md Issue 6): the consent's options are live, and the chosen credential is taken from them each time (`matchFor()`), never assumed.
  - It left the options and **others remain**: its choice is cleared, "This credential is no longer valid. Choose another." is shown for that query (an alert), the remaining credentials are offered with none selected (even a single one), its optional claims count as off,
    and Share is disabled until the holder chooses.
  - **None remain** for a query: the review screen's existing no-match state ("can't be used", Continue off) with Decline.
  - A credential that was not chosen disappears from the choice; nothing else changes.
  - **After Share** (during the authorisation): Share uses the choices as they are when the check comes back; a gone choice ends the proof, nothing is built or sent, the consent shows the notice. **Right before signing**, `sharePendingRequest()` checks every chosen
    credential's status again (`USABLE_STATUSES`: valid or not checked yet); one that is no longer usable returns `{ gone }`: nothing built, signed or sent, no History entry, the request goes back into memory (not after a lock or leaving) and the consent asks for another choice.
  - **Error boundary** around the request flow (review and consent): a render error shows "Something went wrong. Nothing was shared." with Scan again, never the error. Sending runs outside it.
- **Share requires `authenticate({ reason })`** (Decision 026): cancelled or failed → nothing is built or sent, the consent stays.
- **Presentation** (crypto-core, nothing hand-rolled): before anything is signed, every query's claims (required + the optional ones turned on) are checked to be exactly one of its claim sets (`claimsToShare()` → `isClaimSet()`); otherwise the outcome is
  `mismatch` ("These details can't be shared together", nothing built, signed or sent; cannot happen with the claim sets §30 accepts). ONE call of crypto-core `createPresentation({ sdJwt, select: { claims: names }, signer, nonce, audience, issuedAt })` (Decision 065, since 6 Dec 2026) with ONLY the chosen disclosures (a name the credential cannot disclose is an error, never left out) and the KB-JWT: `typ` `kb+jwt`, `alg` ES256 (the holder key's), `iat` now,
  `aud` = the request's whole `client_id` (with `verifier_attestation:`), its `nonce`, `sd_hash` (RFC 9901). The `signer` is `keys.ts` `keyBindingSigner(holderKid, proof)`: the credential's own key (§20) as a public JWK plus a `sign()` that is `signKeyBinding()` with this share's AuthProof; crypto-core checks the key against `cnf.jwk` and every rule before it asks for the one signature, and never sees the private key (`test/share-signer.test.ts`). `vp_token` = `{ "<query id>": ["<presentation>"] }` (§8.1: a list).
  Built in memory, sent, dropped.
- **Sending:** `vp_token` and `state`, form-encoded, to the attested `response_uri` through `safeFetch()` (10 s). One more try **only when no answer came** (no response, or the time limit); never after any answer. The verifier refuses a second answer, so nothing is
  shared twice.

| How it ended                                                                                | Outcome    | Screen                                                                           | History    |
| ------------------------------------------------------------------------------------------- | ---------- | -------------------------------------------------------------------------------- | ---------- |
| 200 with `{ "univault_outcome": "accepted" }`                                               | `accepted` | "Accepted by <verifier>"                                                         | `accepted` |
| 200 with `{ "univault_outcome": "rejected" }`                                               | `rejected` | "Not accepted by <verifier>", "Contact the verifier if you think this is wrong." | `rejected` |
| 200 without a readable outcome (`{}`, another value, another type, a non-UniVault verifier) | `shared`   | "Shared with <verifier>" (delivered, outcome unknown)                            | `shared`   |
| 4xx (not 429) at the first try                                                              | `refused`  | "This request has expired or is no longer valid"                                 | `failed`   |
| No connection at all (`useNoNetwork()`), an address refused, a key / vault / build failure  | `not-sent` | "Couldn't reach the verifier", "Nothing was shared"                              | `failed`   |
| No answer twice, a refusal of the second try, 429, 5xx, an answer that is no JSON           | `unknown`  | "Sharing status unknown" (ask the organisation)                                  | `unknown`  |
| The chosen claims are no claim set (or a required one is missing)                           | `mismatch` | "These details can't be shared together", "Nothing was shared"                   | `failed`   |

**The verifier's outcome (Decision 049, amending 043):** the backend's 200 answer says `accepted` or `rejected` in the UniVault extension parameter `univault_outcome`, never why. `holderOutcomeOf()` reads it strictly: only those two exact strings count, anything else is "delivered, outcome unknown" (`shared`). The rejected screen points to the verifier; which check failed is only for the verifier's staff.

- **History** (History tab; since 14 Dec 2026 history v2, §31.4, Decision 090): every attempt (shared, declined, not sent with its reason) with a snapshot of the verifier, the purpose, the credential and issuer, the **names of the claims actually shared** and of the optional ones left out; never values. A lock during an attempt defers the entry to the next unlock.
- **Never logged, stored or shown:** the `vp_token`, presentation, disclosures, KB-JWT, nonce, state, claim values (the dev-only Details show reason codes of request checks only). `vault.recordActivity()` refuses anything outside the history allow-list (§31.4). Tests search logs,
  storage, vault files and the screen.
- **Tested end to end** against the real backend: `backend/test/wallet-verifier.test.ts` builds the presentation with this code and the backend's `verifyPresentationForSession()` accepts it (and refuses a second answer).
- **Sinhala strings for review** (marked in `si.ts`, new on 2 Dec 2026): the whole `share` section, `history.shares.*`, `request.noMatch` (changed).
- **Sinhala strings for review** (new on 3 Dec 2026, Decision 047): `share.onlyThese` (changed), `share.required`, `share.optional`, `share.requiredSpoken`, `share.optionalSpoken`, `share.optionalHint`, `share.optionalOff`, `share.notInCredential`, `share.summary`,
  `share.mismatchTitle`, `share.mismatchMessage`.
- **Sinhala strings for review** (new on 3 Dec 2026, Decision 049): `share.acceptedTitle`, `share.acceptedBody`, `share.rejectedTitle`, `share.rejectedMessage`, `history.shares.accepted`, `history.shares.rejected`, `history.shares.results.accepted`,
  `history.shares.results.rejected`, `history.shares.results.shared` (changed).
- **Sinhala strings for review** (new on 3 Dec 2026, Issue 6): `share.noLongerValid`, `request.crashTitle`, `request.crashMessage`.
- **Known limitations:**
  - ~~A lock while sending loses that attempt's History entry~~ (until 14 Dec 2026): the entry is now kept in memory and written at the next unlock; lost only if the app process ends before it (§31.4).
  - **The holder learns accepted or not, never why** (Decision 049; until 3 Dec 2026 the wallet was told nothing, Decision 043). A reason per check would help only someone probing forged presentations; the holder asks the verifier. A verifier that is not
    UniVault (no `univault_outcome`) leaves the wallet at "Shared with …", which means delivered, not accepted. History entries written before 3 Dec 2026 are all `shared`.
  - Not run on a phone yet.

### 31.1 Choosing optional claims (3 Dec 2026, Decision 047)

A query with `claim_sets` has **required** claims (in every set) and **optional** ones (the rest); UniVault's templates list every combination (templates.md §3.2), and the wallet accepts only such claim sets (§30), so **any choice of optional claims is a claim set**.

| Claim                           | On the consent                                                                                          | Screen reader                                                                                 |
| ------------------------------- | ------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Required                        | Label, **value** (masking rules as everywhere), lock icon + "Required"; no switch                       | "Full name, <value>. Required, will be shared." (one element)                                 |
| Optional, in the credential     | Label, "Off: not shared", "Optional", a switch **OFF**; when on: the value instead of "Off: not shared" | Switch "Share Designation (optional)", checked / not checked, hint "Off: it won't be shared." |
| Optional, not in the credential | Label, "Not in your credential", "Optional", the switch disabled                                        | Switch disabled, hint "Not in your credential"                                                |

- **Privacy by default:** every optional claim starts off, and again whenever another credential is chosen for the query (no choice is carried from one credential to another). Sharing more is the holder's act (Decisions 004, 047).
- **Value only when on (chosen over a masked preview):** the holder sees exactly what will leave the phone, and nothing on screen that will not (shoulder surfing); a masked preview would still show part of a value that is not shared and would need a masking rule for every claim type.
  The label says what it is; turning it on shows the value before Share.
- **Live summary** (polite live region): "You're sharing X of Y requested details": Y = every claim asked for (all queries), X = the required ones + the optional ones turned on.
- "Other details in this credential won't be shared." replaces "Only these details will be shared." (with switches, some listed details are not shared).
- Toggling changes nothing outside the screen: **no request before Share** (tested). Share = `authenticateForShare()` (§31.2); the choices go into `ShareChoice.optional` and `claimsToShare()` (§31).
- Tests: `test/verification-request.test.ts` (`readDcql`, required / optional, the claim-sets code, matching), `test/share.test.ts` (`claimsToShare()` with choices, the disclosures sent, history names), `test/verification-request-ui.test.tsx` ("choosing optional claims"),
  `backend/test/wallet-verifier.test.ts` (KYC v2 with and without the nationality, accepted by `verifyPresentationForSession()`).
- Evidence guide: [s3-selective-disclosure-guide.md](../dev-log/evidence/s3-selective-disclosure-guide.md). Not run on a phone yet; Sinhala not reviewed.

### 31.2 Authorising every share (3 Dec 2026, Decision 048)

**Every Share asks the holder again**, whatever happened before: the app unlock, a share a minute ago and a check for another action never count. The check makes an **AuthProof** (`src/security/auth-proof.ts`), and without one **the key manager refuses to
sign a key-binding JWT** (`keys.ts` `signKeyBinding()`; `sign()` and `signJwt()` refuse `typ` kb+jwt in any letter case). So no screen, bug or other caller in the app can make a presentation the holder did not just authorise.

```
Share ──► authenticateForShare(request, { details })        src/security/share-auth.ts
            │  authenticate(): biometric first (on + strong), else / after Cancel the PIN pad
            │  OS prompt and PIN line: "Share N details with <verifier>"
            │  ok, and the request has not ended (5 s margin) ──► mintAuthProof()
            ▼
          AuthProof { requestNonce, expiresAt = now + 30 s, used }   (one signature per credential query)
            ▼
sharePendingRequest(proof, choices)    checkAuthProof() first: refused → nothing read, built or sent; the request stays
            ▼                          ...finally: endAuthProof() (single use, however the share ended)
buildPresentation({ …, proof }) ──► keys.signKeyBinding(kid, kbInput, proof, now)
                                      kb+jwt header? nonce in the payload = proof's? unexpired? not used up?
                                      only then the private key is read; its bytes are zeroed afterwards
```

**Key hierarchy (today, and what Level 2 would add).** The vault key and the holder keys are separate items; neither is derived from the other, and the app unlock opens only the vault (§22).

```
TODAY (Decision 048)                                        LEVEL 2 (not built: blocked, see below)

phone unlocked ──► secure store (this device only)          PIN ──scrypt(own salt, label "univault-share")──┐
                    ├─ univault.vaultKey ──► vault files                                                    ├─► presentation key PK (256 bit)
                    │   (opened by the app unlock)          biometric ──► secure-store item (requireAuth) ──┘        │ AES-256-GCM
                    └─ univault.holderKey.<kid>                                                                       ▼
                        └─ signs KB-JWT ONLY with an        vault key (separate, app unlock)            holder keys (encrypted)
                           AuthProof from a fresh                                                                    │
                           biometric / PIN check                                                                     ▼
                                                                                                         KB-JWT signature
```

**Why not Level 2 (holder keys encrypted under a per-share key).** The same holder key of a credential also signs, **unattended**, the live status channel's subscription proofs (§28.2, Decision 034: the backend accepts only a proof by the key in the credential's `cnf`)
on every connection and reconnection. Under a key that only a biometric or PIN check releases, the channel would prompt the holder at every reconnect, or keep a plain copy (which undoes the protection). A way forward is in holder-keys.md §12; until then the
protection is the key manager's gate, not encryption.

| Case                                          | What happens                                                                                                                                                                     |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Biometric on and strong                       | One OS prompt; released → shared. No PIN pad                                                                                                                                     |
| OS prompt: Cancel, failure, lockout           | The PIN pad with the same line ("Use PIN" is the OS sheet's Cancel; Expo's secure store cannot rename it). The PIN pad offers "Use fingerprint" once                             |
| No biometrics (or off, or iOS Expo Go)        | The PIN pad at once                                                                                                                                                              |
| Wrong PIN                                     | Counted in THE attempt record of the app unlock (`checkPinWithLimits()`, 4 free, then 30 s … 1 h); the right PIN clears it                                                       |
| Locked out                                    | The countdown; Cancel → "Not shared: too many wrong PINs. Nothing was sent."                                                                                                     |
| Biometrics changed (a new fingerprint)        | The OS invalidated the item: biometric unlock off, the PIN pad says why; after the share "Biometric unlock was turned off" with **Open Security settings** (its own check there) |
| Cancel on the PIN pad                         | Back on the consent: "Not shared. You didn't confirm it's you, so nothing was sent."                                                                                             |
| The request ends during the check             | No proof: "This request ended while you were confirming. Nothing was sent." (also when the proof is refused as the share starts)                                                 |
| App in the background during the check (long) | The app lock closes the prompt as cancelled (never a failed attempt) and forgets the request: nothing built or sent (§30)                                                        |
| Two shares in a row                           | Two checks (tested)                                                                                                                                                              |

- Results carry reason codes only; the PIN, the unlock secret and the proof are never logged (Decision 025, 026).
- Tests: `test/share-auth.test.tsx` (the proof: one minter, private constructor and `@ts-expect-error`, nonce, 30 s, single use, ended; the hook asks every time; expired; the key bytes zeroed), `test/keys.test.ts` (`sign()` / `signJwt()` refuse kb+jwt before reading the key,
  `signKeyBinding()` with every kind of bad proof), `test/share.test.ts`, `test/verification-request-ui.test.tsx` ("authorisation of every share"), `backend/test/wallet-verifier.test.ts` (the presentation with a proof, accepted by the backend).
- **Sinhala strings for review** (new on 3 Dec 2026, Decision 048): `share.authPrompt_one`, `share.authPrompt_other`, `share.authCancelled`, `share.authLockedOut`, `share.authExpired`, `share.authNoPin`, `share.reenableTitle`, `share.reenableBody`, `share.reenableAction`
  (`share.authReason` removed).
- Evidence guide: [s3-share-auth-guide.md](../dev-log/evidence/s3-share-auth-guide.md). Not run on a phone yet; Sinhala not reviewed.

### 31.3 The verifier's outcome and presentation conformance (3 Dec 2026, Decision 049)

| Step                       | Code                                                                                                                                                                                |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Choose the claims          | `share.ts` `claimsToShare()`                                                                                                                                                        |
| Build the presentation     | `share.ts` `buildPresentation()` → crypto-core `createPresentation()` (Decision 065) with the signer `keys.ts` `keyBindingSigner()` = `signKeyBinding()` with the AuthProof (§31.2) |
| `vp_token`                 | `share.ts` `vpTokenOf()`                                                                                                                                                            |
| Send                       | `share.ts` `sendPresentation()` (`safeFetch()`, one more try only without an answer)                                                                                                |
| Read the outcome           | `share.ts` `holderOutcomeOf()` (strict)                                                                                                                                             |
| Orchestration, history, UI | `pending-request.ts` `sharePendingRequest()`, vault `recordActivity()`, `request.tsx` `OutcomeState`                                                                                |
| Backend                    | `verifications.routes.ts` POST → `receiveResponse()` → `verifyPresentationForSession()` → `recordResult()`; `responseBody()` builds `univault_outcome`                              |

- **Screens:** accepted, "Accepted by <verifier>" (a success state, "Only the details you saw were shared, and <verifier> accepted them."); rejected, "Not accepted by <verifier>" with "Contact the verifier if you think this is wrong." (an error state, no reason);
  no readable outcome, "Shared with <verifier>" as before. History stores `accepted`, `rejected` or `shared` and shows the same words.
- **Conformance test** (`test/presentation-conformance.test.ts`, node:crypto only, not crypto-core): only the chosen disclosures, byte for byte as issued; the issuer JWT unchanged; a `~` right before the KB-JWT; the KB header exactly `{ typ: "kb+jwt", alg: "ES256" }`;
  `iat` now, `aud` = the whole `client_id`, `nonce`, `sd_hash` recomputed; the signature verifies with the credential's `cnf.jwk` (not with another key); `vp_token` = `{ <query id>: [presentation] }`; the form body has exactly `vp_token` and `state`.
- **Independent verification** (`test/presentation-interop.test.ts`): `@meeco/sd-jwt` 1.3.2 (Apache-2.0, no dependencies; a **dev dependency only**, imported by no file in `src/` or `app/`, and not in the exported bundle) accepts the wallet's presentation (issuer signature,
  disclosures, KB signature and `sd_hash`; `aud` and `nonce` read from its `decodeSDJWT()`, as the library does not check them) and refuses the same 13 forgeries as UniVault's own verifier. **No disagreement found.** `@sd-jwt/core` was not used: crypto-core
  ships it, so it is not independent. Decoded view: `npm run evidence:decode-presentation` from the repository root (synthetic keys and claims).
- Evidence guide: [s3-presentation-guide.md](../dev-log/evidence/s3-presentation-guide.md). Not run on a phone yet; Sinhala not reviewed.

### 31.4 Verification history v2 (14 Dec 2026, Decision 090)

History records **every verification attempt**, not only shares, so the holder can see who asked for what, when, and what happened.
Threat model and storage: [docs/security/wallet-history.md](../security/wallet-history.md).

**The entry** (`src/history/entry.ts`, `HistoryEntry` v2): id, `createdAt`, `kind` (`shared` | `declined` | `not_sent`), `outcome`
(`accepted` | `not_accepted` | `delivered_unknown` | null), `notSentReason` (`auth_cancelled` | `auth_failed` | `network` |
`request_expired` | `credential_invalid` | `app_locked` | `other` | null), the **verifier snapshot** (display name en / si, legal name,
domain, `verified` | `unverified` | `unknown`, as shown on the request screen at that time, never refreshed), `template` (id, version:
the purpose in the wallet's own words, Decision 046), `credentials` (type, issuer name, vault id), `sharedClaimNames`,
`withheldOptionalClaimNames`, `sessionReference` (null today: the wallet does not know the backend's session id) and `migratedFrom`.

**Privacy rationale: names only.** A holder needs to know THAT a detail was shared, not to keep a second copy of it. The vault is the
gate: `vault.recordActivity()` accepts only the allow-listed members, each with its rule, plus a deny-list of patterns (tokens, JWTs,
keys, e-mail, NIC, phone numbers); anything else throws and nothing is written. The index parser applies the same rules. History lives in
the encrypted vault index, on this phone only (never sent, never in a backup).

**Where attempts are recorded** (`src/verifier/pending-request.ts`):

| Moment                                                            | Entry                                                                     |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Decline (also of an expired request: then nothing is sent)        | `declined`                                                                |
| Share → confirmation cancelled, then Decline / leave / lock       | `not_sent` `auth_cancelled` (lock while the prompt is open: `app_locked`) |
| Confirmation locked out or no PIN                                 | `not_sent` `auth_failed`                                                  |
| Request expired at confirmation or proof refused                  | `not_sent` `request_expired`                                              |
| Chosen credential no longer usable, claims not a claim set        | `not_sent` `credential_invalid`                                           |
| No connection before sending                                      | `not_sent` `network`                                                      |
| Vault locked while signing                                        | `not_sent` `app_locked`                                                   |
| Sent: verifier said accepted / rejected / nothing clear / unknown | `shared` with `accepted` / `not_accepted` / `delivered_unknown` / null    |

Leaving the request without pressing Share or Decline is not an attempt and is not recorded. A share attempt that was cancelled and then
completed records only the share. **Lock mid-attempt:** an entry that cannot be written because the vault is locked is kept in memory
(names only) and written by `vault.onUnlocked()` at the next unlock, before the purge; it is lost only if the app process ends first.

**Migration of v1 entries** (written 2–14 Dec 2026 as `shares`): read and converted by `parseIndex()`; accepted → shared / accepted,
rejected → shared / not_accepted, shared → shared / delivered_unknown, unknown → shared / null, failed → not_sent with no reason. Legal
name, domain, purpose, issuer and withheld names were not kept: the detail page says **"Not recorded"**. The verified status is
`unknown`. The next save writes v2 (`activity`) only.

**List** (`app/(tabs)/history/index.tsx`): search by verifier name (en, si, legal name), result chips (All, Accepted, Not accepted,
Delivered, Not confirmed, Declined by you, Not sent), credential chips when more than one type is in History; grouped by day (Today, Yesterday,
date; days in +05:30); each row = verifier name, verified mark, credential type and time, a result badge with icon and word (badge tones
only: accepted valid, not accepted revoked, delivered / unconfirmed pending, declined / not sent expired). The credential status changes
follow as their own card. Empty state, "No matching entries" state with "Clear search and filters", "Your history stays on this phone…" and a link to the
settings.

**Detail** (`app/(tabs)/history/[id].tsx`): verifier (legal name, domain, verified or not, as at the time), purpose, credential and
issuer, time with "(+05:30)", **Shared** and **Not shared (optional)** lists (shared entries only), an explanation of the result and, for
not sent, the reason, the reference (when known), **View credential** (the credential's CURRENT contents; hidden when it was deleted)
and **Delete entry** (in-app confirm dialog).

**Settings → History** (`app/(tabs)/settings/history.tsx`, `ROUTES.historySettings`): keep for 3, 6 or **12 months (default)** or keep
forever (off by default); a change purges at once. **Clear all history** (in-app `ConfirmDialog`, never a system alert) removes every
entry and the credential status changes. Old entries are purged at every unlock.

**Offline:** list, detail and settings make no request (`test/no-network.ts`). **Accessibility:** rows read "name, Verified by
UniVault, type at time, result"; chips are a radio group with a tick on the selected one; touch targets ≥ 44 pt; 360 dp layout uses
wrapping chips and `minHeight` (not automatically tested at that width).

**Tests:** `history-record.test.ts` (validators, deny-list, migration, retention, presentation helpers), `history-vault.test.ts` (the
vault gate, decrypted `index.json` holds names only, deferral and flush, purge, delete, clear, migration from a real v1 index),
`history-ui.test.tsx` (list, filters, search, detail of every kind, View credential, delete, settings, Sinhala, offline),
`verification-request-ui.test.tsx` (the entry of every attempt point), `share.test.ts` (shares and failures).

- **Sinhala strings for review** (new on 14 Dec 2026, Decision 090; marked in `si.ts`): `history.emptyMessage` (changed),
  `history.statusChangesTitle`, `history.today`, `history.yesterday`, `history.onThisPhone`, `history.settingsLink`, `history.search.*`,
  `history.filters.*`, `history.badges.*`, `history.row.*`, `history.detail.*`, the whole `historySettings` section, `settings.history`,
  `settings.historyHint`. The `history.shares.*` keys of 2–3 Dec are gone.
- **Known limitations:** no session reference (backend change needed); deferred entries lost if the app is killed while locked;
  retention applies only when the wallet is unlocked; 360 dp checked by layout rules, not by a test; not run on a phone yet.

## 32. Performance log for NFR-07 (development builds only, 8 Dec 2026, Decision 067)

`src/perf/perf-log.ts` measures the wallet's part of a verification with `performance.now()`
([nfr-07-measurement-plan.md](../testing/performance/nfr-07-measurement-plan.md)):

| Mark             | Where                                                                 | Phase                    |
| ---------------- | --------------------------------------------------------------------- | ------------------------ |
| `perfStart()`    | `startRequest()` (the classifier routed a scanned request)            | P1 starts                |
| `ready`          | the review (`Ready`) drawn with the vault's matches (first time only) | P1 ends, reading starts  |
| `shareTapped`    | Consent → Share, before `authenticateForShare()` (newest tap counts)  | reading ends, P2 starts  |
| `authorised`     | `authenticateForShare()` returned a proof                             | P2 ends                  |
| `buildStart/End` | around the `buildPresentation()` loop in `sharePendingRequest()`      | P3                       |
| `postStart/End`  | around `sendPresentation()` (until the answer is read)                | P4                       |
| `perfFinish()`   | after the share, before the history entry; `perfAbandon()` on Decline | written if the log is on |

- **Diagnostics → Performance log (NFR-07):** a switch (off by default), the number of runs (and how many cold), the latest
  P1–P4, **Export timings** (the share sheet with `{ kind: "univault-nfr07-phone", version: 1, runs }`) and **Clear timings**
  (confirmed). **Cold** = the first verification since JavaScript started (a fresh app start).
- **Recorded:** a random run id, the time, template id and version (from `univault_purpose`), the credential type, the outcome,
  P1, reading, P2, P3, P4 (whole ms or null), cold, app version, platform. **Never** claims or claim names, verifier names or
  addresses, the request_uri, tokens, the nonce, the state or any id. `toPerfRun()` builds an entry field by field;
  `parsePerfLog()` refuses any other field or value when reading (`test/perf-log.test.tsx`).
- **Storage:** `univault.perfLogEnabled` (`true`) and `univault.perfLog` (at most 200 entries) in AsyncStorage: a documented
  dev-only exception of the storage rule (§9, Decision 023 / 067); both are removed by a wallet reset
  (`SETUP_PROGRESS_KEYS`). Measuring itself is memory only. Every function starts with an inline `!__DEV__` gate, and none
  throws: a failure loses an entry, never a share.

## 33. Recovering credentials from a lost phone (14 Dec 2026, Decision 091)

FR-WAL-04, holder side. Design and threat model: [device-recovery.md §10](../security/device-recovery.md#10-the-holders-side-the-recovery-request-decision-091);
API: [recovery-requests-api.md](../api/recovery-requests-api.md).

- **Entry points:** onboarding Welcome → "Restoring after losing a phone?" (`ROUTES.onboardingRecovery`, `app/onboarding/recovery.tsx`:
  set up this wallet first; saves the preference `univault.recoveryIntent`, which `RecoveryCheck` turns into ONE visit of the recovery
  screen after setup and removes), and Settings → "Recover credentials from a lost phone" (`ROUTES.recovery`,
  `app/(tabs)/settings/recovery.tsx`).
- **Screens (one route, states from `src/recovery/recovery.ts`):** (1) explanation (four numbered steps, the privacy line);
  (2) `authenticate()` with THIS wallet's PIN / biometric ("Create a recovery code"); (3) the code in h2 with letter spacing, spoken
  character by character (`spokenCode()`), Copy (`copyText()`: the public code only), a QR code (`RecoveryQr`: qrcode 1.5.4, dark on
  light in both themes, label without the value), "Give this code to each organisation", the expiry date; (4) "Your organisations":
  one row per credential (issuer name, type, a neutral badge: Waiting for approval / Ready to restore / Restoring… / Not restored /
  Restored / Cancelled by the organisation / Case expired), pull to refresh, "Last checked …", offline "Could not check …" with the
  last known list; (5) "Restore N credentials" → ONE `authenticate()` → `restoreRecovered()`; a failure shows its reason
  (`recovery.failures.*`) and "Try again"; (6) per restored credential "Employment credential (Serendib Trading) restored. Your old
  phone's key was switched off on 14 Dec 2026, 10:42." + View credential; Finish (all restored) or Cancel recovery request (confirm
  dialog); an ended request (fulfilled, cancelled, expired) says so and offers a new code.
- **State (`src/recovery/`):** `record.ts` (THE record: allow-list `isRecoveryRecord()`, `readPollAnswer()` for the untrusted answer:
  offers only if they look like credential offers, ≤ 4 KB, ≤ 50 items), `mailbox.ts` (THE client: `safeFetch()` to
  `EXPO_PUBLIC_API_BASE_URL` only; the proof `{ typ: dpop+jwt, jwk } { jti, htm, htu, iat }` by `keys.signJwt()`), `recovery.ts` (the
  orchestrator, a `useSyncExternalStore` store), `RecoveryCheck.tsx` (in the tabs layout: one check when the wallet becomes unlocked,
  active and online), `use-recovery.ts`, `RecoveryQr.tsx`.
- **Keys:** `createKey('recovery')` (a holder key purpose of its own: never a credential or an issuance proof); deleted at once when
  the create fails, and whenever the request ends (fulfilled, cancelled, expired, 404). Restored credentials get their OWN new
  `credential` keys through `redeemOffer()` (`receive-flow.ts`: the normal steps, outside the receive screen's session).
- **Storage:** the record in the vault's encrypted index (`VaultIndex.recovery`, `vault.recoveryRequest()` / `saveRecoveryRequest()`,
  refused with a TypeError outside the allow-list); offers ONLY in memory, dropped by `dropRecoveryOffers()` on every lock
  (`PendingOfferLock`). AsyncStorage holds only `univault.recoveryIntent` (`true`), removed by a wallet reset.
- **Checks:** no timer and no background loop: on opening the screen, pull to refresh, and the app becoming active
  (`RecoveryCheck`); after a failure a pause of 30 s doubling to 15 min (`FIRST_BACKOFF_MS`, `MAX_BACKOFF_MS`; pull to refresh
  ignores it).
- **History:** `kind: 'recovery'` (Decision 090 entry v2): the issuer as the organisation (name, host), the credential type and
  issuer; no outcome, template, claims or reason. Badge "Restored" (valid set, `refresh-circle`); the detail shows "Organisation"
  and no purpose.
- **Never** logged or stored: the code in full (it is on screen only), the request key, a proof, an offer or its code.
- **Tests:** `test/lost-phone-recovery.test.ts` (key, proof contents, items, multi-issuer restore through the normal path, partial
  failure + retry, lock, cancel, expiry, offline + backoff, history, logs), `test/lost-phone-recovery-ui.test.tsx` (entry points,
  PIN, code, QR, Copy, restore with one PIN, confirmation text, Try again, offline, cancel, expired, history).

## 34. English and Sinhala: architecture, rules and review (15 Dec 2026, Decision 092)

### 34.1 Architecture

| Part            | Where                                                              | What it does                                                                                                                                      |
| --------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Texts           | `src/i18n/locales/en.ts`, `si.ts`                                  | 944 keys each (15 Dec), one nested object per screen or feature. `si.ts` is typed by `Messages` (en's shape); its first line is the review marker |
| Instance        | `src/i18n/index.ts`                                                | i18next + react-i18next, `returnNull: false`, no escaping; `supportedLngs` en, si (+ `en-XA` in dev builds)                                       |
| Start language  | `restoreLanguage()` (awaited under the splash, `app/_layout`)      | saved choice (`univault.language`) → else Sinhala if the phone's first language is `si*` → else English. The first frame is already in it         |
| Switching       | Settings → Language (`changeLanguage()` + save)                    | every screen, header, tab label, date and spoken label re-renders at once: they all call `t()` / the format helper inside components              |
| Plurals         | `key_one` / `key_other`, `t(key, { count })`                       | CLDR categories; `ensurePluralRules()` (`src/i18n/plural-rules.ts`) installs a small `Intl.PluralRules` stand-in only when the engine has none    |
| Dates and times | `src/lib/format.ts` (`formatDate`, `formatTime`, `formatDateTime`) | the ONE helper (§34.3)                                                                                                                            |
| Fonts           | Noto Sans / Noto Sans Sinhala (`AppText`, §8)                      | the Sinhala face while Sinhala is shown; OFL 1.1 ([docs/licences/README.md](../licences/README.md))                                               |
| Spoken language | `AppText` `accessibilityLanguage`                                  | `si-LK` while Sinhala is shown (not on `mono`), `en-LK` otherwise                                                                                 |
| Native texts    | `app.config.ts` `locales` ← `nativePrompts.*`                      | iOS camera and Face ID permission texts in English and Sinhala (the phone's language decides, §34.5)                                              |
| Pseudo-locale   | `src/i18n/pseudo.ts`                                               | dev builds only (§34.4)                                                                                                                           |
| Review package  | `scripts/i18n/`, `docs/i18n/`                                      | export to CSV / XLSX, import of a reviewed CSV (§34.6)                                                                                            |

### 34.2 Rules

- **Never write literal UI text.** Every visible string and every `accessibilityLabel` / `accessibilityHint` comes from `t()`. The
  ESLint rule `univault/no-literal-ui-string` (`wallet/lint/no-literal-ui-string.cjs`, error in `npm run lint`) reports JSX text with
  letters, literals in text props (`title`, `label`, `message`, `placeholder`, `subtitle`, `description`, `caption`, `heading`,
  `text`, the accessibility props and any prop ending in Label / Title / Message / Hint / Text / Subtitle / Description / Caption /
  Heading, but not `…Key`, `…Style`, `…Color`, `…Variant`, `…Format`, `…Id`), such object properties, literal branches of `?:`, `&&`,
  `||` there, and literal arguments of `Alert.alert` / `Alert.prompt`.
- **Allow-list (minimal):** `src/i18n/locales/**` (the texts themselves), `src/benchmark/texts.ts` (the benchmark's own en + si
  namespace, mobile-crypto-performance.md) and `src/fixtures/**` (dev-only synthetic data). Technical names that are not UI
  (the compatibility report's English check names) are named `reportName`, not `label`. Anything else needs a key.
- **Both files, same keys, same placeholders.** `test/i18n.test.tsx` and `test/i18n-rules.test.tsx` fail on a key missing in either
  file, an empty value, a different set of `{{placeholders}}`, a plural with only one form, or a `t(key, { count })` without plural
  forms.
- **Backend errors are never shown as text.** Every failure is mapped to a fixed reason (receive flow, status client, verifier request,
  biometrics: `classifyBiometricError()` → `failed` for anything unknown) and the reason to a key; a test scans `src/` and `app/` for
  `error_description` and `{error.message}`-style rendering.
- **Native prompts from i18n** (each listed in §34.5); confirmations are the in-app `ConfirmDialog` (no `Alert`).
- **Sinhala text is marked** `// needs native-speaker review` (file header + per key) until the reviewer approves it (§34.6).

**How to add a string:** (1) add the key to `en.ts` in the screen's namespace; (2) add the same key to `si.ts` with your best Sinhala
and the comment `// needs native-speaker review`; (3) use `t('namespace.key')` (with `{ count }` and `_one` / `_other` keys for a
number); (4) `npm run lint` and `npx jest test/i18n` pass; (5) run `npm run i18n:export-review` from the repository root so the review
sheet lists it.

### 34.3 Dates, times and numbers

One helper, `src/lib/format.ts`, in Asia/Colombo:

| Language | Date                | Time  | Date and time          |
| -------- | ------------------- | ----- | ---------------------- |
| English  | 30 Nov 2026 (en-GB) | 12:00 | 30 Nov 2026, 12:00     |
| Sinhala  | 2026 නොවැම්බර් 30     | 12.00 | 2026 නොවැම්බර් 30, 12.00 |

English uses `en-GB`, not `en-LK` (ICU formats `en-LK` month-first). Sinhala is built from the CLDR Sinhala month names
(`SINHALA_MONTHS`) and Intl's numeric parts (en-GB `formatToParts`, 24-hour), not from ICU's `si-LK` pattern, whose month
abbreviations ("ඉල්") are traditional and engine-dependent. Any exception in `Intl` → an ISO UTC string. Counts are interpolated with
Western digits, as Sinhala text in Sri Lanka uses them; there is no separate number helper. Tests: `i18n-rules.test.tsx` (both
languages, month boundaries, the fallback).

### 34.4 Pseudo-locale (development builds only)

`en-XA` (`src/i18n/pseudo.ts`): every English text accented (Ŵåļļéţ), bracketed and padded by 40 % (`[Ŵåļļéţ ·····]`), with
`{{placeholders}}` and `$t()` nesting untouched. Choose it in Settings → Language → "Pseudo-locale (development)": it is NOT saved
(the next start is in the saved language). Use it to find clipped or overlapping text, fixed widths and strings that are not
translated (they stay plain English). It exists only under `__DEV__`: the option is rendered behind an inline `if (__DEV__)`, `en-XA` is
in `supportedLngs` only in dev, and `registerPseudoLocale()` / `choosePseudoLocale()` throw in a release build (tests).

### 34.5 Native prompts and their language

| Prompt                                            | Text from                                                      | Language                                         |
| ------------------------------------------------- | -------------------------------------------------------------- | ------------------------------------------------ |
| Biometric prompt (enable, unlock, share)          | `t('biometrics.enablePrompt')`, `authenticate({ reason })`     | the wallet's                                     |
| Android BiometricPrompt Cancel button             | the system (`android.R.string.cancel`)                         | the phone's (not settable via expo-secure-store) |
| iOS camera permission (NSCameraUsageDescription)  | `nativePrompts.cameraPermission` via `app.config.ts` `locales` | the phone's (en / si)                            |
| iOS Face ID permission (NSFaceIDUsageDescription) | `nativePrompts.faceIdPermission` via `locales`                 | the phone's (en / si)                            |
| Android camera permission dialog                  | the system                                                     | the phone's; our rationale screen is `t()`       |
| Share sheet title (Diagnostics, dev only)         | `t('diagnostics.perfExportTitle')`                             | the wallet's                                     |
| Confirmations                                     | `ConfirmDialog` (in-app), no `Alert`                           | the wallet's                                     |

### 34.6 Native-speaker review

1. `npm run i18n:export-review` (repository root) → `docs/i18n/review/wallet-strings.csv` and `.xlsx`: key, English, Sinhala,
   screen / context, max length hint, status (`pending`), reviewer comment. Deterministic (same texts, same bytes).
2. The reviewer follows [docs/i18n/review-guide.md](../i18n/review-guide.md) and [glossary.md](../i18n/glossary.md) and sets each row
   to `approved` or `changed` (with the new text).
3. `npm run i18n:import-review -- --csv <file> --dry-run` shows what would change; without `--dry-run` it writes `si.ts`:
   `changed` rows replace the text only when every placeholder is kept; `approved` rows lose their review marker; refused rows
   (unknown key or status, English changed since the export, empty text, broken placeholder, "changed" with the same text) are listed
   by line and the exit code is 1. The result is formatted with Prettier and imported again before it is written.
4. When no marker is left, remove the header line of `si.ts` and its check in `test/i18n.test.tsx`.

Tests: `npm run test:i18n` (root, `scripts/i18n/review.test.mjs`, always on temporary copies of the locale files).
