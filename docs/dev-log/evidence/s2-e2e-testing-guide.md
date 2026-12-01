# Evidence guide: end-to-end issuance tests (S2, prepared 1 Dec 2026)

What to capture for [e2e-issuance-test-cases.md](../../testing/e2e-issuance-test-cases.md) (51 cases).

## File names

`s2-e2e-TC-E2E-NN.png` in this folder, e.g. `s2-e2e-TC-E2E-18.png`. Second picture `…-2.png`, recording `….mp4`. Portal and phone in one picture where both matter (TC-E2E-08, TC-E2E-18, TC-E2E-19, TC-E2E-34).
Automated cases: the terminal with the named section or test.

## Rules

- Synthetic data only; "do not disturb" on; no PIN being typed.
- **A QR code of a real offer holds a one-time code:** no picture of it unless the offer has been used, cancelled or has expired. Delete the photo of TC-E2E-23 (and of TC-E2E-45, if one was taken) after that case; it is no evidence file.
- Development mode, so that screenshots work. Every failed case has a picture; passed cases at least those below.

## Pictures worth having

| Case      | What                                              |
| --------- | ------------------------------------------------- |
| TC-E2E-03 | Preview: limited to the 18th birthday, Over 18 No |
| TC-E2E-05 | The review with names and no values               |
| TC-E2E-07 | Credential added                                  |
| TC-E2E-08 | Portal: Accepted                                  |
| TC-E2E-09 | Dashboard before and after                        |
| TC-E2E-12 | The sections                                      |
| TC-E2E-14 | Technical details                                 |
| TC-E2E-15 | Ciphertext only                                   |
| TC-E2E-16 | Offline detail                                    |
| TC-E2E-18 | Toast and portal message                          |
| TC-E2E-19 | Replaced and the new credential                   |
| TC-E2E-20 | Since your last visit                             |
| TC-E2E-22 | Expired                                           |
| TC-E2E-23 | Already used                                      |
| TC-E2E-25 | Withdrawn offer and the wallet’s message          |
| TC-E2E-32 | Holder keys before and after                      |
| TC-E2E-33 | The message, the list and the holder keys         |
| TC-E2E-34 | Portal message, quiet wallet                      |
| TC-E2E-35 | Script section                                    |
| TC-E2E-39 | `demo:binding` sections                           |
| TC-E2E-44 | The message, and the new QR code still active     |
| TC-E2E-45 | Both phones side by side (or the test)            |
| TC-E2E-46 | Issuer keys, and both Issuer key IDs              |
| TC-E2E-47 | Credential not found                              |
| TC-E2E-48 | Revoke disabled, and 403 FORBIDDEN                |
| TC-E2E-49 | Comparison; old and new in the wallet             |
| TC-E2E-50 | Removed, then received again                      |
| TC-E2E-51 | The (non-personal) photo in the detail            |

## Afterwards

Fill sections 2, 9 and 10 of the test document; add an entry with the counts and Jira keys to [sprint-2.md](../sprint-2.md). Do not call anything "tested" that was Blocked or not run.
