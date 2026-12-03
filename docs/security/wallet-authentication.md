# Wallet authentication: biometrics with PIN fallback

**Sprint:** 2 · **Requirements:** FR-WAL-07 (wallet lock), FR-WAL-03 (holder control), NFR-08 ·
**Decision:** 026, building on 025 ([wallet-pin.md](wallet-pin.md)) · **Code:**
[`wallet/src/security/`](../../wallet/src/security/) (`authenticate.tsx`, `biometrics.ts`,
`pin-attempts.ts`) · **Tests:** `wallet/test/biometrics.test.tsx`

Every sensitive action in the wallet (sharing a credential, removing a credential, changing a security
setting: biometric unlock on or off, the lock delay, the PIN), opening it and accepting a credential call **`authenticate({ reason })`**. It returns
`{ ok: true, method: 'biometric' | 'pin' }` or `{ ok: false, reason: 'cancelled' | 'locked-out' |
'no-pin' }`, never a secret. Nothing else may decide that the holder is present.

## 1. The flow

```mermaid
flowchart TD
  A["authenticate({ reason })"] --> P{"PIN verifier stored?"}
  P -- no --> NP["{ ok: false, reason: 'no-pin' }"]
  P -- yes --> E{"biometric unlock on<br/>and phone available-strong?"}
  E -- "on, but no strong biometric any more" --> INV["turn biometric unlock off,<br/>notice: settings changed"] --> PIN
  E -- "no (or pinOnly)" --> PIN
  E -- yes --> OS["ONE OS prompt: read the unlock secret<br/>(requireAuthentication)"]
  OS -- "secret released" --> OKB["{ ok: true, method: 'biometric' }"]
  OS -- "null: key invalidated" --> INV
  OS -- "cancel / failure / OS lockout / error" --> PIN["PIN prompt (PinPrompt)"]
  PIN -- "'Use fingerprint' (once)" --> OS2["OS prompt again"]
  OS2 -- released --> OKB
  OS2 -- "not released" --> PIN
  PIN --> L{"locked?<br/>(secure-store record)"}
  L -- yes --> CD["'Too many attempts. Try again in 30 seconds.'<br/>live countdown, keypad hidden"] --> L
  L -- no --> K["keypad (PinCheck)"]
  K -- "6th digit" --> V["full screen 'Checking your PIN…' (≥ 400 ms;<br/>no Cancel, Back ignored): checkPinWithLimits"]
  V -- correct --> OKP["reset the counter<br/>{ ok: true, method: 'pin' } at once"]
  V -- "wrong, not yet the limit" --> W["back to the keypad: digits cleared, shake,<br/>'That PIN isn't right. Try again.' (+ attempts left)"] --> K
  V -- "wrong: the limit" --> CD
  PIN -- "Cancel / Android back" --> C["{ ok: false, 'cancelled' }<br/>('locked-out' while locked)"]
```

## 2. Why the OS has to release a secret, not answer "yes"

`LocalAuthentication.authenticateAsync()` returns a boolean to JavaScript. Any code running in the
app (a bug, a patched bundle, an instrumented rooted phone) can produce `true`; nothing is bound
to the result. So the wallet never uses it as proof.

Instead, turning biometric unlock on stores a random **32-byte unlock secret** in
`expo-secure-store` with **`requireAuthentication: true`** and `WHEN_UNLOCKED_THIS_DEVICE_ONLY`.
The operating system keeps that item behind its biometric check and gives it to the app only after
a successful scan:

| Platform | How the OS enforces it (expo-secure-store 58.0.3, read in its native source)                                                                                                                             |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Android  | The value is AES-encrypted with an Android Keystore key created with `setUserAuthenticationRequired(true)`; decrypting needs a **BiometricPrompt with BIOMETRIC_STRONG and a CryptoObject** (the cipher) |
| iOS      | A Keychain item with the access control **`.biometryCurrentSet`**; the Keychain itself runs the Face ID / Touch ID check                                                                                 |

A biometric unlock is a **successful read of that item** (a well-formed 64-hex secret). The
value is not used for anything else and is dropped at once; it is never logged, returned, stored
elsewhere or shown.

**Strong biometrics only.** `detectBiometrics()` (`src/security/biometrics.ts`) maps
`hasHardwareAsync`, `isEnrolledAsync`, `supportedAuthenticationTypesAsync`, `getEnrolledLevelAsync`
and `SecureStore.canUseBiometricAuthentication()` to one of: **available-strong** (the only one that
may be enabled), available-weak-only (e.g. 2D face unlock on some Android phones), not-enrolled,
no-hardware, unsupported-in-expo-go. Android's key binding accepts only BIOMETRIC_STRONG anyway.

**Strong and weak biometrics:**

| Class (Android CDD)                                | Examples                                                                                          | In UniVault                              | Why                                                                                                                                                                                |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------- | ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Strong** (Class 3)                               | Fingerprint sensors; 3D / infrared face unlock (some Android phones); iPhone Face ID and Touch ID | Allowed (`available-strong`)             | Android Keystore releases **authentication-bound keys** (our unlock secret) only after a Class 3 biometric; Apple's Secure Enclave does the same for Face ID / Touch ID            |
| **Weak** (Class 2, or the lower convenience class) | Face unlock that uses only the front camera (a 2D image), on many Android phones                  | Not offered (`available-weak-only`): PIN | The Keystore does **not** release auth-bound keys for it, so the OS-enforced unlock is impossible; and camera-based face unlock can be spoofed with a photo or video of the holder |

On a weak-only phone with face unlock the wallet says: "This phone's face unlock uses the camera
and isn't secure enough for UniVault. You can use your PIN." ("…your fingerprint or your PIN."
when a strong fingerprint is enrolled). Note: expo-local-authentication reports only the
STRONGEST enrolled class, so a phone with a strong fingerprint enrolled is `available-strong` and
UniVault offers fingerprint unlock (Android's strong-only prompt then accepts only the strong
biometric); in the weak-only state no strong fingerprint is enrolled, so the "your PIN" wording is
the one holders see.

**No device passcode fallback.** Neither path accepts the phone's passcode: Android's prompt
allows only strong biometrics (no `DEVICE_CREDENTIAL`), and `.biometryCurrentSet` has no passcode
flag. The wallet's own PIN is the only fallback, so the phone's passcode (often known to family)
never opens the wallet.

## 3. Platforms and Expo Go

| Environment                          | Biometric unlock                                                         | Why                                                                                                                                            |
| ------------------------------------ | ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Android, Expo Go                     | **OS-enforced** (fingerprint; face only where the phone rates it strong) | expo-secure-store's BiometricPrompt + Keystore path runs inside Expo Go                                                                        |
| Android, development / release build | **OS-enforced**                                                          | the same                                                                                                                                       |
| iOS, Expo Go                         | **Not offered** (`unsupported-in-expo-go`): PIN only                     | Expo Go's Info.plist has no `NSFaceIDUsageDescription`, so expo-secure-store refuses `requireAuthentication` there (its documented limitation) |
| iOS, development / release build     | **OS-enforced** (Face ID or Touch ID)                                    | `app.config.ts` sets UniVault's `NSFaceIDUsageDescription`                                                                                     |

The wallet never "falls back" to a boolean check where the OS path is missing: it reports the
capability and uses the PIN.

## 4. When biometrics change

The OS invalidates the item when the enrolled biometrics change (Android: the Keystore key is
permanently invalidated by a new enrolment and expo-secure-store returns `null`; iOS:
`.biometryCurrentSet` items disappear when Face ID / Touch ID enrolment changes). The wallet also
treats "biometric unlock is on but the phone no longer has a strong biometric enrolled" the same
way. Then it deletes the secret, sets `biometricEnabled` to false, asks for the PIN and says:
"Your fingerprint settings changed. Unlock with your PIN, then turn fingerprint unlock on again in
Settings."

## 5. PIN attempt limits

On the existing failed-attempt record in the secure store (`univault.pinAttempts`, Decision 025),
in `src/security/pin-attempts.ts`:

|   Wrong PINs in a row | PIN entry locked for |
| --------------------: | -------------------- |
|                   1–4 | –                    |
|                     5 | 30 seconds           |
|                     6 | 1 minute             |
|                     7 | 5 minutes            |
|                     8 | 15 minutes           |
| 9 and every one after | 1 hour               |

- Each wrong PIN after the 5th (once the previous lock is over) locks for the next step.
- A correct PIN clears the record.
- While locked, a PIN is not even checked.
- The lock is stored in the secure store, so it survives closing and reopening the app.
- The prompt shows "Too many attempts. Try again in 30 seconds." with a live countdown (seconds
  under a minute, then minutes). Screen readers hear it when the lock starts and then at most
  every 10 s.
- **The PIN check flow** (`src/security/PinCheck.tsx`, the ONE place a PIN is verified; every
  entry point — the lock screen's PIN path, `authenticate()`'s PIN prompt for Test unlock,
  turning biometric unlock off and later approvals — uses it; `test/pin-check.test.tsx` checks
  that no other code calls `verifyPin()` / `checkPinWithLimits()` or draws a keypad, except PIN
  creation): the 6th digit replaces the keypad with the full-screen "Checking your PIN…" for at
  least 400 ms (no Cancel, Android back ignored, announced). Correct → the caller continues at
  once ("PIN correct" announced; no success screen). Wrong → the keypad again, digits cleared, a
  shake (none with reduce motion) and "That PIN isn't right. Try again." above it, with "2 attempts
  left before a short wait." / "1 attempt left before a short wait." when 2 or 1 wrong PINs remain
  before the next lock (announced). The limit reached → straight to the countdown. A check that
  throws counts as wrong, never as correct.
- In the long run that is about one guess per hour: the 1,000,000 PINs would take over 100 years.
- **Future work:** a wipe after N failures (credentials deleted, issuer re-issues) is not
  implemented; it needs a recovery story first.

## 6. Prompt options

- OS prompt text: the `reason` of each call (`authenticationPrompt`).
- Device passcode fallback: impossible on both paths (§2).
- Strong biometrics only on Android: enforced by the key binding.
- **"Use PIN" as the cancel label: not possible.** expo-secure-store's prompt has a fixed system
  Cancel button (Android `android.R.string.cancel`; iOS the system sheet). Cancelling leads to the
  wallet's PIN prompt, which offers "Use fingerprint" once. The `authenticateAsync` options that
  would allow a custom label are not used, because that call is only a boolean (§2).

## 7. Where it is used

- **Setup** (`app/setup/biometrics.tsx`, after "PIN set", only for available-strong): "Use
  fingerprint to unlock?". **Turn on** runs the OS prompt and stores the secret; a failure or
  cancel leaves it off with a short message; **Not now** finishes setup. Without strong
  biometrics the step is skipped and "PIN set" shows one line explaining why.
- **Settings → Security**:
  - a status line saying what the phone supports;
  - the "Unlock with fingerprint" switch: ON needs the PIN, then enrols the secret (OS prompt); OFF needs the PIN
    (`pinOnly`) and deletes the secret;
  - **Test unlock**: runs `authenticate({ reason: 'Test unlock' })` and shows the method or why it
    failed. It is in every build and changes nothing;
  - **Change PIN**: shown as "Coming soon" (backlog).
- **App lock** calls `authenticate()`; **sharing** calls `authenticateForShare()` (§12), which calls `authenticate()` for every share and turns its success into an AuthProof.

## 8. Known limitations

**The phone cannot tell UniVault WHOSE biometric matched.** Android (BiometricPrompt) and iOS
(Face ID / Touch ID) report only that the scan matched one of the biometrics enrolled on the
phone, never which finger or which person, and no app can ask. So anyone whose fingerprint (or
face) is already saved on the phone when the holder turns biometric unlock on can unlock
UniVault with it: a partner's fingerprint added for convenience, a second face on Android, a
shared family phone.

What is mitigated:

- **Biometrics enrolled later** invalidate the key (§4): a fingerprint or face added after turning
  biometric unlock on cannot release the secret; the holder must use the PIN and turn it on again.
- **The phone's passcode cannot be used** to unlock UniVault (§2): only the wallet PIN is a
  fallback, and it has its own attempt limits (§5).
- **Adding a biometric needs the phone's own passcode** (an OS rule on both platforms), so a
  stranger holding a locked phone cannot add one; and doing so would invalidate the key anyway.

What is not mitigated:

- **Biometrics other people had already enrolled** before biometric unlock was turned on: they
  unlock UniVault. The app cannot detect them.

So the wallet says it plainly where biometric unlock is turned on: the setup step and Settings →
Security show "Anyone whose fingerprint is saved on this phone will be able to unlock UniVault.
Only turn this on if every fingerprint on this phone is yours." (face wording on face-unlock
phones), with "Not now" as visible as "Turn on" and, in Settings, "You can always use your PIN
only." (`SharedBiometricNotice`, `src/security/SharedBiometricNotice.tsx`).

## 9. App lock

`LockProvider` (`src/security/app-lock.tsx`, in the root layout around the navigator) keeps the
wallet covered by the lock screen until `authenticate()` returns ok.

```mermaid
stateDiagram-v2
  [*] --> Locked: app start (setup complete)
  [*] --> Unlocked: onboarding / setup (never locked)
  Unlocked --> Away: AppState 'background'
  Unlocked --> Unlocked: 'inactive' only (shade, call, OS sheet)
  Away --> Unlocked: 'active', away < delay
  Away --> Locked: 'active', away ≥ delay, clock went back, or time unknown
  Unlocked --> AwayInPrompt: 'background' while one of our prompts is open
  AwayInPrompt --> Unlocked: 'active' within min(delay, 30 s)
  AwayInPrompt --> Locked: 'active' or the prompt resolving, after the window (prompt dismissed)
  Unlocked --> Locked: Lock now
  Locked --> Authenticating: one automatic prompt (app start, background) / Unlock / Use PIN
  Authenticating --> Unlocked: authenticate() ok
  Authenticating --> Locked: cancelled / wrong / locked out (no new automatic prompt)
```

- **State in memory only.** `locked` is never written anywhere: a restart (or the OS killing the
  app in the background) always starts locked once setup is complete. Onboarding and `/setup/*`
  are never locked.
- **Background, not inactive.** Only `AppState` `'background'` arms the lock. `'inactive'` fires
  for the notification shade, an incoming call, the app switcher on iOS and some biometric
  sheets; locking on it would lock the wallet in the middle of normal use, and during its own
  fingerprint prompt.
- **Delay** ("Lock after leaving the app", Settings → Security; `univault.lockDelay`, a non-secret
  preference): Immediately (default), 30 seconds, 1 minute, 5 minutes. The time of going to the
  background is kept in memory; on `'active'` the app locks if `now − then ≥ delay`.
- **Changing the delay** is a security setting: `authenticate()` first (30 Nov).
- **Clock rule:** if the clock went backwards (`now < then`) or the time is missing or not a
  number, the app locks; a user cannot stay unlocked by changing the phone's time.
- **Our own prompts, short absences only (follow-up 28 Nov):** every `authenticate()` and the
  biometric enrolment run as an "auth activity" (`src/security/auth-activity.ts`). Some phones
  report the OS biometric sheet as `'inactive'` or even `'background'`, so a return while one of
  them was open is exempt, but **only within `authExemptionMs(delay)` = min(delay, 30 s),
  measured from the moment the app went to the background**; for Immediately (delay 0) the 30 s
  cap applies (min would be 0 and lock the wallet in the middle of its own fingerprint sheet).
  Whether a prompt was open is decided when the app leaves. After a longer absence:
  - the app locks (`'background'` reason) and the open prompt is **dismissed**:
    `useAuthControl().dismissPrompts()` resolves it as `{ ok: false, reason: 'cancelled' }`. No
    PIN is checked, so **no failed attempt is counted**; digits typed so far are dropped. An
    authentication still at its OS biometric step resolves as cancelled too, even if the sheet
    later releases the secret (no late success), and one still loading never opens its PIN prompt;
  - **every prompt that resolves re-checks** (`onAuthActivityEnd`): a cancel or failure while
    the app is still away, after the window, locks at once, so a cancelled Test unlock, a
    cancelled "turn biometric unlock off / on" or any `PinPrompt` can never reveal the wallet when
    a lock is due;
  - **the lock screen's own prompt is left alone**: the app is already locked, so nothing is
    dismissed and the holder carries on where they were.
- **Privacy cover:** as soon as the app is not `'active'` (inactive or background), a full-screen
  navy cover with the UniVault mark is drawn; it goes on `'active'` (the lock screen takes over if
  the app locked). In every build. Not drawn while one of our prompts is open (it would cover the
  OS sheet).
- **Screenshots and the recent-apps preview (follow-up 28 Nov):**

  | Platform | When the OS takes the app-switcher snapshot                                                         | Release builds                                                                                                                                   | Development builds                                                                                                                                       |
  | -------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | Android  | When the app leaves, possibly **before** JavaScript sees `'background'` (the cover may be too late) | `FLAG_SECURE` on the whole wallet (`useAppScreenCaptureBlock()`, key `univault-app`): screenshots and recordings refused, the recents card blank | Off by default (evidence screenshots); Diagnostics → **Block screenshots and recents preview** turns it on (in memory, never saved, off after a restart) |
  | iOS      | On `'inactive'`, where the navy cover is already up                                                 | expo-screen-capture's block (at least recordings blank) plus the navy cover                                                                      | The navy cover; the Diagnostics switch as on Android                                                                                                     |

  The PIN screens keep their own block (`univault-pin`, wallet-pin.md §7); expo-screen-capture
  counts the keys, so closing a PIN screen never lifts the wallet-wide block. Release vs
  development is `screenCaptureBlockingEnabled()` = `!__DEV__`; the Diagnostics switch exists in
  development builds only (the screen is inline-gated and dropped from release bundles).

- **Lock screen:** the mark, "UniVault is locked", "Unlock to continue", **Unlock** (primary;
  biometric if on, else the PIN prompt) and **Use PIN** (only when biometric unlock is on). One
  automatic `authenticate()` when it appears after an app start or a return; after a cancel or
  failure it waits for the holder (no loops). The PIN lockout countdown shows on it. The
  navigator stays mounted (same screen and scroll position after unlock), hidden from
  accessibility (`importantForAccessibility="no-hide-descendants"`,
  `accessibilityElementsHidden`) and untouchable (`pointerEvents="none"`). Android back on it
  calls `BackHandler.exitApp()` (the app goes to the background). A deep link while locked
  navigates behind the lock screen and is shown after unlock.
- **`onLock(listener)`**: called on every lock with the reason (app-start, background, manual),
  so the credential vault closes and drops decrypted data, and screens drop theirs. `lastLockReason` is shown in Diagnostics (dev).

## 10. The state of the security data, Recovery and fresh installs

**Rule: a new PIN is never offered while wallet data exists.** Otherwise anyone who could make the
PIN verifier unreadable could set their own PIN in front of the holder's keys.

### 10.1 States

`readSecurityStatus()` (`src/onboarding/security-setup.ts`) combines the PIN verifier and the key
index:

| PIN verifier | Key index            | Status        | What the holder sees                    |
| ------------ | -------------------- | ------------- | --------------------------------------- |
| unavailable  | any                  | `unavailable` | "Unlock your phone and try again."      |
| any          | unavailable          | `unavailable` | the same                                |
| damaged      | any                  | `damaged`     | Recovery                                |
| any          | damaged              | `damaged`     | Recovery                                |
| none         | has keys             | `damaged`     | Recovery (the verifier is gone)         |
| none         | no keys              | `fresh`       | Onboarding, then a first PIN            |
| valid        | installation key     | `complete`    | Lock screen, then the tabs              |
| valid        | no keys              | `key-missing` | "Finish setting up": asks for the PIN   |
| valid        | credential keys only | `damaged`     | Recovery (the installation key is gone) |

`unavailable` wins over `damaged`: while one item cannot be read nothing is concluded. A damaged
verifier means Recovery even without keys (there is nothing to lose, and no second rule to get
wrong). The credential vault counts too: its files without a usable key, or vault data without a PIN
verifier or without holder keys, are `damaged`; a vault that cannot be read now is `unavailable`
([credential-vault.md](credential-vault.md) §6).

### 10.2 Damaged or only unavailable?

`readSecureItem()` (`src/security/secure-items.ts`):

1. Read. If it throws: wait 300 ms and **read once more**.
2. If it throws again: **probe the store**: write, read back and delete a test item with the same
   options. The probe fails → **unavailable**.
3. The probe works: read a last time (the phone may have been unlocked in between). It works → fine.
   It throws → **damaged**: the store is fine, only this item is not. Exception: iOS's "User
   interaction is not allowed" (phone locked) is always unavailable.

So the decision is a test of behaviour, not of error texts, which differ per platform and version.
Doubt ends in `unavailable`, where nothing is ever deleted. A value that is read but malformed is
damaged.

**What the platforms do** (expo-secure-store 58.0.3 source): iOS throws while the phone is locked and
returns null only for a missing item. Android does **not** throw for an item it can no longer
decrypt: it deletes it and returns null. A null is therefore not proof of a fresh wallet, which is
why a missing verifier with keys present counts as damage.

### 10.3 Recovery

`StartupProblem` replaces the **whole app** in the root layout (no navigator, no routes), so no deep
link gets past it. Damaged: the text, and one action, **Reset wallet** (destructive, ConfirmDialog).
No path keeps the keys with a new PIN. `resetWallet()` (`src/security/wallet-reset.ts`):

1. the probe must work, otherwise nothing happens ("Unlock your phone and try again");
2. forget the onboarding and privacy flags and the `installationId` (language, appearance and lock
   delay stay);
3. delete every vault file and the vault key;
4. delete every UniVault secure-store item: all holder keys (every possible index page), then the
   fixed names (verifier, attempts, biometric secret and flag);
5. save a new `installationId`; onboarding starts.

The `installationId` goes **first**: an interrupted reset is finished by the next start (10.4).
Anyone holding the unlocked phone can press Reset in this state; that destroys data, but never
discloses any, and credentials can be reissued.

Damage found while the app is open (setup completing; the lock screen finding no verifier) reads
everything again and lands on the same screen. After "Try again" succeeds the app is mounted anew and
**starts locked**.

### 10.4 Fresh-install detection

The iOS Keychain survives uninstalling an app. A random `installationId` (16 bytes, hex) in
AsyncStorage, which does not survive, marks the installation. `ensureInstallation()` runs at start-up
before anything is read from the secure store:

- present → nothing is wiped;
- **missing → new installation:** `resetWallet()`, then onboarding. Android "clear data" removes both
  stores, so there it finds nothing to delete;
- **cannot be read → unavailable:** a failed read is not a missing id; nothing is wiped;
- the secure store does not work now → unavailable; nothing is wiped and no id is created.

The id is not a secret, says nothing about the holder and is never sent anywhere.

**Consequence:** a wallet from before this change has no id and is wiped once, at its first start
with it.

## 11. Never

- Never offer a new PIN, or overwrite a key index, while wallet data exists or may exist.
- Never delete anything because a read failed: only a confirmed reset or a missing `installationId`
  deletes.
- Never give a secure-store item a name outside `SECURE_ITEMS` / the holder key items (it could never
  be wiped).
- Never use a bare `authenticateAsync()` (or any boolean) as proof of the holder.
- Never put the unlock secret anywhere but its authenticated item.
- Never log the secret or the PIN, put them in route params, AsyncStorage, an error or a result.
- Never offer the device passcode instead of the wallet PIN.
- Never let one of our prompts keep the wallet unlocked through a long absence: the exemption is
  min(delay, 30 s), and a dismissed prompt is a cancel, never a failed attempt.
- Never sign a key-binding JWT without an AuthProof (§12), never mint one outside `share-auth.ts`, never keep one
  after its share, and never accept the app unlock or an earlier check as the holder's consent to a disclosure.

## 12. Authorising each disclosure (Decision 048)

Before 3 Dec 2026 the consent screen called `authenticate()` and then `keys.sign()`: the check was a **boolean gate in the UI**. The key itself needed no check (it is readable whenever the phone is unlocked, holder-keys.md §4), so any path that reached `sign()`
(a bug, another screen, a changed UI) could sign a presentation.

**Now** the check is required where the key is used:

1. `authenticateForShare(request, { details })` (`src/security/share-auth.ts`) runs `authenticate()` with the text "Share N details with <verifier>" (en, si) for EVERY share: biometric first when it is on and strong, the PIN pad otherwise or after Cancel. No cache, no
   "recently authenticated" window; the app unlock is never accepted.
2. Success, and the request has not ended (5 s margin): `mintAuthProof()` makes an **AuthProof** `{ requestNonce, expiresAt = now + 30 s, used }` allowing one signature per credential query. Only `share-auth.ts` may import `mintAuthProof` (a test reads every file).
3. `sharePendingRequest(proof, …)` checks it first (refused: nothing read, built or sent) and ends it in `finally` (single use).
4. `keys.signKeyBinding(kid, data, proof)` signs only a kb+jwt input whose payload nonce equals the proof's, before `expiresAt`, with a signature left; it is checked **before** the private key is read. `sign()` and `signJwt()` refuse kb+jwt (`AUTH_REQUIRED`).

**Type and run time.** `AuthProof` is a class with a private constructor and a private member: `new AuthProof(…)` and an object literal do not type-check (`@ts-expect-error` in `test/share-auth.test.tsx` and `test/keys.test.ts`). At run time only proofs registered
when minted count (a `WeakMap`), so a copy, a prototype trick or a cast is `not-issued`.

**PIN, biometrics, edge cases:** the PIN pad is the shared `PinCheck` and counts wrong PINs in the same record as the unlock (§5); a changed biometric invalidates the item (Android: the secure store's per-use key is invalidated by a new enrolment and its read
returns null; iOS `.biometryCurrentSet`), biometric unlock is turned off, the PIN is asked with the reason, and the outcome screen offers Security settings to turn it on again. Cancel, lockout, the request ending during the check, a proof refused as the share
starts, or a long absence during the prompt (the app lock dismisses it as cancelled and forgets the request) all end on the consent or the "no request" screen with nothing built or sent. Results carry reason codes only.

### 12.1 Threat model

| Threat                                                                        | Before                             | Now                                                                                                                                         |
| ----------------------------------------------------------------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| **Bypass via the app unlock**: someone picks up an unlocked wallet and shares | Share asked `authenticate()` (UI)  | Every share needs its own check; the unlock never makes a proof (two shares → two prompts, tested)                                          |
| **A modified or buggy UI path** calls the signer without a check              | Possible: `sign()` signed anything | `sign()` / `signJwt()` refuse kb+jwt; `signKeyBinding()` requires a minted, unexpired, unused proof for that nonce (type + run time)        |
| **Replay of a proof** for another request or later                            | n/a                                | Bound to the request's nonce, 30 s, one signature per query, ended after the share                                                          |
| **A new fingerprint** added by someone with the phone's passcode              | Item invalidated (§4)              | Same; the share falls back to the PIN and says why                                                                                          |
| **Brute force of the PIN** at the share prompt                                | Same limits as unlock              | The SAME record as unlock (4 free, then 30 s … 1 h): sharing gives no extra guesses                                                         |
| **Code in the app's process** (rooted phone + injection, repackaged app)      | Reads the key, signs               | **Still possible (residual):** the key is readable while the phone is unlocked; Level 2 / hardware keys would close it (holder-keys.md §12) |
| **Shoulder surfing of the PIN**, biometrics enrolled before turning it on     | §8                                 | Unchanged (§8)                                                                                                                              |

Residual risks: rooted or compromised phones (above); the OS sheet's Cancel button is labelled by the OS, not "Use PIN"; a phone where Expo Go cannot keep a biometric item (iOS Expo Go) always uses the PIN.
