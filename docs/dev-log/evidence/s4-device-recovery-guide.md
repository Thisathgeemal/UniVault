# Evidence guide: lost-device recovery (S4, 13 Dec 2026)

This guide lists the screenshots for lost-device recovery (FR-WAL-04) and how to take each one. Background: Decisions 085–087,
[docs/security/device-recovery.md](../../security/device-recovery.md), [docs/api/recovery-cases-api.md](../../api/recovery-cases-api.md).

Save each screenshot in this folder under the file name given. Run everything in **PowerShell** on the development PC.

## Before you start

1. The backend is set up as for every evidence script: `cd backend; npm run db:seed; npm run keys:init` (once). Starting it applies
   migration 0029.
2. `$env:SEED_STAFF_PASSWORD` is set if the seed password is not the development default (never shown on screen).
3. Terminal **A** = the backend (`cd backend; npm run dev`), terminal **B** = commands. The issuer portal (http://localhost:5173) is
   only needed for 2 and 4 to read the credential's status; the case API is driven by the demo and by `Invoke-RestMethod`.
4. Never show a token, an offer code or QR content: the demo prints only lengths and 8-character id prefixes.
5. **`--base-url` must be the backend's `PUBLIC_BASE_URL`** (the wallet's DPoP proofs name it): with a LAN address in `.env` for a
   phone, run `npm run evidence:device-recovery -- --base-url http://<that address>:4000`, or start the backend with
   `$env:PUBLIC_BASE_URL='http://localhost:4000'` for the demo. Otherwise step 1 fails with `400 invalid_dpop_proof`.
6. UniVault Demo Bank's verifier must have the **Employment verification** template enabled (the seed does; re-enable it in the
   verifier portal's Templates page if it was switched off), or step 2 fails with `TEMPLATE_NOT_ENABLED`.

## Screenshots

| #   | File name                            | What to do                                                                                                                                                                                                                                                                                                                                                                                                       |
| --- | ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `s4-rec-demo-run.png`                | B (repo root): `npm run evidence:device-recovery`. The whole step table (steps 1–11, every row `OK`) and "Every step gave the expected result."                                                                                                                                                                                                                                                                |
| 2   | `s4-rec-case-opened.png`             | The same run, step 3: `officer opens case … (in_person_id_document)` → `201 opened`. Optionally the case as the API returns it: sign in as the officer (`$t = (Invoke-RestMethod -Method Post http://localhost:4000/api/v1/auth/login -ContentType application/json -Body '{"email":"officer@serendib-trading.example","password":"…","portal":"issuer"}').accessToken` — type the password off screen), then `Invoke-RestMethod http://localhost:4000/api/v1/recovery-cases?status=completed -Headers @{Authorization="Bearer $t"} \| ConvertTo-Json -Depth 4` (no name, no claim, no reference in the list) |
| 3   | `s4-rec-self-approval-refused.png`   | The same run, step 4: the officer's approval `403`, and the admin's approval of the case they opened themselves `403 SELF_APPROVAL_FORBIDDEN`                                                                                                                                                                                                                                                                 |
| 4   | `s4-rec-approved.png`                | The same run, step 5: `admin approves: 1 offer, replacement …, QR … chars (shown once)` → `200 approved`. Then the issuer portal (admin): the old credential's page shows **Revoked**, reason "The holder's device was reported lost (recovery case)"                                                                                                                                                          |
| 5   | `s4-rec-old-device-rejected.png`     | The same run, steps 6–8: the old phone `rejected credential_revoked`; the live channel `accepted 0, deactivated 1`; collecting the replacement with the old key `400 invalid_dpop_proof`. Optionally the verifier portal's result page of step 6 (bank-a verifier officer, Verification history): `credential_revoked`, holder binding "Not checked"                                                          |
| 6   | `s4-rec-new-device-accepted.png`     | The same run, steps 9–11: the new phone `issued` with a NEW key, the verifier `accepted`, the case `completed`                                                                                                                                                                                                                                                                                                 |
| 7   | `s4-rec-old-wallet-deactivated.png`  | **Phone.** Receive an Employment credential on the phone (issuer portal: new holder → credential → offer QR, scan it). In B, as above with `$t` of the officer: `Invoke-RestMethod -Method Post http://localhost:4000/api/v1/recovery-cases -Headers @{Authorization="Bearer $t"} -ContentType application/json -Body '{"credentialIds":["<id from the portal>"],"identityCheckMethod":"in_person_id_document","identityCheckReference":"HR-DESK 001"}'`, then approve it with the ADMIN's token (`…/recovery-cases/<case id>/approve`, `-Method Post`). Open the wallet (unlocked, online): the card shows **Deactivated** with the phone icon and the toast "… was revoked"; open it: "Deactivated — this device was reported lost …". Take it in English and in Sinhala (Settings → Language) |
| 8   | `s4-rec-audit-log.png`               | The demo's second table "Audit of case …": `case_opened`, `case_approved`, `keys_deactivated` (count 1), `credentials_revoked`, `offers_created`, `replacement_redeemed` (by `(wallet)`), `case_completed`. No reference, no name                                                                                                                                                                               |
| 9   | `s4-rec-design-doc.png`              | `docs/security/device-recovery.md` open in VS Code's Markdown preview at §2 (threat model) and §4 (the four deactivation layers)                                                                                                                                                                                                                                                                                 |
| 10  | `s4-rec-tests.png`                   | B: `cd backend; npx vitest run test/recovery-cases.test.ts` (all passed), then `cd ..; npm run test:security` — the SEC-RECOVERY-01 lines on L2 and L3 — and `npm run test:security-report` (docs/testing/security-test-report.md lists SEC-RECOVERY-01 PASS)                                                                                                                                                 |

## Notes

- Each demo run creates two synthetic employees (`RECDEMO-…`) and leaves them in the development database; `npm run db:seed` on a
  fresh database removes nothing of them (delete `backend/.data/univault` for a clean start).
- The demo exits with code 1 if any step gives an unexpected result; the table's last column says which.
