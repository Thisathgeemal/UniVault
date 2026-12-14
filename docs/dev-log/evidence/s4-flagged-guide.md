# Evidence guide: flagged activity in the verifier portal (S5, 14 Dec 2026)

This guide lists the screenshots for the activity score in the verification history, the event-level **Flagged activity** page and its
review workflow, and how to take each one. Background: Decision 089, [verifier-portal.md](../../frontend/verifier-portal.md) §6.5 and
§6.7, [verifier-api.md](../../api/verifier-api.md) §6b, [docs/ai/integration.md](../../ai/integration.md) §11.

Save each screenshot in this folder under the file name given. Run everything in **PowerShell** on the development PC.

## Before you start

1. **Seeded flags (no AI service needed).** The seed of 14 Dec adds flagged activity to Lanka Talent Bridge's history
   (`backend/seed-data/verification-history.json`, synthetic). A database seeded earlier lacks it (the seed never changes a session that
   exists): reset it first. Terminal **B**:

   ```powershell
   cd backend
   npm run db:reset
   npm run db:seed
   npm run keys:init
   npm run dev
   ```

   Terminal **D**: `cd verifier-portal; npm run dev` (http://localhost:5174). The seeded password is the development seed password
   (never show it).

2. **What the seed holds** (threshold 0.64, model `iforest-v1`):

   | Session (days ago, time) | Started by | Flagged event         | Score  | Review (latest)                                                     |
   | ------------------------ | ---------- | --------------------- | ------ | ------------------------------------------------------------------- |
   | `…001` (1)               | admin      | Verification accepted | 0.7342 | New                                                                 |
   | `…029` (29)              | officer    | Verification accepted | 0.8123 | Reviewed: legitimate (known busy period)                            |
   | `…031` (3, 22:10)        | officer    | Verification started  | 0.7118 | Reviewed: legitimate (staff testing)                                |
   | `…032` (3, 22:11)        | officer    | Verification started  | 0.7934 | New                                                                 |
   | `…033` (3, 22:12)        | officer    | Verification started  | 0.8562 | Reviewed: concern (suspected misuse), after a legitimate one (kept) |
   | `…034` (3, 22:13)        | admin      | Verification started  | 0.9027 | New                                                                 |
   | `…035` (3, 22:14)        | officer    | Verification started  | 0.9311 | New                                                                 |
   | `…036` (4, 14:22)        | officer    | Submission refused    | 0.8847 | New                                                                 |

   So the administrator (`admin@lanka-talent-bridge.example`) sees **8** flags, **5** New; the officer
   (`officer@lanka-talent-bridge.example`) sees **6**, **3** New. Every screenshot below that reviews a flag changes these numbers:
   take them in the order given, or reset the database again.

3. Crop out nothing but the browser chrome: the pages show no claim, token, network hint or staff id. Times are Asia/Colombo (+05:30).

## Screenshots

| #   | File name                    | What to do                                                                                                                                                                                                                                                                                                                                                            |
| --- | ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `s4-flag-history-score.png`  | Sign in as `officer@lanka-talent-bridge.example`. **Verification history**: the **Score** column next to Activity ("0.81" on `…029`, "0.30", "0.29", a dash on the unscored rows). Hover or Tab to "0.81": the tooltip "Flagged above 0.64" in the shot                                                                                                               |
| 2   | `s4-flag-history-sort.png`   | Same page: **Sort by** → **Highest score first**. The URL ends in `/history?sort=score`; rows 0.81, 0.30, 0.29, then the dashes. Press F5: the sort is kept (one shot, the address bar visible)                                                                                                                                                                       |
| 3   | `s4-flag-history-filter.png` | Keep the sort and set Activity → **Suspicious**: URL `/history?activity=suspicious&sort=score` (order of the parameters may differ), one row (`…029`, Unusual, 0.81). Shows that the badge column and filter of Decision 088 work unchanged with the sort                                                                                                             |
| 4   | `s4-flag-page-admin.png`     | Sign out; sign in as `admin@lanka-talent-bridge.example`. Menu **Flagged activity** (with its count): the scope sentence for administrators, the filters, 8 rows (time with +05:30, event in words, template, "0.93 (flagged above 0.64)", reasons in words, review state), "8 flags shown"                                                                           |
| 5   | `s4-flag-burst-events.png`   | Event type → **Verification started**: URL `/flagged?type=session_created`, the 5 rows of the burst three days ago between 22:10 and 22:14, reasons "Your organisation started unusually many verifications in the last hour" and the time-of-day reason                                                                                                              |
| 6   | `s4-flag-review.png`         | Clear filters; Review state → **New**. Open `…034` (0.90, Verification started; a click on the time or the row): the dialog with the amber **Suspicious** badge, facts, reasons, the advisory sentence, **Open the verification**, and the Review form. Choose **Concern** → category **Suspected misuse** (the list shows only concern categories); shot before Save |
| 7   | `s4-flag-reviewed-state.png` | Click **Save review**: the dialog shows "Reviewed: concern", by the administrator's name and the time, "Suspected misuse"; the row leaves the New list. Then clear the filter, open `…033`: "Reviewed: concern" with "(1 earlier review kept)" (the officer's legitimate review stays in the history)                                                                 |
| 8   | `s4-flag-officer-scope.png`  | Sign out; sign in as `officer@lanka-talent-bridge.example`. **Flagged activity**: the officer's scope sentence ("You see flags of the verifications you started…"), 6 rows: no `…001` and no `…034` (the administrator's sessions)                                                                                                                                    |
| 9   | `s4-flag-empty.png`          | As the officer, Event type → **Verification rejected**: "No flagged activity for these filters" with **Clear filters** (no rejected result of this organisation is flagged)                                                                                                                                                                                           |
| 10  | `s4-flag-nav-badge.png`      | The sidebar with **Flagged activity** and its pill (the officer's New count, 3 if nothing was reviewed as the officer yet). Optional: DevTools → Accessibility of the link: name "Flagged activity 3 new flags"                                                                                                                                                       |
| 11  | `s4-flag-tests.png`          | Terminal **C**: `cd backend; npx vitest run test/flagged-events.test.ts test/verification-history.test.ts` (all passed), then `cd ..\verifier-portal; npx vitest run test/flagged.test.tsx` (27 passed) and `npx playwright test e2e/flagged-activity.spec.ts` (3 passed). One shot or a collage of the three summaries                                               |

## Notes for the captions

- **Advisory only (Decisions 069, 088, 089):** a flag never changes a verification's result; amber is used for "Suspicious" only, review
  states are neutral.
- **Event level:** a burst of started sessions is flagged although no session has a result; refused submissions too. The review belongs
  to the event, not to the session.
- **Fixed choices, no free text:** decision Legitimate / Concern and a category from a fixed list; reviews are append-only (the latest
  counts, earlier ones are kept) and become labels for a later real-world false positive estimate and retraining (integration.md §11).
- **Scope:** administrators see the organisation; officers only the flags of verifications they started. No network hint and no
  credential activity count ever reaches the portal.
- The score is not a probability: two decimals with the threshold, never a percentage.
