# Evidence guide: credential reissuance for device recovery (S5, 15 Dec 2026)

This guide lists the screenshots for the Recovery cases workflow of the issuer portal (FR-WAL-04, Decision 093): queues, holder-first
case opening, the holder summary, corrections at approval, per-credential reissuance tracking, the timeline, the export and the end-to-end
proof. Background: [device-recovery.md](../../security/device-recovery.md) §11, [recovery-cases-api.md](../../api/recovery-cases-api.md),
[issuer-portal.md](../../frontend/issuer-portal.md) §15.

Save each screenshot in this folder under the file name given. Run everything in **PowerShell** on the development PC.

## Before you start

1. Chromium for Playwright is installed once: `cd issuer-portal; npx playwright install chromium`.
2. Nothing else needs to run: the e2e test starts its own throwaway backend (:4100, embedded database, random staff password) and
   portal (:5180), and stops them afterwards. Stop `npm run dev` of the issuer portal only if it uses port 5180.
3. Screens 1–8 and 10 come from the e2e run in screenshot mode (synthetic `REIS-…` employees). Never show a token, an offer code or
   QR content: the run saves no screenshot of the QR code, and the offer it used is spent.

## The run that takes most screenshots

```powershell
cd issuer-portal
$env:REISSUE_SCREENSHOTS = (Resolve-Path ..\docs\dev-log\evidence).Path
npx playwright test e2e/recovery.spec.ts --reporter=list
Remove-Item Env:REISSUE_SCREENSHOTS
```

The run writes `s4-reis-open-case-selection.png`, `s4-reis-no-device-note.png`, `s4-reis-holder-summary.png`,
`s4-reis-approve-update-details.png`, `s4-reis-waiting-holder.png`, `s4-reis-completed-new-key.png`, `s4-reis-timeline.png`,
`s4-reis-queues.png`, `s4-reis-export.png` (and `s4-reis-completed-360.png`, the case page at phone width, after a check that
nothing overflows). Without `REISSUE_SCREENSHOTS` the same test saves nothing.

## Screenshots

| #   | File name                               | What it shows / what to do                                                                                                                                                                                                                                                                                                                                                                                                                        |
| --- | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `s4-reis-queues.png`                    | (run) Recovery cases as the officer: the queue buttons with their counts (All, Awaiting approval, Waiting for holder, Completed, Cancelled or expired), the search box, the Holder column                                                                                                                                                                                                                                                         |
| 2   | `s4-reis-open-case-selection.png`       | (run) Open a recovery case: the chosen holder (reference, "ID number ending 0063"), the credential PRE-SELECTED, "1 credential selected", the identity check form                                                                                                                                                                                                                                                                                 |
| 3   | `s4-reis-no-device-note.png`            | (run) The note, verbatim: "UniVault cannot show which phone held a credential — each credential has its own key so holders can't be tracked. Select the credentials the holder says were on the lost phone."                                                                                                                                                                                                                                      |
| 4   | `s4-reis-holder-summary.png`            | (run) The case page's Holder card as the approving administrator: name, reference, ID number masked `•••• 0063` (the server sends the last four characters only)                                                                                                                                                                                                                                                                                  |
| 5   | `s4-reis-approve-update-details.png`    | (run) The administrator's Update details form (the holder form's fields, Employee ID read-only, Designation changed) with Approve disabled while the form is open                                                                                                                                                                                                                                                                                 |
| 6   | `s4-reis-waiting-holder.png`            | (run) After approval, Recovery cases → Waiting for holder: the case listed with the holder (the replacement not yet collected)                                                                                                                                                                                                                                                                                                                    |
| 7   | `s4-reis-completed-new-key.png`         | (run) The completed case: old credential Revoked ("The holder's device was reported lost"), the offer "Collected by the new wallet", the new credential Valid with its issue time, the **new key fingerprint** (8 characters) and "<old> is replaced by <new>"                                                                                                                                                                                    |
| 8   | `s4-reis-timeline.png`                  | (run) The timeline: opened, approved, keys switched off, revoked, offers made, **Details updated — Credential …: Designation** (a field NAME only), collected, completed, each with staff and time                                                                                                                                                                                                                                                |
| 9   | `s4-reis-old-rejected-new-accepted.png` | The e2e run checks this itself (old: `rejected` / `credential_revoked`; new: `accepted`); for a picture, run `npm run evidence:device-recovery` against `npm run dev` (see [s4-device-recovery-guide.md](s4-device-recovery-guide.md) "Before you start") and capture the table rows 6 ("verifier checks the OLD phone again → rejected credential_revoked") and 10 ("verifier checks the NEW phone → accepted")                                  |
| 10  | `s4-reis-export.png`                    | (run) The administrator's Export dialog (From / To, "The file has case ids, dates, statuses, counts … It has no holder details, claims or references."). Optionally also: against `npm run dev`, sign in as `admin@serendib-trading.example`, Recovery cases → Export → Download CSV, open the file in VS Code and capture the header row and a line (ids, times, codes, counts only); delete the file afterwards (raw exports are not committed) |
| 11  | `s4-reis-e2e.png`                       | The terminal of the run above (or `npx playwright test e2e/recovery.spec.ts --reporter=list` without screenshots): "1 passed". Optionally the whole issuer e2e suite: `npm run test:e2e`                                                                                                                                                                                                                                                          |

## Notes

- The run's throwaway database is deleted when it ends; nothing is left in `backend/.data`.
- The Sinhala texts of these screens are listed for review in [docs/i18n/review/issuer-portal-recovery-si.md](../../i18n/review/issuer-portal-recovery-si.md).
  For Sinhala screenshots, switch the language under Settings → Language (or the switcher on the sign-in page) in a manual run against `npm run dev`.
