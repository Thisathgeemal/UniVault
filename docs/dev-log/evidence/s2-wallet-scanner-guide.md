# Evidence guide: QR scanner for credential offers (S2, 29 Nov 2026)

What to run, open and capture for the scanner
([docs/security/offer-scanning.md](../../security/offer-scanning.md)). Save each screenshot in this folder
under the file name given. Use the fake test codes. **Step 7 shows a real offer with a one-time code: cancel it
in the portal, or let it expire (5 minutes), before you save or share the screenshot.**

## Before you start

1. Phone and PC on the same Wi-Fi (profile Private). `ipconfig` → the PC's IPv4 address, e.g. 192.168.1.20.
2. `backend/.env`: `PUBLIC_BASE_URL=http://192.168.1.20:4000`; restart the backend.
3. `cd wallet; npm start` (PowerShell, **on mains power**), scan Metro's QR code with Expo Go.
4. `node scripts/evidence/s2-test-qr-codes.mjs http://192.168.1.20:4000`, then open
   `docs/dev-log/evidence/test-qr/index.html` on the PC.
5. To see the permission steps again: phone settings → Apps → Expo Go → Permissions → Camera.

## Steps

| #   | Step                   | What to do and capture                                                                                                                                  | File name                          |
| --- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| 1   | Tests                  | `cd wallet; npm run test:coverage`: "Tests: 1222 passed, 1222 total", "Test Suites: 32 passed", the "All files" row (99.43 / 97.02 / 99.29 / 99.92)     | `s2-scan-tests.png`                |
| 2   | Test cases             | `npx jest test/parse-offer.test.ts test/scan.test.tsx --verbose`: the list of cases                                                                     | `s2-scan-test-cases.png`           |
| 3   | Permission explanation | Scan tab, permission not asked yet: why the camera is needed, Continue                                                                                  | `s2-scan-permission-explain.png`   |
| 4   | System prompt          | Continue: the phone's own permission prompt                                                                                                             | `s2-scan-permission-prompt.png`    |
| 5   | Permission refused     | Refuse: "Try again"; refuse for good: "Open settings"                                                                                                   | `s2-scan-permission-denied.png`    |
| 6   | Permission given       | Allow: the viewfinder, the instruction, the torch button                                                                                                | `s2-scan-permission-granted.png`   |
| 7   | The portal's QR code   | Issuer portal: a wallet offer QR code being scanned by the phone (cancel the offer afterwards)                                                          | `s2-scan-portal-qr.png`            |
| 8   | Offer summary          | The LAN host in large text, the address, the credential type, the trust note                                                                            | `s2-scan-offer-summary.png`        |
| 9   | Continue               | Since the receive flow (same day) this opens the review: see [s2-wallet-receive-guide.md](s2-wallet-receive-guide.md). The placeholder no longer exists | `s2-scan-continue-placeholder.png` |
| 10  | Website refused        | `website` code: "This is not a credential offer"; no browser opens                                                                                      | `s2-scan-reject-website.png`       |
| 11  | Malformed refused      | `missing-grants` code: "incomplete or damaged"                                                                                                          | `s2-scan-reject-malformed.png`     |
| 12  | One-time code refused  | `tx-code` code                                                                                                                                          | `s2-scan-reject-txcode.png`        |
| 13  | Sign-in method refused | `authorization-code` code                                                                                                                               | `s2-scan-reject-authcode.png`      |
| 14  | Verification request   | `verification-request` code: "Coming soon"                                                                                                              | `s2-scan-verification-soon.png`    |
| 15  | Oversized text refused | On the phone copy a very long text (over 4,096 characters, e.g. a whole web article); Scan → Paste offer link → Paste → Check link: "too much data"     | `s2-scan-reject-oversize.png`      |
| 16  | Paste                  | Copy the `valid-offer` link to the phone, Paste, Check link: the summary and the toast "Copied link removed from the clipboard for your security."      | `s2-scan-paste.png`                |
| 17  | Torch                  | The torch on ("Turn off the torch")                                                                                                                     | `s2-scan-torch.png`                |
| 18  | Sinhala                | Language Sinhala: the scanner and the summary                                                                                                           | `s2-scan-sinhala.png`              |

## After the screenshots

Record the file names in the 29 Nov "QR scanner" entry of [sprint-2.md](../sprint-2.md), with the phone
model. If the wallet locks when the permission prompt opens, add an "Issues and resolutions" entry.
