# Sprint 1 review (29 Nov 2026)

| Item       | Detail                                                                                                                         |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Date       | Sun 29 Nov 2026                                                                                                                |
| Supervisor | Dr. Rajitha Nawarathna                                                                                                         |
| Scope      | Sprint 1 (issuer side, [sprint-1.md](../dev-log/sprint-1.md)) and progress of Sprint 2 ([sprint-2.md](../dev-log/sprint-2.md)) |
| Result     | **Progress approved**                                                                                                          |

## Feedback

1. **Progress approved.**
2. **Design decisions are delegated to the author.** All decisions that were Draft or Proposed are Accepted
   ([decisions.md](../dev-log/decisions.md)); new ones are written as Accepted with their date.
3. **Complete development first** and bring the full project on **20 Dec 2026**.
4. **Viva preparation:** how existing solutions solve the problem, why UniVault is or is not special, and where others are better. Running notes:
   [comparison-notes.md](../thesis/comparison-notes.md).
5. **After 20 Dec:** two weeks for small fixes and the thesis.

No specific changes to the issuer portal were requested.

## Actions taken

The portal improvements are the author's own, from the Sprint 1 backlog and from using the portal.

| #   | Action                                                                                                                                                    | Status       | Where                                                                                                                                                                      |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | All Draft and Proposed decisions set to Accepted                                                                                                          | 29 Nov       | [decisions.md](../dev-log/decisions.md)                                                                                                                                    |
| 2   | Comparison notes kept with every decision, limitation and defect                                                                                          | Ongoing      | [comparison-notes.md](../thesis/comparison-notes.md)                                                                                                                       |
| 3   | **Holder records can be edited** (API): full validation, version check, audit of field names only                                                         | 30 Nov (1/2) | [holders-api.md](../api/holders-api.md) §2, [Decision 035](../dev-log/decisions.md#decision-035-holder-edits-version-in-the-request-audit-of-field-names-only)             |
| 4   | **Edit details in the portal**, conflict message, change history, prompt to reissue an active credential                                                  | 30 Nov (1/2) | [issuer-portal.md](../frontend/issuer-portal.md) §9.7                                                                                                                      |
| 5   | **Photograph of an employee** at registration and edit, reduced in the browser without metadata                                                           | 30 Nov (1/2) | [issuer-portal.md](../frontend/issuer-portal.md) §9.8                                                                                                                      |
| 6   | Evidence steps use the portal instead of the development command `db:holder:set`                                                                          | 30 Nov (1/2) | [s1-credentials-table-guide.md](../dev-log/evidence/s1-credentials-table-guide.md), [s2-portal-improvements-guide.md](../dev-log/evidence/s2-portal-improvements-guide.md) |
| 7   | **Issuer keys page** for administrators: list, published documents, rotation                                                                              | 30 Nov (2/2) | [issuer-portal.md](../frontend/issuer-portal.md) §14.1, [issuer-keys-api.md](../api/issuer-keys-api.md)                                                                    |
| 8   | **Staff page** for administrators (read-only)                                                                                                             | 30 Nov (2/2) | [issuer-portal.md](../frontend/issuer-portal.md) §14.2                                                                                                                     |
| 9   | **Defects sweep:** no placeholder pages or sprint wording, Sinhala dates, tab titles, photo in the reissue comparison, test waits; the rest with a reason | 30 Nov (2/2) | [issuer-portal.md](../frontend/issuer-portal.md) §14.3                                                                                                                     |
