# Evidence guide: verification history (S3)

What to do for each screenshot of the verifier portal's Verification history (Decision 045, [verifier-portal.md](../../frontend/verifier-portal.md) §6.5,
[verification-sessions-api.md](../../api/verification-sessions-api.md) §3.2–§3.3). Save each one in this folder under the file name given.

## Before you start

1. `cd backend; npm run db:seed` (it adds the **synthetic** history of Lanka Talent Bridge once: 30 finished verifications over the last 30 days, 10 by the admin and 20 by the officer, [seed-data/README.md](../../../backend/seed-data/README.md)), then
   `npm run dev`. A database seeded before 2 Dec 2026 gets them on this run; the dates are relative to the day it runs.
2. `cd verifier-portal; npm run dev` (http://localhost:5174). Logins (synthetic, development only): `admin@lanka-talent-bridge.example` and `officer@lanka-talent-bridge.example`; the password is the seed password (never show it).
3. Nothing in the history is a claim or a credential: there is nothing to blur. Never show the password or a token.

## Screenshots

| #   | File name                       | What to do                                                                   | What must be visible                                                                                                                                                                         |
| --- | ------------------------------- | ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `s3-vhist-list-admin.png`       | Admin: Verification history                                                  | The table: date and time with "(+05:30)", reference, template and version, credential type (some "(requested)"), result badges, **Started by**; "25 verifications shown More are available." |
| 2   | `s3-vhist-list-officer.png`     | Officer: Verification history                                                | Only the officer's verifications; no Started by column and no Started by filter                                                                                                              |
| 3   | `s3-vhist-filter-result.png`    | Admin: tick Rejected                                                         | Only "Rejected" badges; the address bar with `?result=rejected`                                                                                                                              |
| 4   | `s3-vhist-filter-date.png`      | Clear filters; From and To: a week of the last 30 days                       | Only verifications of those days; `from=…&to=…` in the address bar                                                                                                                           |
| 5   | `s3-vhist-search-reference.png` | Clear filters; type the first 4 characters of a reference shown in the table | That verification (and any other with the same start); the hint "At least 4 characters of the reference"                                                                                     |
| 6   | `s3-vhist-load-more.png`        | Clear filters; scroll down, **Load more**                                    | More than 25 rows; "That is all."                                                                                                                                                            |
| 7   | `s3-vhist-detail-timeline.png`  | Open an accepted verification                                                | "Reference …", the template, the Accepted badge, started and ended; **What happened** with every step; View result (with its tooltip "Available in the next release")                        |
| 8   | `s3-vhist-detail-rejected.png`  | Back; open a rejected one with the reason `credential_revoked`               | "Verification failed" and "The credential has been revoked by its issuer."                                                                                                                   |
| 9   | `s3-vhist-empty.png`            | Filters that match nothing (e.g. Cancelled and a day without one)            | "No verifications match these filters" with Clear filters                                                                                                                                    |
| 10  | `s3-vhist-mobile.png`           | DevTools device toolbar, 360 × 780                                           | Cards instead of the table, everything readable, no sideways scrolling                                                                                                                       |
| 11  | `s3-vhist-sinhala.png`          | Language: සිංහල                                                               | The page, the filters and the results in Sinhala                                                                                                                                             |
| 12  | `s3-vhist-network.png`          | DevTools Network, filter `history`; change a filter                          | The request `GET /api/v1/verifier/sessions/history?…` with `from` / `to` as `…T00:00:00.000+05:30`; its response with items, `nextCursor`, `serverTime` and **no claims**                    |
| 13  | `s3-vhist-tests.png`            | `cd verifier-portal; npm run test:coverage`                                  | All tests passed, coverage above the thresholds                                                                                                                                              |

The officer's view (2) is the scope rule at work: try opening the address of an admin's verification as the officer: "Verification not found".
