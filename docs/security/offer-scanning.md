# Scanning credential offers

**Sprint:** 2 · **Requirements:** FR-WAL-06, NFR-01, NFR-08 · **Decisions:** 011 (OpenID4VCI 1.0 offer),
021 (offer code never stored) · **Code:**
[`wallet/src/offers/`](../../wallet/src/offers/),
[`wallet/app/(tabs)/scan/`](<../../wallet/app/(tabs)/scan/>) · **Tests:** `wallet/test/parse-offer.test.ts`,
`scan.test.tsx`

Anyone can print a QR code. What the camera or the paste field delivers is **untrusted input** that may
also carry a **secret** (the one-time pre-authorised code). Both rules below follow from that.

## 1. One reader, nothing opened

- **Only `src/offers/parse-offer.ts` reads scanned or pasted text** (a test checks it). It never throws,
  and its result is either a checked offer or a reason code.
- **Scanned addresses are never opened or navigated to.** A QR code may point to a phishing page, start a
  phone call or trigger another app; the wallet has no reason to follow any of them. The scanned text is
  not even shown. The only network call is the one for `credential_offer_uri` (section 4).
- **The clipboard is never read automatically**, only when the holder taps Paste (section 5).

## 2. Classification

| Text starts with                                                                                               | Kind                   | What happens                                                      |
| -------------------------------------------------------------------------------------------------------------- | ---------------------- | ----------------------------------------------------------------- |
| `openid-credential-offer://`                                                                                   | `credential-offer`     | Parsed (section 3)                                                |
| `openid4vp://`, `openid://`, `openid-vc://`, `haip://`, `haip-vp://`, `eudi-openid4vp://`, `mdoc-openid4vp://` | `verification-request` | `parse-request.ts` (section 10); only `openid4vp://` is supported |
| Anything else: web links, text, Wi-Fi, `javascript:`, our own `univault://`                                    | `other`                | "This is not a credential offer"                                  |

## 3. Checks on an offer

| Check                                                                                                                            | Reason if it fails              |
| -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| The whole text is at most 4 KB (checked before anything else)                                                                    | `too-large`                     |
| Exactly one of `credential_offer` and `credential_offer_uri`; no parameter twice; valid encoding                                 | `malformed`                     |
| JSON with `credential_issuer`, `credential_configuration_ids` (1 to 10 non-empty texts), `grants` (zod; unknown members ignored) | `malformed`                     |
| Issuer address: https (rules below)                                                                                              | `insecure-issuer` / `malformed` |
| `grants` has the pre-authorised code grant; another grant only                                                                   | `unsupported-grant`             |
| A non-empty `pre-authorized_code`                                                                                                | `malformed`                     |
| No `tx_code`                                                                                                                     | `unsupported-tx-code`           |

**Addresses** (issuer and `credential_offer_uri`) are read by a strict pattern, not only by a URL parser:
`https://` or `http://`, a plain ASCII host or IP address, an optional port. So there is no user name or
password, no `@` trick, no backslash, no white space, no fragment, and no look-alike letters from other
alphabets. The issuer has no query either (OpenID4VCI 1.0 §12.2.1). **http is accepted only in
development builds and only for private addresses** (localhost, 10/8, 172.16/12, 192.168/16, 127/8,
169.254/16, IPv6 loopback, unique-local and link-local); `192.168.1.20.evil.example` is not one.

**Shown to the holder:** the host in large text, the full address below, the credential types. Unknown type
names are shown as they are, without invisible and direction-changing characters.

## 4. Offer by reference

`credential_offer_uri` is fetched with GET, no cookies, no cache:

| Limit              | Value                                                                                                                                           |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Address            | The rules of section 3; **never http in production**                                                                                            |
| Time               | 10 seconds for everything, body included                                                                                                        |
| Size               | 16 KB, declared or counted while reading; the rest is not read                                                                                  |
| Type               | `application/json` or `application/…+json`, status 200                                                                                          |
| Redirects          | **None.** `redirect: 'error'`, and a response from another origin is refused as well. Stricter than "not to other hosts": simpler to be sure of |
| Leaving or locking | The request is aborted and its result dropped                                                                                                   |

## 5. The secret

The pre-authorised code lets whoever has it collect the credential. It exists **only in memory**, in
`src/offers/pending-offer.ts`, between the scan and the receive flow:

- not in route params (the summary reads the store), AsyncStorage, the secure store, the vault, logs,
  errors, messages or anything shown;
- cleared on **every lock**, when the summary is left without Continue (Cancel, Back, another tab), when
  the receive flow takes it, and when the app is mounted anew;
- the paste field is cleared when used, on blur and on every lock; autocorrect, autofill and suggestions
  are off. It is a screen, not a dialog, so it stays below the lock screen.

- **Clipboard** (`src/offers/clipboard.ts`, which also copies a credential ID, or the build info in About, only on a tap on Copy): the Paste button reads it once. If that text, unedited, turns out
  to be a valid offer, the wallet reads it a second time and, if it still holds exactly that text, empties it
  and says "Copied link removed from the clipboard for your security." Text typed or inserted by the
  keyboard's own paste is never compared, so the clipboard is then neither read nor cleared.

A test uses a known code and searches logs, routes, storage, files and screens for it, as for the PIN.

## 6. Camera

- expo-camera's `CameraView`, QR codes only. No picture or video is taken; the app has no microphone
  permission (config plugin).
- **It runs only while** the Scan tab is focused, the app is active, the wallet is unlocked and no code has
  been read. Otherwise the view is not mounted at all.
- The first code stops it; the phone vibrates once. The same code reported again is ignored.
- The system's permission prompt runs as one of our own activities (`withAuthActivity`, at most 30 s): on
  Android it puts the app in the background for a moment, which must not lock the wallet. Opening the
  phone's settings is a real departure and locks as usual.

## 7. Limitations

- **No issuer trust list yet.** A valid offer from an unknown server cannot be told apart from a genuine
  one. The holder sees the host, the full address and "Only accept credentials from organisations you
  trust.", and decides. An issuer trust list is in the backlog (sprint-2.md).
- **A code photographed by somebody else** can be redeemed by them first: there is no `tx_code`
  (Decision 021). The 5-minute lifetime and single use limit it.
- **Clipboard:** a link inserted with the keyboard's own paste, or edited after Paste, stays in the
  clipboard. Clipboard histories and synchronised clipboards (some keyboards, other devices) may keep a copy
  that the wallet cannot remove. iOS may ask for permission when Paste is tapped, and once more for the
  check before clearing.
- **https to private addresses** is accepted in production (the offer is still checked).
- A QR code holds at most 2,953 bytes of text, so the 4 KB limit mostly concerns pasted text.
- JavaScript strings cannot be overwritten; clearing drops the references.

## 8. Testing with a phone

The offer's `credential_issuer` is built from the backend's `PUBLIC_BASE_URL`. On a phone `localhost` is
the phone, so in `backend/.env` set it to the PC's LAN address, e.g.
`PUBLIC_BASE_URL=http://192.168.1.20:4000`, and restart the backend (wallet README, "Scan the portal's QR
code"). Test codes: `node scripts/evidence/s2-test-qr-codes.mjs http://192.168.1.20:4000` writes PNG files
and `index.html` into `docs/dev-log/evidence/test-qr/` (git-ignored). **All codes in them are fake.**

## 9. After Continue

The receive flow ([mobile-wallet.md](../frontend/mobile-wallet.md) section 24) goes on with the same rules: every request
goes through `src/offers/safe-fetch.ts` (the URL rules of section 3, 10 s, a size limit, JSON (a JWT for the status client), no redirects, no
cookies; 16 KB, metadata 64 KB, the credential 256 KB), and what an issuer says is untrusted until checked
(`issuer-metadata.ts`). Endpoints on another origin are refused, so the code and the access token are only ever sent to
the address the holder saw. The code, the access token, the nonce and the proof are in one session in memory and are
dropped at its end: success, error, decline, leaving, lock. `network` problems before the code is used keep it for
"Try again" until the screen is left or the wallet locks. Names from metadata pass `displayText()`.

## 10. Verification requests

Read by `src/verifier/parse-request.ts` only (a test), with the limits of section 1: 4 KB, nothing opened, shown or logged.

- **By reference only.** A request in the code itself (`request`, `dcql_query`, `response_type` without `request_uri`) is refused: it would be unsigned, or signed by whoever made the code.
- **Only the prefix `verifier_attestation:`**; every other client identifier is refused (also one without a prefix).
- **The phone contacts nobody but its own platform.** A `request_uri` on another origin is refused before anything is sent: a code must not make a phone call home (tracking, RFC 9101 §11.2.2).
- `safeFetch()`: GET, `Accept` and answer `application/oauth-authz-req+jwt`, 10 s, 16 KB, no redirects, no cookies.
- What is in the answer counts only after the checks of [verifier-identity.md](verifier-identity.md) section 2; parameters of the code other than `client_id` and `request_uri` are ignored (OpenID4VP 1.0 §5.10.1).
- **In memory only** (`pending-request.ts`): nonce, state and addresses are never in route params, storage, the vault, logs or on the screen (`test/verification-request-ui.test.tsx` searches for them).
