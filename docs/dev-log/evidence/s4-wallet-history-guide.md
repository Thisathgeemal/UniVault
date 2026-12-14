# Evidence guide: wallet verification history (S5, 14 Dec 2026)

This guide lists the screenshots for the wallet's verification history v2 and how to take each one: every attempt recorded (shared,
declined, not sent), the verifier snapshot, the shared and withheld claim names, the holder's controls (delete, clear all, retention),
offline use and Sinhala. Background: Decision 090, [mobile-wallet.md](../../frontend/mobile-wallet.md) §31.4,
[docs/security/wallet-history.md](../../security/wallet-history.md).

Save each screenshot in this folder under the file name given. Run the PC commands in **PowerShell**.

## Before you start

1. Follow steps 1–8 of [s3-verification-request-guide.md](s3-verification-request-guide.md): backend on the LAN address with
   `db:seed` and `keys:init`, the verifier portal, the wallet with `EXPO_PUBLIC_API_BASE_URL`, Expo Go. Restart Metro with
   `npx expo start -c` so the wallet has the new words.
2. Logins (synthetic, **development only**): the bank's verifier staff (`verifier-officer@bank-a.example`, KYC verification enabled)
   and the bank's issuer staff. Never show a password.
3. The holder's wallet has a **KYC credential** of the bank (issuer portal → Credentials → issue → offer QR → scan with the wallet).
   KYC verification v2 has one optional claim (Nationality), which is what makes the "Not shared (optional)" list visible.
4. **Start with an empty History** for screenshot 8: Settings → History → **Clear all history** → **Clear all**. (Or take 8 first on a
   wallet that has never been asked.) An existing wallet that had shares before 14 Dec shows them migrated, with "Not recorded"
   fields; that is expected.
5. The wallet blocks screenshots in release builds only; take these in Expo Go. Times are shown in Sri Lanka time (+05:30). No screen
   shows a claim value, token or nonce; the QR codes may be shown (they have ended when the picture is published).

## Screenshots

Take them in this order: each attempt adds an entry the later shots use.

| #   | File name                              | What to do on the phone                                                                                                                                                                                      | What must be visible                                                                                                                                                                                                                                                                      |
| --- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `s4-hist-empty.png`                    | After step 4: open the **History** tab                                                                                                                                                                       | The empty state "No activity yet" with the sentence about who asked, names only, and "stays on this phone"; the **History settings** link                                                                                                                                                 |
| 2   | `s4-hist-detail-accepted.png`          | Portal: New verification → **KYC verification**. Wallet: Scan → the QR → Continue → turn **Nationality ON** → Share → PIN / fingerprint → "Accepted". History tab → tap the new entry                        | Title with the bank's name, **Accepted** badge; the verifier's legal name, domain and "Verified by UniVault"; the purpose; "KYC credential" and the issuer; time with "(+05:30)"; **Shared**: six claim names; Not shared (optional): "None: you shared every optional detail asked for." |
| 3   | `s4-hist-detail-optional-withheld.png` | A new KYC verification; Continue; leave **Nationality OFF**; Share; confirm. History → the new entry                                                                                                         | **Accepted**; **Shared**: five names; **Not shared (optional)**: "Nationality". No values anywhere                                                                                                                                                                                        |
| 4   | `s4-hist-declined.png`                 | A new KYC verification; Continue; **Decline**. History → the new entry                                                                                                                                       | Badge **Declined by you**; the verifier snapshot and purpose; the explanation that nothing was shared; no Shared / Not shared lists                                                                                                                                                       |
| 5   | `s4-hist-not-sent.png`                 | A new KYC verification; Continue; Share; **cancel** the fingerprint / PIN prompt; then press **Decline** (or Back). History → the new entry                                                                  | Badge **Not sent**; the reason "You cancelled the confirmation (fingerprint, face or PIN)."                                                                                                                                                                                               |
| 6   | `s4-hist-list.png`                     | History tab (scroll to the top)                                                                                                                                                                              | Day heading **Today**; four rows (Not sent, Declined by you, Accepted, Accepted) each with the verifier, the verified mark, "KYC credential · HH:MM" and its badge; the search box and the Result chips; "Your history stays on this phone…"                                              |
| 7   | `s4-hist-filter.png`                   | Tap the **Declined by you** chip, then type the first letters of the bank's name in the search box                                                                                                           | Only the declined row; the chip shows a tick. Then type "zzz": "No matching entries" with **Clear search and filters** (two shots side by side, or the second only)                                                                                                                       |
| 8   | `s4-hist-offline.png`                  | Turn on **aeroplane mode** (Wi-Fi off). Lock and unlock the wallet. Open History, then an entry                                                                                                              | The list and the entry open as before (the phone's aeroplane icon in the status bar); no spinner, nothing waits for the network                                                                                                                                                           |
| 9   | `s4-hist-retention.png`                | Aeroplane mode off. History → **History settings** (or Settings → History)                                                                                                                                   | "Keep history for" with 3 months, 6 months, **12 months** (selected by default), Keep forever; the hint "Older entries are deleted automatically each time you unlock the app."                                                                                                           |
| 10  | `s4-hist-clear-confirm.png`            | Same screen: **Clear all history**                                                                                                                                                                           | The in-app dialog "Clear all history?" with the message (credentials not affected, cannot be undone), Cancel and **Clear all** (red). Press **Cancel** so the entries stay for 11                                                                                                         |
| 11  | `s4-hist-sinhala.png`                  | Settings → Language → **සිංහල**. History tab, then one entry                                                                                                                                                  | The list and detail in Sinhala (day headings, badges, labels); the verifier's Sinhala name where the verifier has one. Switch back to English afterwards                                                                                                                                  |
| 12  | `s4-hist-tests.png`                    | PC, PowerShell: `cd wallet; npx jest test/history-record.test.ts test/history-vault.test.ts test/history-ui.test.tsx test/verification-request-ui.test.tsx test/share.test.ts`, then `npm run test:coverage` | All passed; the coverage summary (thresholds met). One shot or a collage of the two summaries                                                                                                                                                                                             |

Optional extra (no file name required): on an entry, **Delete entry** → the in-app confirm dialog → Delete: the toast and the list
without it. **View this credential** opens the credential's current contents; after removing the credential the button is gone.

## Notes for the captions

- **Every attempt, names only (Decision 090):** declined and not-sent attempts are recorded as well as shares; only claim NAMES are
  kept, and the vault refuses anything that looks like a value, token, key, e-mail, NIC or phone number.
- **Snapshot:** the verifier's name, legal name, domain and verified status are as they were at the time of the request.
- **Withheld optional claims** show selective disclosure after the fact (Decision 047).
- **Holder control and retention:** delete one entry, clear all, keep for 3 / 6 / 12 months (default 12) or forever; old entries are
  purged at every unlock. History never leaves the phone.
- **Not shown:** a session reference (the wallet does not know it yet; backlog). Sinhala texts are not reviewed yet.
- Not run on a phone when this guide was written (14 Dec 2026).
