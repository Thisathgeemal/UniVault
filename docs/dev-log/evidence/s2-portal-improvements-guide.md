# Evidence guide: issuer portal improvements (S2, 30 Nov 2026)

Part 1: editing a holder record and photographs ([issuer-portal.md](../../frontend/issuer-portal.md) §9.7 and §9.8,
[holders-api.md](../../api/holders-api.md)). Save each screenshot in this folder under the file name given. Synthetic data only; for the
photo use a drawing or a photo of an object, with a location in its properties if you can.

## Before you start

1. `cd backend; npm run db:migrate; npm run db:seed; npm run keys:init; npm run db:seed:demo`, then `npm run dev` (migration 0012 is applied).
2. `cd issuer-portal; npm run dev` → http://localhost:5173.
3. Sign in as the **officer** `officer@serendib-trading.example`; later a second browser window (private) as the **admin**.

## Steps (part 1)

| #   | Step                 | What to do and capture                                                                                                      | File name                         |
| --- | -------------------- | --------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| 1   | Backend tests        | `cd backend; npx vitest run --project fast test/holder-edit.test.ts`                                                        | `s2-portal1-backend-tests.png`    |
| 2   | Portal tests         | `cd issuer-portal; npx vitest run test/holders-edit.test.tsx test/portrait.test.tsx`                                        | `s2-portal1-portal-tests.png`     |
| 3   | End to end           | `cd issuer-portal; npm run test:e2e`: all passed, `holder-edit.spec.ts` with 3                                              | `s2-portal1-e2e.png`              |
| 4   | Edit form            | Holders → `STC-00003` → **Edit details**: filled in, Employee ID grey and not editable                                      | `s2-portal1-edit-form.png`        |
| 5   | Same validation      | Empty **Full name**, NIC `12` → Save changes: the summary and the two fields                                                | `s2-portal1-edit-errors.png`      |
| 6   | Unsaved changes      | Change something → Cancel: "Leave without saving?"                                                                          | `s2-portal1-edit-leave.png`       |
| 7   | Saved                | Designation "Senior HR Executive" → Save: the toast, **the notice about the active credential**, Change history             | `s2-portal1-edit-saved.png`       |
| 8   | Reissue              | **Reissue credential**: the reason is chosen, Designation is marked as changed                                              | `s2-portal1-reissue-diff.png`     |
| 9   | Replaced             | Confirm and reissue; then open the old credential: Replaced                                                                 | `s2-portal1-replaced.png`         |
| 10  | Conflict             | Two windows on **Edit details** of `STC-00001`: save in one, then in the other: the message with Reload                     | `s2-portal1-conflict.png`         |
| 11  | After Reload         | Reload: the other window's value is there                                                                                   | `s2-portal1-conflict-reload.png`  |
| 12  | Change history       | The record of step 10: both names, times in Sri Lanka's time                                                                | `s2-portal1-history.png`          |
| 13  | Names only           | Stop the backend, `npm run db:inspect` or a query: `select changed_fields, created_at from holder_change_events`: no values | `s2-portal1-audit-names.png`      |
| 14  | Photo                | Holders → Register holder → **Photograph**: choose a large photo: preview, size in KB                                       | `s2-portal1-photo-preview.png`    |
| 15  | Not an image         | Rename a text file to `.jpg` and choose it: "Choose a JPEG or PNG image."                                                   | `s2-portal1-photo-refused.png`    |
| 16  | Photo on the record  | Register; the photo is on the holder page                                                                                   | `s2-portal1-photo-record.png`     |
| 17  | Metadata gone        | Right-click the photo → Save image as; its properties have no location, camera or date (compare with the original's)        | `s2-portal1-photo-no-exif.png`    |
| 18  | Issue with the photo | Issue a credential for it: "Photograph on record" under what the holder chooses to share                                    | `s2-portal1-photo-preview-vc.png` |
| 19  | Sinhala              | Edit page and photo field in Sinhala                                                                                        | `s2-portal1-sinhala.png`          |

## Steps (part 2)

| #   | Step                 | What to do and capture                                                                                                  | File name                       |
| --- | -------------------- | ----------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| 20  | Tests                | `cd issuer-portal; npx vitest run test/issuer-admin.test.tsx test/defects.test.tsx`                                     | `s2-portal2-tests.png`          |
| 21  | End to end           | `npm run test:e2e`: `issuer-admin.spec.ts` with 3                                                                       | `s2-portal2-e2e.png`            |
| 22  | Keys                 | As admin: Issuer keys: one key, Active                                                                                  | `s2-portal2-keys.png`           |
| 23  | Confirmation         | Generate new key: the explanation (do not confirm yet)                                                                  | `s2-portal2-rotate-confirm.png` |
| 24  | Rotated              | Confirm: two rows, Active and Retired                                                                                   | `s2-portal2-rotated.png`        |
| 25  | Public key set       | The link "Public key set (JWKS)": two keys, only public members                                                         | `s2-portal2-jwks.png`           |
| 26  | Old credential       | A credential issued before step 24: still Valid in the wallet after "Check now"                                         | `s2-portal2-old-valid.png`      |
| 27  | Environment mode     | Backend with `ISSUER_KEY_SOURCE=env` (issuer-key-management.md §8, throwaway keys): Generate new key shows the guidance | `s2-portal2-env-409.png`        |
| 28  | Key unavailable      | Backend started without `ISSUER_KEY_PASSPHRASE` (development): Generate new key shows the message                       | `s2-portal2-503.png`            |
| 29  | Staff                | Staff page                                                                                                              | `s2-portal2-staff.png`          |
| 30  | Locked               | Five wrong passwords for the officer in a private window; reload Staff: "Locked until …"                                | `s2-portal2-staff-locked.png`   |
| 31  | Officer              | As officer: no Issuer keys and Staff in the menu; open `/staff`: Not permitted                                          | `s2-portal2-officer.png`        |
| 32  | Sinhala dates        | Dashboard and Staff in Sinhala in Chrome: Sinhala month names and relative times                                        | `s2-portal2-sinhala-dates.png`  |
| 33  | Photo in the reissue | Change an employee's photo, then reissue: both photos in the comparison                                                 | `s2-portal2-photo-diff.png`     |

## After the screenshots

Record the file names in the entry "issuer portal improvements", part 1 and part 2, of [sprint-2.md](../sprint-2.md).
