# Evidence guide: wallet lost-phone recovery with a recovery request (S4, 14 Dec 2026)

This guide lists the screenshots for the holder's side of lost-device recovery (FR-WAL-04) and how to take each one, with ONE real
phone: a credential is issued to it, the phone is then treated as "lost" by clearing the wallet's data, and the same phone carries
on as the "new device". Background: Decision 091, [docs/security/device-recovery.md](../../security/device-recovery.md) §10,
[docs/api/recovery-requests-api.md](../../api/recovery-requests-api.md),
[docs/frontend/mobile-wallet.md](../../frontend/mobile-wallet.md) §33, [docs/frontend/issuer-portal.md](../../frontend/issuer-portal.md)
§15. The staff side without a phone is in [s4-device-recovery-guide.md](s4-device-recovery-guide.md).

Save each screenshot in this folder under the file name given. Run every command in **PowerShell** on the development PC.

## Before you start

1. **Backend.** `cd backend; npm run db:seed; npm run keys:init` (once), then `npm run dev`. Starting it applies migration 0031.
   The data key `recovery-mailbox` is made on first use outside production (never shown, never in `.env`).
2. **One address everywhere.** `PUBLIC_BASE_URL` in `backend/.env` must be the PC's LAN address (e.g. `http://192.168.1.20:4000`),
   and the wallet's `EXPO_PUBLIC_API_BASE_URL` the same address + `/api/v1`. Every mailbox call carries a proof that names this
   address (`htu`): with `localhost` on one side, creating the code fails with "UniVault could not be reached".
3. **Wallet.** `cd wallet; npm start` (restart Metro with `--clear` after changing the address), Expo Go on the phone.
4. **Issuer portal** (http://localhost:5173), **two browser profiles**: profile 1 = `officer@serendib-trading.example`, profile 2
   = `admin@serendib-trading.example` (seed password, `$env:SEED_STAFF_PASSWORD` if changed; never on screen).
5. Never show an offer QR on a screenshot that also shows a token or the browser's developer tools. The recovery code may be
   shown (it is public and expires); crop it in the published thesis figure if you prefer.

## The walkthrough

**A. Issue a credential to the phone (the "old" phone).** Portal (profile 1): a Serendib Trading holder → Issue → Employment →
Show wallet offer; scan it with the wallet. Optionally verify it once (verifier portal, Employment verification) so there is
history. Note the credential's id on its portal page (needed for E).

**B. "Lose" the phone.** Clear the wallet's data so nothing of the old wallet is left: Android Settings → Apps → Expo Go → Storage →
Clear storage (or uninstall and reinstall Expo Go), then open the wallet again from Metro. The old holder keys are gone with it, as
on a lost phone. (Expo Go shares its storage with every Expo Go project: clearing it removes those too.)

**C. Recover on the same phone (now the "new" phone)**: screenshots 1–3, 7, 8, 11. **D. Staff**: 4–6. **E. The old key**: 9, 10.

## Screenshots

| #   | File name                            | What to do                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| --- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | `s4-wrec-entry.png`                  | After B the wallet starts fresh. Onboarding: Language → Next → the Welcome screen with the text button **Restoring after losing a phone?** → "Lost your phone?" → **Continue**. Set up the wallet as usual (PIN). Second shot (later): Settings with the row **Recover credentials from a lost phone**                                                                                                                                                             |
| 2   | `s4-wrec-explain.png`                | After setup the recovery screen opens by itself once: "Get your credentials back", the four numbered steps, the privacy line ("The code holds no name or personal detail …") and **Create a recovery code**. Optional: airplane mode → the offline notice, the button disabled                                                                                                                                                                                     |
| 3   | `s4-wrec-code.png`                   | Tap **Create a recovery code** → PIN (or fingerprint) → "Your recovery code" `RQ-XXXX-XXXX` in large type, **Copy code**, the QR code, "The code works until …" and "No organisation has opened a case with your code yet. Pull down to check again."                                                                                                                                                                                                              |
| 4   | `s4-wrec-issuer-open-case.png`       | **Profile 1 (officer).** Sidebar **Recovery cases** → **Open case**: search the holder, tick the Employment credential, "How you checked who they are" = In person, with an ID document, "Your reference" e.g. `DESK-2026-0042`, "Recovery request code" = the code on the phone. Optional: one character wrong first → "This code has a typing mistake …" (the check character). **Open case** → the case page, "Waiting for approval", "RQ code ending … (open)" |
| 5   | `s4-wrec-four-eyes-blocked.png`      | In **profile 1** on that case: **Approve** disabled, "Only administrators can approve recovery cases." The seed has ONE admin per issuer, so show the opener rule on a SECOND case: in **profile 2 (admin)** open a case for another holder's credential (no code), then on its page **Approve** is disabled with "You opened this case, so another administrator must approve it (four-eyes rule)." Cancel the second case afterwards (Cancel case → confirm)     |
| 6   | `s4-wrec-issuer-approve.png`         | **Profile 2 (admin)** on the officer's case: **Approve** → "Approve this recovery case? The old phone's key is switched off at once …" → **Approve and switch off**. The page: "Approved", "Offers for the new wallet" with the QR code, "Shown once only …" and "They are also delivered to the holder's recovery request …". Blur the QR in the screenshot (a one-time offer code). Do NOT scan it: the phone collects the offer from its request                |
| 7   | `s4-wrec-waiting-approved.png`       | **Phone.** Pull down on the recovery screen: under "Your organisations" Serendib Trading with "Ready to restore" and **Restore 1 credential**. Optional earlier shot (before 6): the same row as "Waiting for approval". Leaving and re-opening the app also checks (on unlock / foreground; paused after failures: 30 s, doubling up to 15 min)                                                                                                                   |
| 8   | `s4-wrec-restored.png`               | Tap **Restore 1 credential** → ONE PIN (or fingerprint) → "Restored": "Employment credential (Serendib Trading) restored. Your old phone's key was switched off on 14 Dec 2026, 10:42." (your date and time) and **View credential**. Tap it: the credential with **Valid**                                                                                                                                                                                        |
| 9   | `s4-wrec-old-deactivated-notice.png` | The old wallet is gone after B, so show the old key's side with the demo: `npm run evidence:device-recovery` (repo root; `--base-url` = your `PUBLIC_BASE_URL`, see s4-device-recovery-guide.md "Before you start" 5). The rows "old device: live channel `accepted 0, deactivated 1`" (the old wallet is told "this device was reported lost") and "collecting the replacement with the old key → `400 invalid_dpop_proof`"                                       |
| 10  | `s4-wrec-verify-after.png`           | Verifier portal (`verifier-officer@bank-a.example`), new verification, Employment verification; scan with the phone → Share → the portal shows **Accepted**. Next to it the old key's presentation: the same demo run's row "old device presents → `rejected credential_revoked`" (verifiers see only "revoked", never "device lost"); or the test `SEC-RECOVERY-01` of `npm run test:security` (L2 and L3 lines)                                                  |
| 11  | `s4-wrec-history.png`                | **Phone.** History tab: the entry "Credential restored" with the badge "Restored" (Serendib Trading), then its detail page (organisation, credential type, time; no code, key or offer). Then Settings → Recover credentials from a lost phone → **Finish** (or after Finish: "This recovery request is finished." and **Create a new recovery code**)                                                                                                             |
| 12  | `s4-wrec-tests.png`                  | PC: `cd wallet; npx jest test/lost-phone-recovery.test.ts test/lost-phone-recovery-ui.test.tsx` (47 passed), `cd ..\backend; npx vitest run test/recovery-requests.test.ts test/recovery-cases.test.ts` (all passed), `cd ..\issuer-portal; npx vitest run test/recovery-cases.test.tsx` (13 passed)                                                                                                                                                               |

## Optional extra shots (not required)

- **Cancel:** create a new code, **Cancel recovery request** → the dialog → "This recovery request was cancelled. Its code no
  longer works." Opening a case with that code in the portal then gives "No open recovery request has this code …".
- **Expired:** start the backend with `$env:RECOVERY_REQUEST_TTL_HOURS='1'` (the minimum), create a code, come back after an
  hour and pull down → "This recovery request has expired." (remove the variable afterwards). The tests cover it without waiting.
- **Offline while waiting:** airplane mode, pull down → "Could not check for updates (last checked: …)". Nothing is lost.
- **With a second phone:** keep the old wallet on phone 1 and recover on phone 2; then 9 is phone 1's credential showing
  "Deactivated — this device was reported lost …" and 10 can show phone 1's presentation rejected directly.

## Notes for the captions

- **No account, no personal data:** the request is a public key, a code and times. Only the new wallet can read the answers: every
  poll is signed with a key that never leaves the phone (a DPoP-style proof), and the offers are stored encrypted on the server
  until collected.
- **The same issuance path:** the replacement is collected exactly as from a scanned QR code, verified before saving and bound to a
  new key of its own; the request key is deleted when the request ends.
- **Rogue staff:** one staff member cannot move a credential to another phone (four eyes); a code read over someone's shoulder
  does not help either, because the offers are readable only with the new phone's key (device-recovery.md §10.4).
- Backend logs (terminal of `npm run dev`) show request and case ids only, never the code, a key, a proof or an offer; the case page
  shows only the code's last four characters ("RQ code ending …").
