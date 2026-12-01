# Jira bug template (failed test cases)

For bugs found with [e2e-issuance-test-cases.md](e2e-issuance-test-cases.md) (and, with its own ids, [device-test-report.md](device-test-report.md)). One bug per problem; a second case that fails for the same reason is linked, not reported again.

## Before you paste anything

**Never put into Jira, a screenshot or an attachment:** access tokens, offer links or QR codes of real offers (they hold a one-time code), nonces, key or DPoP proofs, SD-JWTs, PINs, passwords, private keys, passphrases, `.env` files,
or data of real people. Synthetic seed data (`STC-…`, `KYC-REC-…`) is fine. Credential and request ids are fine. Cancel an offer before its picture is attached; crop notifications and other apps. Server logs: only the lines needed,
read before pasting. If a secret got in: delete the attachment **and** rotate or revoke what it was.

## Fields

| Field        | Content                                                                                                       |
| ------------ | ------------------------------------------------------------------------------------------------------------- |
| Issue type   | Bug                                                                                                           |
| Summary      | `[TC-E2E-NN] <short problem>`, e.g. `[TC-E2E-18] Revoked credential stays Valid until the wallet is reopened` |
| Severity     | Critical, Major, Minor or Cosmetic (below)                                                                    |
| Component    | Issuer portal, Backend, Wallet, or Crypto core (the one where it shows, if unsure)                            |
| Linked issue | The story or task of the feature                                                                              |
| Labels       | `e2e`, `sprint-2`                                                                                             |

## Severity

| Severity     | Definition                                                                                         | Example                                                                        |
| ------------ | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| **Critical** | Security or privacy is broken, a credential is lost or wrong, or the main flow cannot be completed | An expired or reused offer is accepted; personal data readable in the raw file |
| **Major**    | A requirement is not met; there is no reasonable workaround                                        | The portal never shows Accepted                                                |
| **Minor**    | Works with a workaround, or only in an unusual situation                                           | Check now needs a second tap                                                   |
| **Cosmetic** | Only appearance or wording                                                                         | A word cut off at the largest font                                             |

## Description (copy from here)

```
Test case: TC-E2E-NN <title>
Document: docs/testing/e2e-issuance-test-cases.md

Environment
- Phone / Android version:
- Wallet build info (About -> Copy build info):
- Backend commit:              (working tree clean? yes / no)
- Portal browser:
- Network: same Wi-Fi / flight mode / ...
- Date and time (Sri Lanka):

Preconditions and test data
- Holder reference (synthetic):
- Offer lifetime:

Steps
1.
2.
3.

Expected

Actual
- Exact text shown:
- Credential id / request reference (no token, code or link):
- State afterwards: portal status, wallet status, number of holder keys before / after

How often: always / x of y tries

Severity: Critical / Major / Minor / Cosmetic - why:

Evidence: s2-e2e-TC-E2E-NN.png (checked: no secret, no real person)

Possible cause (optional):
```

## Afterwards

1. Write the Jira key into the case and into section 10 of the test document.
2. When it is fixed: an automated test that fails without the fix, if it can be automated; name it in the bug.
3. Retest the case **on the fixed commit** and record date, build info and result; close the bug only then.
4. What needed investigation also goes to "Issues and resolutions" of the sprint log.
