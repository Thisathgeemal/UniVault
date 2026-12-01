# Evidence guide: portal actions and wallet notifications (S2 follow-up, 1 Dec 2026)

Revoke and reissue in the issuer portal reach the holder's wallet ([status-events-api.md](../../api/status-events-api.md), Decisions 034 and 036). Save each screenshot in this folder under the file
name given. Synthetic data only.

## Before you start

1. `npm install` is done in `backend/`, `crypto-core/` and `issuer-portal/`; `cd issuer-portal; npm run build:deps`; once `npx playwright install chromium`.
2. Steps 1 to 10 start everything themselves. For steps 11 to 18: `cd backend; npm run dev` and `cd issuer-portal; npm run dev`, seeded as in
   [s2-portal-improvements-guide.md](s2-portal-improvements-guide.md).

## Steps (tests and evidence script)

| #   | Step              | What to do and capture                                                                                                                 | File name                          |
| --- | ----------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| 1   | Backend tests     | `cd backend; npx vitest run --project fast test/status-notifications.test.ts test/status-events.test.ts`                               | `s2-portalnotif-backend.png`       |
| 2   | Portal tests      | `cd issuer-portal; npx vitest run test/credential-actions.test.tsx test/offer.test.tsx test/issuer-admin.test.tsx`                     | `s2-portalnotif-portal.png`        |
| 3   | End to end        | `cd issuer-portal; npm run test:e2e:delivery`: 3 passed                                                                                | `s2-portalnotif-e2e.png`           |
| 4   | Evidence script   | `powershell -ExecutionPolicy Bypass -File scripts/evidence/s2-portal-notifications.ps1`: PORTAL REVOKE -> EVENT                        | `s2-portalnotif-revoke-event.png`  |
| 5   | Reissue           | Same run: PORTAL REISSUE -> EVENT                                                                                                      | `s2-portalnotif-reissue-event.png` |
| 6   | Answers to staff  | Same run: STAFF RESPONSE HAS NO PRESENCE INFO, the bodies with and without a connected wallet                                          | `s2-portalnotif-no-presence.png`   |
| 7   | Counters          | Same run: STAFF COUNTERS ARE INDEPENDENT OF WALLET PRESENCE (same change with and without a wallet; officer 403) and SERVER LOG TOTALS | `s2-portalnotif-counters.png`      |
| 8   | Publisher failure | Same run: PUBLISHER FAILURE: 200, no event, the pull says revoked, the warn line without an id                                         | `s2-portalnotif-failure.png`       |
| 9   | Leak check        | Same run: LEAK CHECK and "All sections returned the expected results."                                                                 | `s2-portalnotif-leak.png`          |
| 10  | The channel       | `powershell -ExecutionPolicy Bypass -File scripts/evidence/s2-status-events.ps1` still passes                                          | `s2-portalnotif-channel.png`       |

## Steps (portal, and the wallet on a phone if it is set up)

| #   | Step                 | What to do and capture                                                                                   | File name                          |
| --- | -------------------- | -------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| 11  | Revoke, valid        | As admin revoke a valid credential: the toast "…immediately if it's open, or the next time it's opened." | `s2-portalnotif-toast-valid.png`   |
| 12  | Revoke, pending      | Revoke a credential awaiting the wallet: the toast "It was never added to a wallet…"                     | `s2-portalnotif-toast-pending.png` |
| 13  | Reissue              | Reissue: the note beside the new QR code                                                                 | `s2-portalnotif-offer-note.png`    |
| 14  | Server not reached   | Open the revoke dialog, stop the backend, confirm: the retry message, no toast                           | `s2-portalnotif-network.png`       |
| 15  | Notifications card   | As admin: Issuer keys, the card with only the two numbers; officer: no such page                         | `s2-portalnotif-card.png`          |
| 16  | Zero after a restart | Restart the backend, open Issuer keys again: zeros                                                       | `s2-portalnotif-card-zero.png`     |
| 17  | Sinhala              | Steps 11, 13 and 15 in Sinhala (for the native-speaker review)                                           | `s2-portalnotif-sinhala.png`       |
| 18  | Phone (optional)     | Wallet open on the detail of a credential; revoke it in the portal: portal and phone side by side        | `s2-portalnotif-phone.png`         |

## After the screenshots

Record the file names in the entry of 1 Dec of [sprint-2.md](../sprint-2.md).
