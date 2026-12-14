# Evidence guide: the activity check in the verifier portal (S4 carry-over, 14 Dec 2026)

This guide lists the screenshots for the AI risk badges (the "Activity check" card, the history badge column and filter) and how to take
each one. Background: Decision 088, [verifier-portal.md](../../frontend/verifier-portal.md) §6.5 and §6.6.1,
[docs/ai/integration.md](../../ai/integration.md) §10.

Save each screenshot in this folder under the file name given. Run everything in **PowerShell** on the development PC.

## Before you start

1. **Seeded states (no AI service needed).** `cd backend; npm run db:seed` adds five synthetic activity checks to Lanka Talent Bridge's
   seeded history (`seed-data/verification-history.json`). A database seeded BEFORE 14 Dec has the sessions without them (the seed never
   changes a session that exists): reset it first (`npm run db:reset`, then `npm run db:seed` and `npm run keys:init`), or use the
   real states below only. Sign in to the verifier portal (http://localhost:5174) as `officer@lanka-talent-bridge.example`:

   | Seeded session (days ago) | Result   | Activity check                                                      |
   | ------------------------- | -------- | ------------------------------------------------------------------- |
   | `…029` (29)               | Accepted | Suspicious, 0.8123: `org_sessions_1h` + two holder reasons          |
   | `…030` (30)               | Accepted | Normal, 0.3012                                                      |
   | `…002` (2)                | Rejected | Normal, 0.2876 (credential revoked)                                 |
   | `…027` (27)               | Accepted | Not scored: timeout                                                 |
   | the others                | any      | none: "Not checked — activity checks were not enabled at the time." |

   (`…001`, the admin's, is Suspicious with two verifier-side reasons: sign in as `admin@lanka-talent-bridge.example` to see it.)

2. **Real states (the AI service running).** As in [s4-ai-integration-guide.md](s4-ai-integration-guide.md) "Before you start": the same
   `AI_SERVICE_TOKEN` in `ai-service/.env` and `backend/.env`, `AI_SERVICE_URL=http://127.0.0.1:5001`; terminal **A** =
   `cd ai-service; .\.venv\Scripts\waitress-serve.exe --host 127.0.0.1 --port 5001 wsgi:app`, terminal **B** = `cd backend; npm run dev`,
   terminal **C** = commands, terminal **D** = `cd verifier-portal; npm run dev`. Never show a token or an `.env` file.
   `npm run evidence:ai-integration` verifies as `verifier-officer@bank-a.example`: sign in to the portal as that account to see its
   results under **Verification history**.
3. Crop out nothing but the browser chrome: the card has no claim and no token. On an **accepted** result the shared details are below the
   card: seeded results are older than 24 hours (details deleted); a fresh one shows synthetic claims only (test credentials).

## Screenshots

| #   | File name                            | What to do                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| --- | ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `s4-badge-normal.png`                | **Phone:** with A, B and D running, start an Employment verification as `verifier-officer@bank-a.example`, scan with the wallet and share (docs/testing/e2e/employment-e2e-test-plan.md, E2E-EMP-01); open **View result**. The banner "Accepted", the five checks, then the neutral card: "Normal activity", "Score 0.xx · flagged above 0.64", "Model iforest-v1". (Without a phone: seeded `…030`.)                                                                                                                                                         |
| 2   | `s4-badge-suspicious.png`            | **Burst:** C: `npm run evidence:ai-integration -- --burst 80 --wave 20` (part 2 raises the organisation's session count). In the portal (`verifier-officer@bank-a.example`), **Verification history** → Activity **Suspicious**, open the newest, **View result**: the amber card "Unusual activity — review recommended", score line, reasons, under an unchanged green "Accepted". iforest-v1's capped session count may keep the burst `normal` (model-iforest-v1.md §8): then use seeded `…029` (officer of Lanka Talent Bridge) and say so in the caption |
| 3   | `s4-badge-not-scored.png`            | **Stop the AI service** (Ctrl+C in A). Start and answer a verification (phone, or C: `npm run evidence:ai-integration` part 3). Its result: grey "Activity check unavailable", "Reason: the activity service could not be reached" (or "… was paused after repeated failures" once the circuit opened), "The verification result above is unaffected." Restart A afterwards. (Without the AI: seeded `…027`, "did not answer in time")                                                                                                                         |
| 4   | `s4-badge-rejected-normal.png`       | A rejected result with a Normal card: the red "Rejected" banner and "What failed" first, the neutral card below the checks. Seeded `…002` (history → Result **Rejected** + Activity **Normal**). With A running, any rejected verification that scored normal works too (history → Result **Rejected** + Activity **Normal**)                                                                                                                                                                                                                                  |
| 5   | `s4-badge-explainer.png`             | On the suspicious result (2), click **What is this?**: the three paragraphs (statistical signal; can be wrong, never changes validity or the result; 0 to 1, higher = more unusual, not a probability or a percentage)                                                                                                                                                                                                                                                                                                                                         |
| 6   | `s4-badge-holder-reason-generic.png` | Seeded `…029`: **What was unusual** lists "Your organisation started unusually many verifications in the last hour" and ONE "Unusual usage pattern for this credential" for the two holder fields (`credential_distinct_verifiers_1h`, `credential_verifications_1h`): no count, no field name. Optional second half: DevTools → Network → the `result` request's `anomaly.reasons` (field names only) next to the card                                                                                                                                        |
| 7   | `s4-badge-history-filter.png`        | **Verification history** as `officer@lanka-talent-bridge.example`: Activity column (Unusual amber, Normal, Not checked, a dash), then Activity **Suspicious**: the URL `/history?activity=suspicious`, one row. A second shot after F5 (the filter kept) is optional                                                                                                                                                                                                                                                                                           |
| 8   | `s4-badge-sinhala.png`               | Language → සිංහල; the suspicious result (seeded `…029`): "අසාමාන්‍ය ක්‍රියාකාරකම් — සමාලෝචනය නිර්දේශිතයි", the score line, the reasons and the explainer in Sinhala. Caption: the Sinhala texts still need native-speaker review (verifier-portal.md §7)                                                                                                                                                                                                                                                                                                                |
| 9   | `s4-badge-tests.png`                 | C: `cd verifier-portal; npx vitest run test/activity-check.test.tsx test/anomaly-reason-texts.test.ts` (all passed), then `npm run test:coverage` (the `src/anomaly` line), then `npx playwright test e2e/activity-check.spec.ts` (3 passed); and `cd ..\backend; npx vitest run test/verification-history.test.ts` (the "activity check label and filter" block)                                                                                                                                                                                              |

## Notes for the captions

- **Advisory only (Decisions 069, 088):** in every screenshot the banner, the checks and the shared details are what they would be without
  the card; amber says "look again", red stays the colour of a rejection.
- **The score is not a probability:** two decimals with the threshold, never a percentage.
- **Holder privacy:** reasons about the holder (how often the credential was shown, to how many verifiers, from which network or app) are
  one generic sentence; the verifier never learns what the holder did elsewhere.
- **History:** the list carries the label only (`anomalyLabel`); the score and the reasons are on the result page.
