# End-to-end issuance checklist (one page)

[e2e-issuance-test-cases.md](e2e-issuance-test-cases.md): 51 cases. Number = TC-E2E-nn. ✓ pass, ✗ fail (Jira key next to it), B blocked; "auto" = run the named tests.

Phone: ______________ Build info ☐ Backend commit: __________ Date: ________ Keys: ____ Dashboard before: Issued ____ Awaiting ____

Before: reset (3.2) ☐ holders free (3.3) ☐ LAN address ☐ clocks ☐ fingerprint on ☐

| 01 – 21 positive, then 22 – 34 negative; 44 – 51 further | ✓   |                                                   | ✓      |
| -------------------------------------------------------- | --- | ------------------------------------------------- | ------ |
| **01** Employment offer: QR + countdown                  | ☐   | **27** malformed refused                          | ☐      |
| **02** KYC offer, Over 18 Yes                            | ☐   | **28** tx_code refused                            | ☐      |
| **03** under 18: No, ends 12 Oct 2027                    | ☐   | **29** authorization_code refused                 | ☐      |
| **04** portal QR → summary                               | ☐   | **30** openid4vp: coming soon                     | ☐      |
| **05** review: issuer, host, names only                  | ☐   | **31** offline: Accept off                        | ☐      |
| **06** accept with fingerprint, keys +1                  | ☐   | **32** both prompts cancelled, no key left        | ☐      |
| **07** values as in the portal, badges                   | ☐   | **33** flight mode after Accept: clear error      | ☐      |
| **08** portal: Accepted, Valid                           | ☐   | **34** revoke pending: portal text, wallet silent | ☐      |
| **09** Issued +1, Awaiting −1                            | ☐   | **35** stolen token refused                       | auto ☐ |
| **10** cancel sheet → PIN → added                        | ☐   | **36** proof key ≠ DPoP key refused               | auto ☐ |
| **11** Over 18 No in the wallet                          | ☐   | **37** tampered cnf refused                       | auto ☐ |
| **12** list in sections per issuer                       | ☐   | **38** tampered credential not stored             | auto ☐ |
| **13** detail as in the portal, Valid                    | ☐   | **39** KB-JWT negatives                           | auto ☐ |
| **14** two different wallet key ids                      | ☐   | **40** lost response → delivered again, once      | auto ☐ |
| **15** raw file: v alg id iv ct                          | ☐   | **41** tampered status refused                    | auto ☐ |
| **16** flight mode: list + detail + notice               | ☐   | **42** replayed status refused                    | auto ☐ |
| **17** date +2 → "May be out of date"                    | ☐   | **43** wrong holder key not subscribed            | auto ☐ |
| **18** live revoke, portal neutral                       | ☐   | **44** old QR after a new one: refused            | ☐      |
| **19** live reissue → Replaced, new one Valid            | ☐   | **45** two phones, one offer: one wins (or auto)  | ☐      |
| **20** closed → "since your last visit"                  | ☐   | **46** key rotated: old Valid, new kid            | ☐      |
| **21** Check now → just now                              | ☐   | **47** bank officer: employer data not found      | ☐      |
| **22** expired offer refused (TTL 60)                    | ☐   | **48** officer cannot revoke (UI + API 403)       | ☐      |
| **23** same QR again refused                             | ☐   | **49** new designation; old one Replaced          | ☐      |
| **24** cancelled offer refused                           | ☐   | **50** remove (auth), reissue, received           | ☐      |
| **25** revoked before Accept → refused                   | ☐   | **51** portrait: received and shown               | ☐      |
| **26** website: nothing opens                            | ☐   |                                                   |        |

After: TTL back to 300 ☐ QR photos deleted (TC-E2E-23, TC-E2E-45) ☐ date automatic ☐ flight mode off ☐ open credentials revoked ☐ results copied ☐
