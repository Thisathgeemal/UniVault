# Device test checklist (one page, A4 landscape)

All 111 cases of [device-test-report.md](device-test-report.md): area letter + number (D27 = TC-DEV-27). **A** Android, **i** iOS: ✓ pass, ✗ fail, B blocked. (≠) other result on iOS, see the report; – not in Expo Go: B.
A Start, build info and connection · B Onboarding and language · C PIN · D Biometric unlock · E Camera and scanning · F Receiving a credential · G Vault, keys and signatures · H App lock · I Offline · J Status and live updates · K Credential detail and removal · L Appearance and accessibility · M Screen capture · N Crypto benchmark

Phone: ________________ System: __________ Build info copied ☐ Date: ________ Copy the results into the report the same day.

| Check                                             | A   | i   | Check                                           | A   | i   | Check                                                | A   | i   |
| ------------------------------------------------- | --- | --- | ----------------------------------------------- | --- | --- | ---------------------------------------------------- | --- | --- |
| **A01** opens, no red screen (≠)                  | ☐   | ☐   | **E38** portal QR → summary                     | ☐   | ☐   | **H75** Back leaves, still locked                    | ☐   | –   |
| **A02** About values right; Copy build info       | ☐   | ☐   | **E39** valid-offer, several-types              | ☐   | ☐   | **H76** 10 s prompt stays, 40 s locked               | ☐   | ☐   |
| **A03** Diagnostics: Reachable                    | ☐   | ☐   | **E40** missing-grants refused                  | ☐   | ☐   | **H77** countdown on the lock screen                 | ☐   | ☐   |
| **A04** crypto-core check Pass                    | ☐   | ☐   | **E41** http-issuer refused                     | ☐   | ☐   | **H78** last lock reason                             | ☐   | ☐   |
| **B05** first screen in the phone’s language (≠)  | ☐   | ☐   | **E42** tx-code, authorization-code             | ☐   | ☐   | **I79** flight mode → banner                         | ☐   | ☐   |
| **B06** Sinhala at once, kept after a restart     | ☐   | ☐   | **E43** oversized refused                       | ☐   | ☐   | **I80** list, detail, photo work                     | ☐   | ☐   |
| **B07** Next / Back / swipe / Skip (≠)            | ☐   | ☐   | **E44** website: nothing opens                  | ☐   | ☐   | **I81** unlock works (≠)                             | ☐   | ☐   |
| **B08** button off until "I understand"           | ☐   | ☐   | **E45** openid4vp → coming soon                 | ☐   | ☐   | **I82** date +2 days → marker                        | ☐   | ☐   |
| **B09** restart before the PIN → PIN setup        | ☐   | ☐   | **E46** paste works, clipboard empty (≠)        | ☐   | ☐   | **I83** Continue off with the reason                 | ☐   | ☐   |
| **C10** create + confirm → PIN set                | ☐   | ☐   | **E47** opening the screen reads nothing        | ☐   | ☐   | **I84** LAN only: receiving works (≠)                | ☐   | ☐   |
| **C11** seven weak PINs refused                   | ☐   | ☐   | **F48** review: names, no values                | ☐   | ☐   | **I85** banner goes by itself                        | ☐   | ☐   |
| **C12** mismatch message; third → start again     | ☐   | ☐   | **F49** decline → nothing added                 | ☐   | ☐   | **J86** start: checked just now                      | ☐   | ☐   |
| **C13** wrong message, right unlocks              | ☐   | ☐   | **F50** cancel → review; authenticate (≠)       | ☐   | ☐   | **J87** live revoke: toast + badge, s                | ☐   | ☐   |
| **C14** note three times (ms)                     | ☐   | ☐   | **F51** credential added, Valid                 | ☐   | ☐   | **J88** View opens the detail                        | ☐   | ☐   |
| **C15** 2 left, 1 left                            | ☐   | ☐   | **F52** portal: Accepted                        | ☐   | ☐   | **J89** live reissue: Replaced + new one             | ☐   | ☐   |
| **C16** 30 s → 1 min → 5 min                      | ☐   | ☐   | **F53** KYC credential added                    | ☐   | ☐   | **J90** away → banner                                | ☐   | ☐   |
| **C17** lockout kept after a restart              | ☐   | ☐   | **F54** used code refused                       | ☐   | ☐   | **J91** not repeated                                 | ☐   | ☐   |
| **C18** screenshot shows dots only                | ☐   | ☐   | **F55** cancelled offer refused                 | ☐   | ☐   | **J92** locked: nothing shown                        | ☐   | ☐   |
| **D19** setup: Turn on                            | ☐   | –   | **F56** backend stopped → Try again             | ☐   | ☐   | **J93** Check now; server stopped                    | ☐   | ☐   |
| **D20** cancel → off, can go on                   | ☐   | –   | **F57** lock while adding                       | ☐   | ☐   | **J94** reconnects, toast comes                      | ☐   | ☐   |
| **D21** Settings: PIN, then sensor                | ☐   | –   | **F58** clock wrong → explained                 | ☐   | ☐   | **J95** History: newest first                        | ☐   | ☐   |
| **D22** sensor unlocks                            | ☐   | –   | **G59** vault self-test Pass, ms                | ☐   | ☐   | **K96** masked; Show / Hide                          | ☐   | ☐   |
| **D23** cancel → own PIN prompt                   | ☐   | –   | **G60** raw file: v alg id iv ct only           | ☐   | ☐   | **K97** hidden after tab / lock                      | ☐   | ☐   |
| **D24** no phone PIN/pattern button               | ☐   | –   | **G61** credentials there after a restart       | ☐   | ☐   | **K98** sections; only the ID copies                 | ☐   | ☐   |
| **D25** add a finger → PIN, switch off            | ☐   | –   | **G62** corrupt one → error card, rest works    | ☐   | ☐   | **K99** cancel keeps, PIN removes (≠)                | ☐   | ☐   |
| **D26** remove all → PIN                          | ☐   | –   | **G63** key self-test Pass, ms                  | ☐   | ☐   | **L100** dark; Automatic follows                     | ☐   | ☐   |
| **D27** nothing saved → explained (≠)             | ☐   | ☐   | **G64** keys +1 / −1                            | ☐   | ☐   | **L101** largest font: nothing cut off               | ☐   | ☐   |
| **D28** weak face → explained                     | ☐   | –   | **G65** same installation key                   | ☐   | ☐   | **L102** Sinhala everywhere, not cut                 | ☐   | ☐   |
| **D29** no hardware → explained                   | ☐   | –   | **G66** RS256 6 of 6, average ms                | ☐   | ☐   | **L103** cards, masked number read well (≠)          | ☐   | ☐   |
| **D30** iOS: "needs the full app", PIN works (≠)  | ☐   | ☐   | **H67** restart → locked                        | ☐   | ☐   | **L104** PIN digits never spoken back (≠)            | ☐   | ☐   |
| **D31** off only with the PIN                     | ☐   | –   | **H68** cancel → no loop                        | ☐   | ☐   | **L105** no shake / slide (≠)                        | ☐   | ☐   |
| **E32** explanation before the prompt (≠)         | ☐   | ☐   | **H69** Home and screen off → locked            | ☐   | ☐   | **M106** screenshot works                            | ☐   | ☐   |
| **E33** allow → viewfinder, not locked            | ☐   | ☐   | **H70** 10 s open, 40 s locked                  | ☐   | ☐   | **M107** switch on → blocked (≠)                     | ☐   | ☐   |
| **E34** deny → Try again (iOS: Open settings) (≠) | ☐   | ☐   | **H71** clock back → locked                     | ☐   | ☐   | **N108** 3 × 30 runs, none Failed (≠)                | ☐   | ☐   |
| **E35** deny again → Open settings (≠)            | ☐   | ☐   | **H72** shade / Control Centre → not locked (≠) | ☐   | ☐   | **N109** appendix A filled                           | ☐   | ☐   |
| **E36** settings → allow → works (≠)              | ☐   | ☐   | **H73** recents: cover only                     | ☐   | ☐   | **N110** scrypt 250–500 ms                           | ☐   | ☐   |
| **E37** torch; camera off on other tabs           | ☐   | ☐   | **H74** Lock now                                | ☐   | ☐   | **N111** no tools, http refused, capture blocked (≠) | ☐   | ☐   |

Afterwards: clock automatic ☐ flight mode off ☐ font and screen reader back ☐ offers cancelled ☐ benchmark flag removed ☐
