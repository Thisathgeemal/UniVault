# UniVault glossary: English → Sinhala (wallet and portals)

The fixed terms of the wallet's Sinhala text (Decision 092). Use the same Sinhala word for a term everywhere, in every screen, so
a holder learns it once. The Sinhala column is what `wallet/src/i18n/locales/si.ts` uses today; **every term still needs
native-speaker review**: if you change one, change it here first, then in every row of the review sheet that uses it (search the
Sinhala column), and say so in the reviewer comment.

Background: [review-guide.md](review-guide.md), [mobile-wallet.md](../frontend/mobile-wallet.md) §34.

| English                         | Sinhala (current)         | Notes                                                                                                                              |
| ------------------------------- | ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| credential                      | අක්තපත්‍රය                  | A digital card issued to the holder (employment, KYC). Not "certificate" (සහතිකය), which suggests a paper document. Plural: අක්තපත්‍ර |
| wallet                          | පසුම්බිය                     | The app on the phone that keeps credentials. "UniVault wallet" keeps the name in Latin letters                                     |
| issuer                          | නිකුත්කරු                     | The organisation that issues a credential (an employer, a bank)                                                                    |
| verifier                        | සත්‍යාපකයා                 | The organisation that checks a credential. Most screens avoid the noun and say "the organisation checking your credential"         |
| verify, verification            | සත්‍යාපනය කරන්න, සත්‍යාපනය   | Checking that a credential is genuine. Not "confirm" (තහවුරු කරන්න), which is used for the holder's own confirmation                  |
| holder                          | හිමිකරු                      | The person the credential belongs to                                                                                               |
| revoke, revoked                 | අවලංගු කරන්න, අවලංගු කළ      | Withdrawn by the issuer, final. A status word: must match the issuer portal's (`test/status.test.tsx` compares them)               |
| valid                           | වලංගුයි                     | Status word. Never "active"                                                                                                        |
| expired                         | කල් ඉකුත් වූ                  | Status word (date passed)                                                                                                          |
| replaced (superseded)           | ප්‍රතිස්ථාපනය කළ             | Status word: a newer credential replaced this one                                                                                  |
| consent                         | (no noun on screen)       | The consent screen says "ඔබ බෙදා ගන්නා දේ පරීක්ෂා කරන්න" (check what you share). If a noun is needed: එකඟතාව (suggested, not used yet) |
| share                           | බෙදා ගන්න                  | Sending selected details to a verifier. Not "send" (යවන්න) on the Share button                                                      |
| detail (a claim)                | විස්තරය                     | One item of a credential (name, date of birth). "Claim" is never shown to holders                                                  |
| selective disclosure            | (described, not named)    | Onboarding: "බෙදා ගන්නා දේ ඔබ තෝරයි" (you choose what you share). The technical term is never shown                                  |
| PIN                             | PIN                       | Kept in Latin letters (as on bank cards). "6-digit PIN" = ඉලක්කම් 6ක PIN                                                             |
| biometric, fingerprint, Face ID | ජෛවමිතික, ඇඟිලි සලකුණ, Face ID | Face ID and Touch ID are Apple's names: keep them in Latin letters                                                                 |
| unlock, lock                    | අගුළු හරින්න, අගුළු දමන්න        |                                                                                                                                    |
| recovery, recover               | ප්‍රතිසාධනය, ප්‍රතිසාධනය කරන්න | Getting credentials back after losing a phone. The recovery code "RQ-…" stays in Latin letters                                     |
| request (verification request)  | ඉල්ලීම                      |                                                                                                                                    |
| purpose                         | අරමුණ                      | Why a verifier asks (fixed texts per template)                                                                                     |
| history                         | ඉතිහාසය                    | The wallet's activity log                                                                                                          |
| scan (a QR code)                | ස්කෑන් කරන්න                 | QR stays in Latin letters                                                                                                          |
| offer (credential offer)        | පිරිනැමීම                    | What an issuer's QR code carries                                                                                                   |
| settings                        | සැකසුම්                     | Tab label: keep short. **si.ts also has සැකසීම් in a few sentences ("ආරක්ෂක සැකසීම්"): reviewer, please choose one**                    |
| privacy                         | රහස්‍යතාව                  | Used in 8 texts ("රහස්‍යතා විස්තර"); one text has පෞද්ගලිකත්වය: reviewer, please choose one                                              |
| organisation                    | ආයතනය                     | Employer, bank or other organisation                                                                                               |
| verified by UniVault            | UniVault විසින් තහවුරු කර ඇත   | A verifier vouched for by the platform                                                                                             |
| portal (issuer portal)          | ද්වාරය (නිකුත්කරු ද්වාරය)       | The staff website (portals only, Decision 094)                                                                                     |
| dashboard                       | උපකරණ පුවරුව                | Portals: the first page after sign-in                                                                                              |
| staff                           | කාර්ය මණ්ඩලය                | Portals: the organisation's people who use the portal                                                                              |
| sign in, sign out               | පිවිසෙන්න, ඉවත් වන්න           | Portals                                                                                                                            |
| profile (staff profile)         | පැතිකඩ                     | Portals: where a staff member's language is saved                                                                                  |
| recovery case                   | ප්‍රතිසාධන සිද්ධිය             | Issuer portal (Decision 093)                                                                                                       |
| alphabet (mixed alphabets)      | හෝඩිය                      | The name rule's message: "do not mix in look-alike letters from other alphabets" (Decision 094)                                    |

**Kept in Latin letters:** UniVault, PIN, QR, Face ID, Touch ID, Android, iOS, NIC numbers, recovery codes, version numbers, the
technical names in Diagnostics (development builds only).

**Numbers and dates:** Western digits (0–9); dates as "2026 නොවැම්බර් 30" and times as "12.00" (24-hour), built by the app
([mobile-wallet.md](../frontend/mobile-wallet.md) §34.3): do not type dates into the text.
