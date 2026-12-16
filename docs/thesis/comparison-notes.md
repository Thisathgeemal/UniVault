# UniVault comparison notes (for the thesis and viva)

Running notes on how UniVault compares with existing digital identity solutions. Add a point whenever a design decision, limitation or interesting finding comes up during development. These notes feed the related-work, design-justification, evaluation and limitations sections of the thesis, and the viva questions the supervisor expects: how others solve the same problem, why UniVault is or isn't special, and where others are better.

Started 29 Nov 2026, covering Sprint 1 (16–26 Nov) and Sprint 2 so far (27–29 Nov).

**How to use this file**

- One entry per topic: what UniVault does, how others do it, where UniVault is stronger, where it is weaker, and the decision it links to.
- Anything about another system that is marked **(verify)** was written from general knowledge and must be checked against a primary source before it goes into the thesis.
- Sources are listed at the end. Add a source whenever you add a claim about another system.

---

## 1. Systems to compare against

| System                                              | What it is                                                                                           | Formats and protocols                                                                                         | Relevance                                                                           |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| EU Digital Identity Wallet (EUDI Wallet, eIDAS 2.0) | The EU's reference architecture and wallets for every member state                                   | SD-JWT VC and ISO/IEC 18013-5 mdoc; OpenID4VCI 1.0 for issuance, OpenID4VP 1.0 for presentation, HAIP profile | The closest model: UniVault follows the same standards for the remote (online) flow |
| Sri Lanka Unique Digital Identity (SL-UDI)          | Sri Lanka's national foundational digital ID, built on MOSIP, with biometrics and the "e-Locker" app | Centralised identity platform with biometric enrolment and authentication services                            | The most important local comparison: shows what UniVault adds or complements        |
| Microsoft Entra Verified ID                         | Enterprise verifiable credentials service                                                            | JWT-VC (W3C data model as JWT), did:web identifiers, Self-Issued OpenID Provider v2                           | Comparable for the employment-credential use case                                   |
| Apple Wallet / Google Wallet digital IDs            | Platform wallets holding government IDs and driving licences                                         | ISO/IEC 18013-5 mdoc (verify)                                                                                 | Comparable for device security and user experience                                  |
| Hyperledger Indy / Aries (AnonCreds)                | Blockchain-based self-sovereign identity stack                                                       | AnonCreds (zero-knowledge proof credentials), DIDs on a ledger (verify)                                       | Contrast for the non-blockchain choice and for unlinkability                        |

---

## 2. Comparison points so far

### 2.1 Credential format: SD-JWT VC with selective disclosure

- **UniVault:** Employment and KYC credentials as SD-JWT VC. Issuer signature RS256; every personal claim selectively disclosable; envelope claims (issuer, type, dates, credential ID) always visible. (Decisions 003, 006)
- **In the wallet:** before sharing anything, the holder sees the credential in two parts, read from the signed credential itself: "Always shown to verifiers" (every visible claim, including the bank's verification date) and "You choose what to share" (every disclosable claim). ID numbers are hidden until asked for and hidden again on leaving or locking. (Decisions 003, 028; 30 Nov)
- **Others:** the EUDI Wallet uses SD-JWT VC and mdoc. Microsoft Entra Verified ID lists JWT-VC as its credential format, which signs the whole credential, so selective disclosure is not part of that format. AnonCreds offers selective disclosure through zero-knowledge proofs (verify).
- **UniVault is stronger:** the line between always visible and chosen is shown to the holder, not only a technical property; same format as the EU framework, so it is standards-aligned and interoperable (NFR-06); selective disclosure meets the survey finding that 76.8% of respondents had been asked for more information than necessary.
- **UniVault is weaker:** claim names come from the issuer's unsigned metadata, so an issuer could name a claim misleadingly; no mdoc, so no proximity (offline Bluetooth/NFC) presentation; SD-JWT is less private than zero-knowledge credentials (see 2.6).

### 2.2 Issuance protocol: OpenID4VCI 1.0 with a pre-authorised offer

- **UniVault:** OpenID4VCI 1.0 (Final), pre-authorised code flow, offer shown as a QR code with a 5-minute lifetime. The wallet reads offers by value and by reference with one strict parser (size, time and address limits, no redirects), never opens a scanned link, and keeps the one-time code in memory only, cleared on every lock. The backend side is complete: metadata per organisation, single-use code, access token (300 s) and nonce, a key proof checked before signing; only hashes are stored. Every field name was checked against the 1.0 Final text. The wallet reviews the issuer's metadata with the holder, asks for authentication, proves a fresh key and **verifies the credential completely before saving it**; every failure deletes the new key. (Decisions 011, 021, 029, 030)
- **Others:** the EU framework references OpenID4VCI 1.0 Final and OpenID4VP 1.0 Final; the OpenID Foundation reports many jurisdictions selecting these specifications. Entra Verified ID historically used its own issuance protocol, with OpenID4VCI planned (verify the current status).
- **Token theft:** access tokens are DPoP-bound (RFC 9449) to the key made for the credential, with server nonces and replay detection, and the same key must sign the key proof, so a stolen token cannot put another key into a credential. The same-key rule is UniVault's own, stricter than RFC 9449 and OpenID4VCI. HAIP 1.0 Final section 4 requires DPoP support (confirmed in its text, 30 Nov 2026); UniVault meets that point, not the whole profile. (Decision 031)
- **Delivery:** the credential is signed at delivery, bound to the wallet's key (`cnf`), and never stored on the server. If the answer is lost, the same token and key get the same credential again (same ID, dates, claims and key, new salts), at most 3 deliveries; each re-delivery is recorded, and none happens after a revocation or reissue. Reason: reliability without signed personal data at rest. (Decision 032)
- **UniVault is stronger:** final, widely adopted standard; a lost response can be repeated without storing signed credentials; sender-constrained tokens with one key from redemption to credential; no proprietary protocol; scanned content treated as untrusted, with the issuer address shown before anything is accepted.
- **UniVault is weaker:** no transaction code (`tx_code`) as a second factor for the offer, because there is no SMS or email channel yet; OpenID4VCI and the EU profile support one. Only the pre-authorised code grant; offers that need a sign-in are refused with a plain message. No deferred or batch issuance, no signed metadata; a lost response is delivered again only while the access token lives (5 minutes, 3 deliveries) and the wallet asks again once, so staff must still reissue when that fails, because neither side keeps the token or a copy (the wallet says so in plain words); no notification endpoint, so the issuer cannot know that a response arrived; credential responses are protected by TLS only, response encryption (OpenID4VCI 1.0 section 10) is future work. The wallet accepts one credential per offer, two credential types and endpoints on the issuer's own origin only. Not tested for interoperability with another vendor's wallet or a conformance suite yet. The wallet cannot tell a legitimate issuer from a stranger's server (see 2.5).

### 2.3 Credential bound to the holder's wallet

- **UniVault:** the credential is signed only when the wallet redeems the offer, so the holder's public key is embedded in `cnf` and every credential is bound to a wallet key. (Decision 010)
- **Others:** holder binding through a key-binding JWT is the normal SD-JWT VC and EUDI approach.
- **In the library:** the signing function needs the holder's key and writes `cnf` itself; leaving the key out is an error. One check of holder keys for issuer, wallet and verifier. Presentations are proved with a key-binding JWT (RFC 9901: audience, nonce, time, hash of exactly what is shown), cross-checked with `@sd-jwt/core` in both directions and with the RFC's own example. Reason: a copied credential must be useless, and the rule must not depend on each caller. (Decisions 010, 027; 30 Nov)
- **UniVault is stronger:** binding is guaranteed by design: no credential exists without a wallet key, and pending credentials are never signed.
- **UniVault is weaker:** nothing beyond the standard here. The verifier that checks key-binding JWTs is Sprint 3; a live relay of the verifier's request is not covered by the key-binding JWT alone; the code has not been audited.

### 2.4 Holder keys: software keys in the secure store, one per credential

- **UniVault:** ES256 (P-256) keys generated with a vetted library and stored in the phone's secure store (Keystore/Keychain, this device only). An installation key plus one key per credential, so different credentials can't be linked through a shared key. No private-key export function. (Decisions 007, 027)
- **Others:** the EU framework expects keys protected by secure hardware and wallet attestation (verify the exact ARF/HAIP requirement). Apple and Google platform wallets use the device's secure hardware (verify).
- **UniVault is stronger:** per-credential keys for unlinkability; clear separation so private keys never leave one module.
- **UniVault is weaker:** two showings of the same credential use the same key; in Expo Go the keys are software keys protected by the secure store, not generated inside the security chip; hardware-backed, non-exportable keys need a development build (future work). No wallet attestation.

### 2.5 Issuer trust and key discovery: no blockchain, no DIDs

- **UniVault:** issuers publish public keys as a JWKS, keys identified by RFC 7638 thumbprints, found through `/.well-known/jwt-vc-issuer` for each organisation's own identifier, which is also `iss` and the OpenID4VCI issuer (Decision 029). Non-blockchain architecture (MPR design decision).
- **Others:** Entra Verified ID uses `did:web` (trust anchored in the organisation's web domain). Indy/Aries anchors issuer identifiers on a ledger (verify). The EUDI Wallet uses trust lists of registered issuers and verifiers.
- **UniVault is stronger:** simpler, faster, no ledger to run or pay for, standard web infrastructure.
- **UniVault is weaker:** no trust list or registry proving that an issuer is a legitimate organisation; trust in the issuer's domain and key is assumed. In the wallet, a valid offer from an unknown server cannot be told apart from a genuine one: the holder sees the issuer's host and address and a note to accept only from organisations they trust, and decides (issuer trust list in the backlog). A national trust list would be needed for real deployment.

### 2.6 Privacy: what can still be linked

- **UniVault:** selective disclosure; per-credential keys; the status check reveals no personal data; data minimisation in the schemas. (Decisions 004, 013, 027)
- **Others:** AnonCreds and BBS-style credentials can make repeated presentations of the same credential unlinkable (verify). The EUDI ecosystem uses batch issuance (several copies of a credential) to reduce linkability (verify).
- **UniVault is stronger:** privacy considered at every layer, and documented honestly; the privacy text shown to holders was checked against the implementation and corrected (Decision 028).
- **UniVault is weaker:** presenting the same SD-JWT credential twice is linkable (same signature and credential ID); no batch issuance yet.

### 2.7 Derived age claim: `age_over_18`

- **UniVault:** a derived `age_over_18` claim calculated by the server and recalculated at signing; under-18 KYC credentials expire on the 18th birthday and are then renewed. (Decision 005)
- **Others:** ISO mdoc defines `age_over_NN` attributes, and the EUDI PID includes age-over attributes (verify both).
- **UniVault is stronger:** proves age without revealing the date of birth (70.7% of survey respondents were willing to prove age this way); handles the 18th-birthday transition automatically.
- **UniVault is weaker:** only one threshold (18).
- **Value fixed at issuance (8 Dec 2026, E2E test):** the signed boolean is true or false _on the day of signing_. A credential issued before the 18th birthday stays `false` until reissued; UniVault caps its
  expiry at the 18th birthday (so a stale `false` cannot be presented after it: `credential_expired`) and the bank reissues with `true`. Between the birthday and the reissue the holder cannot prove their age.
  The end-to-end test proves the data minimisation at four points (consent, wallet history, result table, result API): the age verifier receives `{ age_over_18: true }` and no `date_of_birth`
  ([kyc-age-e2e-test-plan.md](../testing/e2e/kyc-age-e2e-test-plan.md) §1.1, §8). A minor answers truthfully (`false`) and is refused by the template's value rule (`claim_value_not_accepted`); the holder is told
  only "Not accepted" (Decision 049).
- **Approaches to age verification (comparison; all "Others" points unconfirmed):**

  | Approach                                                         | What the verifier learns                                                                   | Freshness of the answer                                                                 | Unlinkability                                          |
  | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------- | ------------------------------------------------------ |
  | **UniVault: SD-JWT VC with a derived boolean `age_over_18`**     | one boolean, plus what every SD-JWT reveals (issuer, credential type, validity, signature) | fixed at issuance; expiry capped at the 18th birthday, then reissue                     | none: the same credential is linkable across verifiers |
  | ISO/IEC 18013-5 mDL `age_over_NN` data elements (verify)         | one boolean per threshold asked for, chosen by the issuer from a set of NN values (verify) | fixed at issuance; mdoc validity periods are typically short (verify)                   | depends on batch issuance of mdocs (verify)            |
  | Zero-knowledge predicate proofs (e.g. AnonCreds / BBS+) (verify) | only "date of birth ≤ threshold", proven from a signed date of birth (verify)              | computed at presentation time against the current date, so no birthday problem (verify) | unlinkable presentations by design (verify)            |

  Future work for UniVault: predicate proofs (ZKP), more thresholds, or short-lived batch-issued age credentials (plan §8).

### 2.8 Revocation and status checking

- **UniVault:** a public per-credential status endpoint returning only valid, revoked, superseded or expired, with no reason or personal data; revoke and reissue with linked credentials and an append-only history. (Decisions 012, 013)
- **For wallets:** a batch request per issuer (up to 50 IDs, in the body of a POST so that no URL or log holds them) answered with a statement **signed by the issuer** (RS256, five minutes) with only an ID and a status each. The wallet accepts it only if the signature, the issuer, its own random nonce and exactly the requested IDs are right, so neither a proxy nor a tunnel can turn "revoked" into "valid", leave an ID out or repeat an older answer. Because the nonce proves freshness, a phone clock up to ten minutes wrong does not matter. A status answer cannot pass for a credential or the reverse, although one key signs both (explicit JWT types, tested both ways). IDs that do not exist, belong to another issuer or were never signed look the same. (Decision 033; 30 Nov)
- **Live notification:** while the wallet is open, the issuer tells it over a WebSocket that a credential changed, directly after the revocation or reissue is committed. To subscribe, the wallet proves the holder key of each credential, so neither a verifier who knows the ID nor a stranger can listen, and the server never says whether a credential exists. The message is only the credential's ID: it triggers a signed status request and decides nothing by itself. No push service of a third party is involved, so nobody else learns that a credential was revoked, and nothing appears on a lock screen. (Decision 034; 30 Nov)
- **No presence disclosure to issuers:** staff who revoke or reissue are never told whether the holder's wallet was open or received the message; the answer, the status history and the portal's words are the same either way, and a failing notification cannot change the action. Administrators see two totals only, events published and publish failures, which do not depend on any wallet. Delivery and connection totals were considered and left out because of an **inference attack**: at low traffic an administrator who reads the totals, revokes one credential and reads them again learns from the difference whether that holder's wallet was online, although no total names anybody; rounding or delaying only slows it down. Aggregation alone is therefore not anonymity; the numbers shown must be independent of what is to be protected. A push provider's receipts, or a chat-like "delivered" mark, would tell an employer when a person uses the wallet. Limit: whoever runs the server can still observe the connections. (Decision 036; 1 Dec)
- **Synchronisation in the wallet:** the open wallet checks by itself (start, return, reconnect) and follows live messages; one message for a live change, one banner for what happened while away, nothing told twice, and a local encrypted history. The status time is the issuer's signed time, an issuer's failure leaves the last status and its age, and a revoked credential can never become valid again in the wallet, whatever an answer says. Messages are never shown above the lock screen. The privacy text tells the holder that organisations are asked and what they can see. (Decisions 033, 034; 30 Nov)
- **In the wallet:** the holder sees the last known status with its age ("Checked 2 days ago"), and "Not checked yet" instead of a guess. Expiry is decided on the phone from the signed date, so an expired credential shows as Expired offline, even if the last check said valid. (Decisions 013, 028; 30 Nov)
- **Offline (NFR-03):** unlocking, listing and viewing make no network request (a test fails on any attempt); a status older than 24 hours, or never checked, is marked "May be out of date" while the badge keeps the last known state; Receiving is blocked only without any connection, not on a guess about internet access. **Privacy by design:** the connectivity library (NetInfo 12.0.1) by default asked a third-party server (`clients3.google.com/generate_204`) every minute on phones that do not report internet access themselves (iPhones), and every 5 seconds after a failure, so that server would have seen when the wallet was in use. Found in the no-network audit and disabled before the first use; a test runs the real library and fails if it asks anybody. (30 Nov)
- **Others:** the IETF Token Status List (used in the EU ecosystem) hides each credential among many in a shared bit list. Entra and older W3C systems used StatusList2021 (verify).
- **UniVault is stronger:** status answers for wallets are signed by the issuer and checked on the phone; the age of the status is always shown, so an old "valid" is not mistaken for a fresh one; simple, privacy-conscious response; full audit trail on the issuer side; reissue links old and new credentials.
- **UniVault is weaker:** on iPhones a network without internet is not recognised as offline (the price of asking nobody); offline, a revocation after the last check is not visible, and the expiry shown depends on the phone's clock (the verifier, Sprint 3, must check both itself); per-credential checks let the issuer see when a credential is being checked ("phone home"), and a wallet's batch request shows it which of its credentials are together in one wallet, so this is still not the herd privacy of a Token Status List, which is future work; an answer can be held back (the wallet then shows its last status with its age), and one made for a single request cannot be cached or shared as a status list can; the metadata parameter and the JWT type are UniVault's own; live notifications reach only an open wallet, because remote push does not work in Expo Go on Android since SDK 53 (Expo documentation, read on 30 Nov 2026) and is future work with a development build; they work within one server process until a message broker is added; the issuer sees when a wallet is open. a phone clock more than ten minutes wrong stops both checks and live messages (receiving a credential already needs it right to a minute); the local history of changes is lost if the wallet's index is damaged.

### 2.9 Issuer-side security

- **UniVault:** encrypted issuer keys loaded through one key store; start-up checks that each key matches its published key ID; production refuses to start with a weak passphrase; secret scanning in the repository; the offer's one-time code is kept only in the portal's memory and the server stores only hashes. (Decisions 014, 021)
- **Others:** Entra Verified ID keeps issuer keys in Azure Key Vault (a managed, hardware-backed key service).
- **Key rotation** is one action of the organisation's administrator: the new key signs from then on, retired keys stay published, so issued credentials stay valid; the portal never sees key material. (Decision 014; 30 Nov)
- **Holder records:** staff can correct a record; a change by somebody else in between is noticed (version), and the audit trail has who, when and which fields, never the old or new values (PDPA, data minimisation). An active credential with old details is pointed out and reissued on request, not automatically. Photos are reduced in the browser, and position, time and camera data are removed before anything is sent. (Decisions 012, 020, 035; 30 Nov)
- **UniVault is stronger:** careful handling at a small scale, with every rule tested.
- **UniVault is weaker:** an earlier value of a holder record cannot be shown or restored; the decrypted issuer key lives in server memory; a cloud key-management service or HSM would be needed in production.

### 2.10 Wallet authentication: PIN, biometrics and app lock

- **UniVault:**
  - 6-digit PIN stored as a salted scrypt verifier in the secure store, with increasing lockouts. (Decision 025)
  - Biometric unlock only through a secret the operating system releases after a strong biometric check, never a simple yes/no; the phone's own passcode cannot be used instead. (Decision 026)
  - Automatic lock on leaving the app, a privacy cover in the recent-apps view, and authentication before every disclosure (FR-WAL-07).
  - Damaged security data leads to a full reset, never a new PIN over existing keys.
- **Others:** banking apps and platform wallets use device biometrics with an app PIN fallback (verify specific examples before citing).
- **UniVault is stronger:** OS-enforced biometric release; documented threat model; a review found and fixed a lock bypass (an open prompt during a long absence).
- **UniVault is weaker, platform limits shared by most apps:**
  - any fingerprint enrolled on the phone can unlock the wallet (the app is warned of later enrolments only)
  - camera-based face unlock is excluded because it's weak (Class 2)
  - iPhone Face ID needs a development build

### 2.11 Device loss and recovery

- **UniVault:** keys are "this device only" and never in backups, so credentials can be opened on this phone only. Android builds exclude the whole wallet from backups and device transfers. Damaged or missing key data leads to a full reset, never to a new PIN over existing data. (Decisions 025, 027, 028) **A lost phone is recovered by each issuer (FR-WAL-04, Decisions 085–087, 13 Dec 2026):** the issuer checks the holder by its own process, an officer opens a recovery case, a different administrator approves it (four eyes); the approval revokes the old credentials (`device_lost`), deactivates the old holder keys (refused at issuance, by verification as `holder_key_deactivated` and by the live channel) and offers replacements with the same claims, which the new phone collects with new keys. Verifiers see only "revoked"; the old phone learns "this device was reported lost". ([device-recovery.md](../security/device-recovery.md)) **The new phone starts the recovery itself (Decision 091, 14 Dec 2026):** it makes a new key and a short request code (`RQ-XXXX-XXXX`, with a check character) and shows it with a QR code; staff type the code into the case, and at approval the replacement offers go into a mailbox only that key can read (every poll is signed with it, DPoP-style, no account). The holder restores with one PIN and sees the date the old phone's key was switched off. Codes expire, are never logged in full and are rate limited. (device-recovery.md §10)
- **Others:** some wallets offer cloud backup of credentials (verify examples); platform wallets tie IDs to the device and require re-provisioning (verify). The EUDI wallet ARF discusses re-issuance to a new wallet instance after loss, with the PID provider re-checking the user (verify); account-based wallets restore from the provider's cloud (verify). Four-eyes approval for re-issuance is not described in the public material we found (verify). A holder-started request bound to a key on the new phone, with no account, is not described either (verify).
- **UniVault is stronger:** no key and no readable credential leaves the phone.
- **UniVault is stronger (recovery):** a thief with the old phone is refused even where a status is stale (key deactivation), no single staff member can move an identity to a new phone, and the audit holds no personal data.
- **UniVault is weaker:** recovery depends on each issuer separately (one recovery per issuer) and on staff; no backup option and no self-service recovery (the request code still needs staff and an identity check at each issuer; one request per issuer); a person who sees the code on the screen could pass it to staff, but the offers stay readable only with the new phone's key (device-recovery.md §10.4). On iPhone, device backups may contain the encrypted vault files (unreadable without the key); excluding them needs a native module (future work).

### 2.12 Local fit: Sri Lanka, two languages, plain language

- **UniVault:** English and Sinhala from the first screen, plain-language onboarding for users with lower digital literacy (NFR-02, NFR-04), every colour pair checked for WCAG AA, and a privacy acknowledgement aligned with Sri Lanka's PDPA (NFR-08).
- **Others:** the EUDI Wallet and the platform wallets are not designed around Sinhala or Sri Lankan sector credentials.
- **UniVault is stronger:** designed for the local context and the survey findings.
- **UniVault is weaker:** Tamil is not yet supported; native-speaker review of the Sinhala text is still pending (package ready, §2.41).

### 2.13 Credential storage on the phone: encrypted vault

- **UniVault:** one AES-256-GCM file per credential and one encrypted index; random file names; a fresh random nonce per encryption; the file's id as associated data, so a swapped file cannot be opened; the key in the phone's secure store; every read refused while the wallet is locked, and decrypted data dropped on every lock. (Decision 028)
- **Others:** not compared yet (add only with a source).
- **UniVault is stronger:** platform cipher checked against published test vectors (with a self-test that runs them on the phone); an older index is refused (version counter in the secure store); a key is deleted only when the holder removes a credential, never because a file is missing; one damaged file costs one credential, not the wallet; nothing about issuer, holder or type in file names; tests search every file, log and error for plaintext.
- **UniVault is weaker:** the key is not bound to secure hardware and not wrapped with the PIN (a 6-digit PIN would add little against an extracted key); rollback protection covers the index, not every case (an old credential file put back after deleting the index reappears as "not checked", without its key); file count and sizes are visible on a rooted phone.

### 2.15 Verifying RS256 on the phone

- **UniVault:** issuers sign with RS256, holders with ES256. The phone verifies RS256 in pure JavaScript (no native RSA in Expo Go, no WebCrypto in Hermes) with the same verifier code as the backend; the wallet never stores a credential that did not pass it. (Decisions 007, 030)
- **Others:** not compared yet (add only with a source).
- **Measured, not assumed:** a benchmark runs the same operations, vectors and method on the phone and the PC, with targets tied to NFR-07; it is left out of normal bundles (checked on real exports). Finding on the PC: RS256 is not the expensive part of checking a credential with a photo (0.09 of 1.2 ms; without a JIT 0.16 of 52 ms); hashing and decoding the 40 KB photo is. Decoding each disclosure once and an own Base64URL decoder made the check 4 times faster (2 times without a JIT), with identical results. Whether that holds on a phone is to be measured. (Decision 030; 30 Nov)
- **UniVault is stronger:** one verifier for server and phone, tested against published vectors and OpenSSL; verification before saving covers signature, issuer, type, holder key, disclosures and dates.
- **UniVault is weaker:** the RSA library is not audited and slower than native code (0.09 ms on the development PC after the optimisation of 30 Nov, against 0.03 ms with OpenSSL; **cost on a phone: … ms, to be filled after the benchmark run**, mobile-crypto-performance.md (verify)); an ES256 issuer key would be verified natively on phones.

### 2.14 Relationship to SL-UDI

- **UniVault:** a holder-controlled wallet for sector credentials (employment, bank KYC), issued by organisations, with selective disclosure.
- **SL-UDI:** a national foundational identity on MOSIP with biometric enrolment, a unique ID number and the e-Locker app, owned by the Department for Registration of Persons. It is still being rolled out (pilot planned for the end of 2026).
- **How they relate:** complementary rather than competing. SL-UDI establishes who a person is; UniVault lets organisations issue verifiable attestations that the person controls and shares selectively. A future version could use SL-UDI to verify a holder before issuance, or treat the national registry as an issuer.
- **UniVault is weaker:** no government backing, legal recognition or national enrolment; adoption would depend on issuers and verifiers joining.

### 2.15 Organisations that issue and verify

- **What we do:** one organisation record with capabilities (issues, verifies); staff have a role per portal, one account and one lockout; tokens carry the portal as audience (Decision 037).
- **Why:** a bank issues KYC credentials and verifies employment. Two records would mean two accounts for one person, and one of them forgotten when they leave.
- **Strengths:** an organisation that only verifies cannot appear as an issuer (a database view, plus triggers); a token of one portal is useless in the other; a refused portal looks like a wrong password, also in the lockout count.
- **Limitations:** no trust registry: the operator enters organisations and capabilities, and nobody checks a verifier's website or description by software (the operator does, §2.16). No accreditation of what a verifier may ask for. Withdrawing the issuing capability is not designed yet.

### 2.16 Verifier identity: platform-vouched verifiers

- **What we do:** an operator verifies an organisation's name, legal name and website; the platform signs its metadata with the verifier's keys inside; the verifier signs its requests; the wallet shows a name only from a valid statement (Decision 039).
- **Why:** phishing with a QR code. A name that the asker chooses is worth nothing, and Sri Lanka has no register of verifiers or wallet trust framework to ask.
- **Strengths:** signed requests (OpenID4VP 1.0 §5) instead of display names; the badge goes by itself when the name, legal name or website changes; field-name-only audit; an unverified verifier can take part, with a warning; a broken identity is an error and never a name.
- **Limitations:** UniVault is the only trust anchor, without legal basis, published criteria or appeal; the platform key is trusted through TLS (not pinned); the platform learns which verifier a wallet asks about; own types for the metadata (requests use the standard `verifier_attestation`, 2.18); what a verifier may ask for is limited by the templates (2.17), not by its verification.
- **Others:** EU trust lists and relying-party certificates: states keep them, with a legal basis (verify; add a source before using).

### 2.17 What a verifier may ask for: built-in DCQL templates and purpose limitation

- **What we do:** verifiers choose one of three built-in, versioned templates (employment, KYC, age 18+); each claim has a stated reason; the template compiles to a DCQL query (OpenID4VP 1.0, section 6). An organisation uses only the templates its administrator enabled; none by default; every change is in an append-only history (Decision 040).
- **Why:** data minimisation and purpose limitation (PDPA, NFR-08). Selective disclosure alone does not stop a verifier from asking for everything.
- **Strengths:** over-collection is not possible through UniVault's backend; "over 18" is asked for without a date of birth; the purpose and the reasons can be shown to the holder; a template cannot quietly ask for more (a new id is needed); a test ties every claim to the schema files; the query is standard DCQL.
- **Limitations:** no custom templates; no approval per organisation or sector, and no check that data is used for the purpose; the wallet itself does not enforce templates yet (a verifier with its own software could ask for anything); accepted issuers are not part of the query; not conformant with HAIP 1.0 as a whole (no X.509, RS256 issuers); no current address in the KYC template.
- **Found:** an optional claim in DCQL is hardly optional for the holder: a wallet should return the first claim set it can satisfy, and claim sets are not meant as choices (section 6.4.1). So v1 has none.

### 2.18 Asking for a presentation: signed requests by reference

- **What we do:** OpenID4VP 1.0 across devices: a QR code with `client_id` and `request_uri`; a request object signed with the verifier's ES256 key; in its header a verifier attestation (§12) by the platform that binds that key, the one address for the answer and the verified profile; `direct_post`; 5 minutes (Decision 041).
- **Why:** nothing in a QR code can be believed; the request must prove who asks and where the data goes, without certificates that nobody here would issue.
- **Strengths:** standard prefix instead of an own mechanism; the wallet can check the verifier without asking anybody; the answer's address is attested; the nonce is in clear only inside the request and renewed with every fetch; no holder data in a session; addresses that cannot be guessed (256 bits) and are in no log.
- **Limitations:** answers are not encrypted beyond TLS (`direct_post.jwt` is future work); a relayed QR code (§14.2) is not detected; no `wallet_nonce`; three fetches where RFC 9101 prefers one; checking the answer is the next step.
- **HAIP 1.0 gaps:** `x509_hash` client identifiers and `x5c` (§5, §6.1.1), encrypted answers (§5, §5.1), same-device flow (§5.1), RS256 issuers (§7). Reason: no PKI for verifiers in the prototype, and Decision 007.
- **The wallet's side:** it trusts nothing in the QR code; it contacts only its own platform; a name is shown only after the platform's attestation, the verifier's signature, the audience, the times, the address of the answer and the query were checked; an unsupported query is refused as a whole, so nothing that is asked for stays hidden; matching looks at claim names only, and the request is in memory only.
- **Its limitations:** only UniVault's prefix, types and platform (no other wallet ecosystem's verifiers); it does not judge whether a claim is needed for the purpose; the platform learns of the fetch; declining tells the verifier nothing yet; not run on a phone.
- **Found:** a test that searches the log showed that the general "route not found" message quoted the path, and with it the secret part of an address that was mistyped.
- **Session lifecycle (Decision 042):** eight states changed only by one transition table with conditional updates (exactly one of two concurrent answers wins; final states are refused by a database trigger), expiry stored lazily, an append-only history with
  fixed codes only; the portal learns of changes by short polling with `?sinceVersion` (204 while unchanged), chosen over SSE and WebSockets for simplicity, proxies and a single stateless process. Limitation: up to one poll interval of delay; SSE future work.
  How other verifiers deliver results to their screens: (verify).
- **Found (first scan on a phone, 2 Dec):** a wallet without its own platform address showed every genuine request as "We can't confirm who is asking", blaming the organisation for a fault of the wallet's setup. Now the wallet says it cannot check the request, and every refusal carries a fixed code
  of the failed check, shown only in development builds (Sprint 3, Issue 4). Strength: fault-finding without logging anything of the request. Limitation: a release build still shows one generic message for every untrusted request, on purpose.

### 2.19 Checking a presentation and keeping the result

- **What we do:** `verifyPresentation()` checks every answer in the request that brings it: five checks (issuer signature, credential integrity, holder binding, revocation status, the template's policy), each with sub-checks and one fixed reason code; accepted
  only if all five passed, by one pure function and a database rule (Decisions 043, 044). A failed signature or integrity check leaves the policy unchecked (the claims are not trusted); any exception fails its check (fail closed).
- **What is kept:** the result as codes only; the template's claims of an ACCEPTED presentation for 24 hours by default (`VERIFICATION_RESULT_RETENTION_HOURS`), then deleted; nothing of a rejected one; each view of a result is recorded with claim names, not
  values. Over-disclosure (a claim the template did not ask for) is refused, not silently dropped.
- **Why:** data minimisation and storage limitation (PDPA) as the default, not a setting; the rules are also database constraints, so a future code path cannot keep a rejected presentation's attributes or call a partly checked one accepted.
- **Strengths:** replay into another session fails the nonce (tested end to end); the status is looked up inside the backend, so the issuer learns nothing of where and when its credentials are used; the wallet is told the same `200 {}` whatever the outcome;
  one checklist of reason codes for staff and logs; every rejected case in the tests asserts the other checks' statuses too.
- **Limitations:** (encryption at rest added later: §2.25); issuer trust is "any UniVault issuer" (no trust lists); per-credential status rather than a status list (Decision 013); the wallet cannot
  present yet (an evidence script acts as a wallet); no encrypted answers. Whether other verifiers keep disclosed attributes, and for how long: (verify).
- **Found:** the stored nonce is only a hash, but crypto-core compares nonces in clear. Resolved without storing it: the key-binding JWT's own nonce is passed as the expected one only when its hash matches, so the comparison still happens after the
  signature check.

### 2.20 Who may see past verifications

- **What we do:** a verifier organisation's administrators see all of its verification sessions and their history; officers only the ones they started (Decision 045). One condition on every endpoint; anything else looks like it does not exist (404). The
  history holds states, times, the template, the credential type and fixed reason codes, never a claim.
- **Why:** least privilege and PDPA purpose limitation: an officer needs their own verifications to do their work, and a verification's outcome is personal data of the holder.
- **Strengths:** one rule in one place, tested on every endpoint; administrators keep oversight; the history is paged by a keyset cursor (stable with equal times, indexed).
- **Limitations:** two roles only (no auditor role, no teams or branches); a running session cannot be handed to a colleague; sessions and their history are not deleted yet. How other verifier products limit staff access: (verify).

### 2.21 Telling the holder who asks and why: the review screen

- **What we do:** the first screen after a scan shows who asks (name, legal name, website host, verified / unverified, all from the platform's signed attestation), the purpose and the claim names; Continue or Decline (both screens). The purpose is not text from the
  verifier: the signed request names a template and version (`univault_purpose`), and the wallet shows reviewed words it ships itself, in English and Sinhala; an unknown one is "Purpose not provided" (Decision 046). Names that mix alphabets are refused when a profile
  is saved, and the wallet adds a caution line to any it is shown (verifier-identity.md §1.1). Nothing is sent before consent except fetching the request and the platform's keys; closing without a choice sends nothing.
- **Why:** informed consent (OpenID4VP 1.0 §15.3, PDPA purpose limitation) without letting the asker write the explanation; look-alike names are a known phishing trick.
- **Strengths:** no free text from a verifier on the decision screen; the purpose is covered by the verifier's signature; wording reviewed once for everybody and in both languages; a test ties the wallet's words to the templates; the network behaviour before consent is
  asserted by tests (exactly two GETs).
- **Limitations:** fixed purposes only (three templates); a verifier with its own software could pair a purpose with other claims (the holder still sees every claim); the name rule misses look-alikes within one alphabet and look-alike hosts; the Sinhala wording is
  not reviewed yet; not run on a phone.
- **Others:** in the EU framework a relying party is registered, and its registration states the intended use (purposes) and the data it intends to request, which a wallet can show and compare with a request (verify; ARF and the implementing acts on relying-party
  registration, add a source before using). UniVault's templates are a much smaller, built-in version of the same idea, without a registrar or a legal basis.

### 2.22 Optional claims: DCQL claim sets chosen by the holder

- **What we do:** a template marks each claim required or optional (at most 3 optional). The query lists one DCQL `claim_sets` entry per combination of optional claims, each with every required claim, the verifier's preferred (largest) first; templates without optional claims
  keep their exact query. The check accepts any listed set and nothing else (a missing required claim or one beyond the template fails). First use: KYC v2 with the nationality optional. In the wallet an optional claim is off until the holder turns it on, with its value shown only then, and the presentation is checked against the claim sets before it is signed (Decision 047, mobile-wallet.md §31.1).
- **Why:** data minimisation where a verifier can do without a claim, inside the standard query language instead of a UniVault-only mechanism.
- **Strengths:** standard DCQL; bounded (at most 8 sets); every claim already its own disclosure, so no change to issuance or issued credentials; no new failure reason needed (proved by a test over every combination); v1 queries byte for byte unchanged.
- **Limitations:** at most 3 optional claims; the verifier is not told why a claim was left out; a released template can only gain an optional claim through a new id; the wallet refuses claim sets that are not every combination (alternatives cannot be answered); not run on a phone yet; returning a later set because the holder turned an
  optional claim off is our reading of OpenID4VP 1.0 §6.4.1 ("SHOULD return the first option it can satisfy") (verify).
- **Others:** whether other wallets offer the holder a choice between claim sets, and how, is not checked (verify).

### 2.23 Authorising every disclosure: a fresh check, enforced where the key is used

- **What we do:** every Share asks for the biometric or the PIN again ("Share N details with <verifier>"); the check gives a single-use proof bound to the request's nonce for 30 s, and the wallet's key manager refuses to sign a key-binding JWT without it. The app unlock and
  earlier checks never count; wrong PINs share the unlock's attempt limits (Decision 048, wallet-authentication.md §12).
- **Why:** before, the check was a boolean in one screen while the signing key needed none; moving the rule to the only owner of the keys makes it hold for every code path.
- **Strengths:** per presentation, not per session; bound to the request (nonce) and short-lived; type-level and run-time checks; documented threat model.
- **Limitations:** not cryptographic: the keys stay readable while the phone is unlocked, because the live status channel signs with them unattended (Decision 034), so a rooted phone or repackaged app can still sign. Encrypting the keys under a per-share key, or
  hardware keys with per-use authentication, need a separate subscription key first (holder-keys.md §12). The OS sheet's Cancel is the "Use PIN" way (its label cannot be changed in Expo Go). Not run on a phone yet.
- **Others:** the EUDI Wallet Architecture and Reference Framework and the OpenID4VC High Assurance Interoperability Profile (HAIP) are understood to expect user authentication (and possibly a WSCA / secure element) before each presentation (verify); not checked against
  the texts.

### 2.24 Telling the holder the verifier's outcome

- **What we do:** the verifier's 200 answer to a presentation carries `univault_outcome`: `accepted` or `rejected`, never a reason (a UniVault extension parameter, Decision 049). The wallet shows "Accepted by …" or "Not accepted by … Contact the verifier if you think
  this is wrong."; without the parameter (another verifier) "Shared with …", meaning delivered.
- **Why:** the holder is the data subject and should know whether the disclosure they authorised was accepted; a reason per check would be an oracle for testing forged presentations, so it stays with the verifier's staff.
- **Strengths:** one bit, from the session state alone (a reason cannot leak into it); strict parsing in the wallet; works with verifiers that send nothing.
- **Limitations:** not standard: only UniVault's verifier sends it and only UniVault's wallet reads it; a rejected holder learns that, not why.
- **Others (all to verify):** OpenID4VP 1.0 §8.2 gives the response endpoint only `redirect_uri`, so a same-device verifier usually shows the outcome on its own web page after the redirect; in cross-device flows the outcome is normally shown on the verifier's
  screen, not in the wallet. The EUDI reference wallet and verifier are understood to follow this (the wallet shows that the data was sent). Wallets that keep a transaction log (EUDI ARF) record that a presentation happened, not whether it was accepted. Not checked
  against the texts or the apps.

### 2.25 Keeping the result safe: encrypted claims, bounded answers, a result page

- **What we do:** the claims kept for an accepted verification are encrypted at rest with AES-256-GCM (random IV per value, the session id as associated data) under a data key of the key store, which is itself encrypted with the key passphrase; they are decrypted only
  when an authorised staff member opens the result (Decision 050). A wallet's answer is bounded (size, queries, disclosures, JSON depth) and its check limited to 5 s, both failing closed (Decision 053). The verifier portal's result page shows the five checks with
  sub-checks and words for every reason code (English, Sinhala). The session id is treated as a label, not a secret (Decision 051); the 3-fetch rule's denial-of-service risk is accepted (Decision 052).
- **Why:** a database dump or backup should not show citizens' attributes (PDPA, security of processing); an unbounded answer is a denial-of-service lever on the verifier; staff need to see why a verification failed to act on it.
- **Strengths:** a value moved to another session or changed fails authentication and is shown as "unavailable" (audited), never as another person's data; the database refuses plaintext (a CHECK on the format); production refuses to start without the key; limits are
  checked before any signature; the reason words are tested against the backend's list, so a new code cannot reach staff without words.
- **Limitations:** protects data at rest only (a running backend with the passphrase can decrypt); the data key is rotated offline (`keys:rotate-data-key`, Decision 055: a short downtime); no KMS/HSM; the purge runs on reads, at start-up and hourly (Decision 054);
  the 5 s limit cannot stop work already started (its result is dropped); Sinhala texts not reviewed by a native speaker. How other verifiers protect stored presentation data, and whether they bound answers: (verify).
- **Found:** the response endpoint had no limits on queries, disclosures or nesting and no time limit (sprint-3.md Issue 7); fixed before release.

### 2.26 The verification engine: RFC 9901 in full, RS256 bound to the key, key windows, fresh status

- **What we do:** one engine (`verifyPresentation()`) does all ten steps of the verification story in five checks with 38 fixed reason codes. Issuer signatures are RS256 only, `crit` refused, the algorithm bound to the key type (Decision 056). A retired issuer key is trusted only for
  credentials issued while it was active; a compromised key (an operator command) is refused for everything and leaves the JWKS (Decision 058). Disclosures are processed as RFC 9901 §7.1 requires a verifier to, nested and array elements included, with a 16-character minimum
  salt and SD-JWT VC's never-disclosed envelope claims (Decision 059). A status must be live or at most 300 s old (Decision 057).
- **Why:** the verifier is where a forged or replayed credential must stop; the audit against the ten steps found gaps in five of them.
- **Strengths:** a negative matrix of more than 50 attacks and edge cases, each asserting the exact check, sub-check and reason and the other four checks' statuses; an independent implementation (`@meeco/sd-jwt`) issues credentials (nested, arrays, decoys) that UniVault
  verifies, and judges the same tampered presentations the same way (no disagreement); mutation testing of the engine (Stryker); a benchmark (median under 3 ms per verification on a laptop, without the database).
- **Limitations:** RS256, not the ES256 of the OpenID4VC High Assurance Interoperability Profile (HAIP; future work); no lower bound on a key's window (a thief chooses `iat`, so only the compromise mark helps after a theft, and only from the moment it is set); the
  freshness rule is untested in production because UniVault's own lookup is always live; salt length is no measure of entropy (Meeco's default salts, 16 characters from `Math.random()`, pass). Whether other wallets' verifiers process nested disclosures and status freshness the same way:
  (verify).
- **Found:** a duplicate digest in `_sd` made crypto-core's `verifySdJwt()` throw (sprint-3.md Issue 8); fixed.

### 2.27 Status freshness and the status evidence kept by the verifier

- **What we do:** every status, from any source, must be at most the limit old: the platform's `STATUS_MAX_AGE_SECONDS` (300 s) or a template's stricter `maxStatusAgeSeconds` (KYC: 60 s), never looser (Decision 060). A lookup error, a 2 s timeout, an unusable
  answer or a status dated more than 60 s ahead is `status_unavailable`; no record is `credential_status_unknown`; **no soft-fail mode** exists. Each result stores the status seen at the time of verification: result, source, when it was checked, its age and the limit
  applied; the verifier portal shows "Status checked at 10:00 am (+05:30) (live), must be no older than 60 seconds" (Decision 061, migration 0023).
- **Why:** a status is a fact at a time, so accepting one needs an upper bound on its age; a check that fails open can be switched off by whoever blocks it; and a verifier that relies on a credential should be able to show what it relied on (accountability; PDPA No.
  9 of 2022).
- **Strengths:** the rules are tested at each boundary (exactly the limit passes, one second more fails) and with 90 failure cases that must never pass; the evidence holds no credential id and not the issuer's status time (both would let a verifier link sessions of
  one holder); the status lookup leaves no record the issuer can see (tested table by table); a past result never changes when the credential is revoked later.
- **Limitations:** availability is the price of failing closed (a status outage stops verifications); UniVault's own lookup is live, so the age limit only matters for caches or signed lists, which UniVault does not have yet; a per-template limit is code, not a
  verifier's own setting (deliberately); the evidence is as trustworthy as the backend's clock.
- **Others (verify):** the IETF Token Status List draft gives a status list token an expiry (`exp`) and a time to live (`ttl`) that tell a verifier how long it may cache the list before fetching it again (verify the claim names and semantics in the current draft). The
  EUDI Architecture and Reference Framework expects relying parties to check revocation through such status lists or short-lived attestations (verify the current ARF wording and whether it sets a maximum age). Whether EUDI or other verifier implementations allow a
  soft-fail mode when the status cannot be fetched, and whether they keep status evidence with a result: (verify). For contrast, browsers' handling of certificate revocation (OCSP) has mostly been soft-fail (verify the current state).

### 2.28 Verification events: a minimised, tamper-evident dataset for anomaly detection

- **What we do:** every step of a verification (created, fetched, answered, verified, rejected, declined, expired, cancelled, viewed) and every refused submission or over-limit fetch becomes one row of an append-only `verification_events` table with an
  explicit allow-list of columns: fixed codes, timings, counts, organisation / session / template ids, the credential type, the wallet's own `android|ios/x.y.z` header and a network hint (Decision 062, migration 0024). The network hint is an HMAC of the /24 or /48 prefix with
  a key that changes every UTC day (Decision 063). Events are hash-chained per organisation with a row lock on the chain head, and purged after 180 days with a checkpoint so the rest still verifies (Decision 064). Exports are pseudonymised per export; a deterministic
  generator makes labelled synthetic data (six anomaly types) that never enters the table.
- **Why:** the Sprint 4 anomaly service needs refusals, bursts and timings that the product tables never kept; an allow-list (not a deny-list) makes personal data unable to arrive by accident (PDPA minimisation); writing the event in the same transaction as the change
  makes the audit trail complete; a daily key keeps the network signal useful within a day without building long-term profiles.
- **Strengths:** a deny-list test with known secret values (claims, nonce, state, handle, credential id, holder thumbprint, address, User-Agent, staff ids) over every stored row and a full export; CHECK constraints on every column; logging can never change a wallet's
  answer (own transaction, failure swallowed) and a rate-limited client causes one row per window; tampering (edit, delete, wrong `prev_hash`, moved head) is found by `analytics:verify-chain`; concurrent inserts tested.
- **Limitations:** no external anchor for the chain heads (a database superuser can rewrite a whole chain consistently); within a day, someone with the hint key can test a suspected prefix; behind a proxy the hint needs `trust proxy`; cross-day per-network features are
  impossible by design; the synthetic traffic is modelled, not measured; a failure to write a state-change event fails the change.
- **Others (verify):** EUDI relying parties and wallet providers are expected to keep logs of presentations, and the ARF describes a holder-side transaction log (verify the current ARF requirements and what they may contain). Whether other verifier products hash-chain
  their audit logs or pseudonymise network data for analytics: (verify). Certificate Transparency uses Merkle trees with signed tree heads published outside the log, which is the kind of external anchor UniVault lacks (verify the details before citing).

### 2.29 One presentation builder; the holder key passed as a signer

- **What we do:** one function, crypto-core `createPresentation({ sdJwt, select, signer, nonce, audience, issuedAt? })` (Decision 065), builds every SD-JWT+KB in UniVault: the wallet's share flow, the backend's tests and the evidence scripts. It checks every
  disclosure against the issuer JWT (RFC 9901 §7.1), selects by claim path (`address.city`, `nationalities[1]`) or exact disclosure and adds the parents a nested or array claim needs, keeps encoding and order, checks that `cnf.jwk` is the signer's key, and makes a
  KB-JWT with exactly `{ typ, alg }` and `{ iat, aud, nonce, sd_hash }`, all before the signer is called. The holder key is a signer `{ alg, publicJwk, sign }`; in the wallet, `sign` is the key manager's AuthProof-gated `signKeyBinding()` (Decision 048).
- **Why:** several hand-glued builders could each drift (sd_hash, aud, order); a signer keeps the private key in the key manager (and keeps hardware-backed keys possible) instead of reading it out for every share; checking before signing means a refused share never spends the
  holder's authorisation.
- **Strengths:** a property test (fast-check, 200 random credentials and subsets per template, fixed seed) shows the builder and the backend's `verifyPresentation()` agree exactly (accepted iff the template is satisfied, else `missing_claim` / `extra_claim`);
  cross-checked with two independent libraries (`@meeco/sd-jwt` both ways, including Meeco-issued nested and array credentials; `@sd-jwt/core`); 13 typed error codes with fixed messages; the wallet test proves no private value reaches crypto-core.
- **Limitations:** the schemas are flat today, so nested and array paths are exercised with synthetic and Meeco-issued credentials only; claim names containing `.` or `[` cannot be addressed by path (use the `disclosures` form); the KB-JWT signature is not re-verified
  after signing (a wrong signer is caught by the thumbprint check and, at the latest, by the verifier).
- **Others (verify):** `@sd-jwt/core` 0.25 (`SDJwtInstance.present()` with a presentation frame and a `kbSigner` callback given to the instance) keeps the key behind a callback too; `@meeco/sd-jwt` 1.3.2 has no presentation builder (only `combineSDJWT(jwt,
disclosures, kbJwt?)`: the caller picks the disclosures and makes the KB-JWT); the EUDI reference wallets sign key binding with a platform-keystore key (verify the exact APIs and versions before citing). Whether they check `cnf` against the signer before signing, and
  how they address nested and array elements (frames vs. paths): (verify).

### 2.30 Cryptographic presentation verification in a shared library; platform checks in the backend

- **What we do:** crypto-core `verifyPresentation({ presentation, resolveIssuerKey, expectedNonce, expectedAudience, now?, options? })` (Decision 066) is the one cryptographic check of an SD-JWT+KB: issuer signature (RS256 only, alg bound to key type, key windows and
  compromise as the resolver reports them), credential integrity (`typ`, full RFC 9901 disclosure processing, `vct`, times) and holder binding (every KB-JWT check). It returns three checks with fixed sub-checks and reason codes, never throws for a bad presentation, logs nothing,
  and gives disclosed claims only when signature and integrity passed. The backend's `verifyPresentationForSession()` calls it once per presentation and keeps what needs the platform: which issuers and keys are trusted (a resolver over its database), the stored nonce
  hash, status and its freshness, policy, the 5 s time limit, the outcome and storage.
- **Why:** the cryptography had no reason to live in the server: in a library it runs unchanged on the phone (pure-JS RS256) and in Node (OpenSSL), can be tested without a database, and cannot drift from what the backend does because the backend uses it. Trust and
  policy are decisions of a deployment, so they stay outside the library and enter only through the resolver and the options.
- **Strengths:** behaviour of the backend unchanged (the 10 verification suites and the attack demo give the same results before and after); a round-trip property (200 random credentials and subsets) and a tamper fuzz (1000 mutants of 15 kinds, fixed seed, every one
  invalid); cross-checked with `@meeco/sd-jwt` on Meeco-issued credentials (14 samples, one disagreement reported, below); a test proves the backend checks cryptography only through the library.
- **Limitations:** RS256 issuers and ES256 holders only; the library does not know about status lists, nonces already used or policy (callers must add them, or a "valid" result means only "cryptographically sound"); a resolver that answers wrongly (e.g. ignores
  compromise) is trusted as is. One disagreement with Meeco: a KB-JWT 10 minutes old is refused by UniVault (300 s limit) and accepted by `@meeco/sd-jwt` 1.3.2 with its defaults (±600 s, observed in our test); a deliberate, stricter freshness rule, not a defect.
- **Others (verify):** whether `@sd-jwt/core`, the EUDI reference verifiers and other libraries split cryptographic verification from trust and policy the same way (a key resolver callback, a typed result per check rather than an exception), and their default KB-JWT age
  limits: (verify).

### 2.31 Measuring end-to-end verification time (NFR-07)

- **What we do:** NFR-07 is measured per phase (Decision 067, `docs/testing/performance/nfr-07-measurement-plan.md`): request fetch and review drawn (P1), the holder's reading time, authorisation (P2), building the presentation (P3), sending it (P4), the
  server's handling (P5, stored as `handling_ms` with the verification event, migration 0025, and sent as a `Server-Timing` duration outside production) and the portal's display (P6). The target applies to the system time P1 + P3 + P4 (median ≤ 3 s, p95 ≤ 5 s); holder-visible
  and verifier-visible times are reported next to it. Timings come from a dev-only phone log (durations, template, outcome; no claims, nonces, addresses or ids), a dev-only portal log and an automated benchmark (`npm run perf:e2e`) with a test-issued credential; `npm run perf:report`
  computes median, p95 (nearest rank), SD and 95% CIs and writes the report.
- **Why:** a single stopwatch figure mixes human reading and PIN entry with system work, so it cannot show whether the system meets a target; separating them makes the requirement testable and the bottleneck visible.
- **Strengths:** reproducible (scripted runs, fixed environment sidecar, CSVs kept out of git); the server figure is part of the tamper-evident event chain; nothing personal recorded at any point; rate limits respected by pacing, never disabled.
- **Limitations:** phone runs are few (≥ 20) and on one network; the automated benchmark runs on the PC (no phone hardware, loopback network), so it is a lower bound for P3–P5; verifier-visible time adds P6 to the median P5, an approximation; `Server-Timing` is off in production
  because a timing could hint at which check failed (Decision 049).
- **Others (verify):** published end-to-end presentation timings of the EUDI reference wallet or other SD-JWT wallets, and whether they separate human from system time: (verify).

### 2.32 Anomaly detection as an advisory, stateless service with a minimised contract

- **What we do:** a separate Python service (`ai-service/`, Decisions 068–070, `docs/ai/ai-service-design.md`) scores each verification event. The backend computes the features (event codes, hour and weekday, durations, and windowed counts per organisation over the
  hash-chained events table) and sends them in a versioned JSON contract (JSON Schema 2020-12, `contract_version` 1.0, examples shared by Python and Node tests); the service is stateless, binds 127.0.0.1 only, requires a shared token compared in constant time, and never logs a payload.
  The score is advisory: it never changes a cryptographic outcome, and the verification completes without it (`anomaly_check = unavailable`) when the service is down or slower than ~300 ms. The first scorer, `baseline-0`, is a set of transparent weighted rules, a placeholder for the trained Isolation Forest.
- **Why:** the cryptographic checks decide validity; an anomaly model has false positives, so it should flag for a human, not refuse a holder. Keeping the data and its privacy rules in one place (the backend) and the scorer stateless makes the boundary easy to test and the model easy to replace.
- **Strengths:** no identifiers, claims or network hints cross the boundary (unknown fields refused; a test fails on fields named like identifiers); the same feature definitions serve training and production; schema-first contract with drift tests on both sides (including the backend's reason codes); availability of verification does not depend on the model.
- **Limitations:** `baseline-0` is hand-set from the synthetic generator's parameters, so its performance on synthetic data says nothing about real traffic; the backend integration and the trained model are not built yet; a shared static token, not mTLS (adequate on one host only); organisation age and verification status are left out because the training data has no such columns; counts over network hints reset at 00:00 UTC (Decision 063).
- **Others (verify):** whether other SSI verifier products run anomaly detection on verification traffic, and whether it is advisory or blocking: (verify).

### 2.33 Privacy-preserving signals and a reproducible synthetic dataset for the anomaly model

- **What we do:** contract 1.1 adds two per-credential counts (presentations of one credential in the last hour, and at how many verifiers) computed from a separate table of keyed daily hashes (HMAC with an HKDF day key) that is purged after 24 hours and never exported or returned; only the numbers reach the event (Decision 071). An "unrecognised client" is a missing header, an unknown platform or a version not on the release list, never a device fingerprint (Decision 072). The training dataset is built by one Python pipeline (Decision 073): the real event export plus synthetic Sri Lankan verifier traffic (Colombo working hours, lighter Saturdays, very light Sundays, lighter Poya days) with labelled anomaly episodes (burst sessions, odd-hour activity, one credential at many verifiers, repeated cryptographic failures, unrecognised clients; two optional extras), point-in-time context features, a PII deny-list scan, validation that fails the run, episode-based time-aware splits (Decision 074), a manifest with SHA-256 per file and a datasheet.
- **Why:** shared or stolen credentials are only visible per credential, but a credential id in an analytics table would be a permanent linking key, exactly what selective disclosure avoids. Isolation Forest is unsupervised and fitted on normal behaviour, so the train split is normal-only and labels are used for evaluation; random row splits would leak an episode's rows and its context windows across splits.
- **Strengths:** no linking key survives a day, and none leaves the backend; the dataset is byte-reproducible from a config and a seed; the point-in-time rule is proved by brute-force recomputation of a sample in every run and a hand-made sequence in the tests; every row is validated against the same contract models the service uses.
- **Limitations:** the synthetic world encodes the author's assumptions, so a model can learn the generator's choices; real traffic is development traffic only, so the real-vs-synthetic comparison (Kolmogorov-Smirnov D per feature) uses a tiny sample; an insider with database and key store access can link one known credential's verifications of the last 24 hours; the Poya dates are (verify); counts restart when the data key is rotated.
- **Others (verify):** synthetic data generation for fraud-detection research (for example agent-based payment simulators such as PaySim) and Isolation Forest (Liu, Ting and Zhou, 2008) as an unsupervised baseline for fraud and intrusion detection are common in the literature (verify the references and how they evaluate before citing); whether any SSI verifier product computes per-credential activity counts without storing the credential id: (verify).

### 2.34 Feature engineering: one shared transformer, reviewable params, privacy-preserving "distinct holders"

- **What we do:** contract 1.2 adds two organisation-level inputs computed by the backend in the event's own transaction (Decision 075): the number of distinct credential activity hashes of the organisation in the last hour (an approximation of "distinct holders" that counts credentials, never people), and the seconds since the organisation's previous session (null for its first). Feature set v1 (Decision 076) turns a request into 24 bounded numbers: log1p with caps learned on the training split (99.5th percentile, at least 1) and a fixed one-day cap for the seconds, a cyclical sin / cos hour, a Laplace-smoothed failure ratio (f + 1) / (s + 2), a one-hot credential family whose categories are learned on train (unseen types go to "other"), and median imputation with explicit missing flags. ONE transformer class with ONE JSON params file builds the training matrices and the vector the live service computes; a test compares every validation row with its contract request byte for byte.
- **Why:** an Isolation Forest chooses split values uniformly between a feature's minimum and maximum, so heavy-tailed counts waste splits on empty range and a feature constant in training can never be split; caps and logs keep splits where the data is. Two implementations of the same features (offline pandas, live hand-written code) drift silently; one code path cannot. Pickled pipelines execute code when loaded and cannot be reviewed; JSON params can be read, diffed and hashed. Holder identity at the verifier would be a cross-verifier linking key, which the event model excludes.
- **Strengths:** training / serving equivalence is proved, not assumed; older contract versions are served with the same vector as a row missing those fields; params are fitted on train only (a test changes validation data and shows the params unchanged); the build is byte-reproducible with a manifest of SHA-256s; a generated report shows constant features, correlations and per-scenario single-feature separation.
- **Limitations:** the distinct count over-counts holders with several credentials and credentials seen on both sides of midnight UTC (day keys); the 24-hour failure ratio cannot be smoothed because the contract carries only a rate (counts are a TODO for contract 1.3); learning caps on a normal-only training split set the cap of "distinct verifiers per credential" to 1 and so hides the multi-verifier scenario (a fixed cap is a TODO for feature set v2); the separation figures are measured on synthetic data and may mirror the generator.
- **Others (verify):** feature stores and "training/serving skew" are discussed in industry ML engineering literature (for example Google's "Rules of Machine Learning" and TFX papers; verify the exact references before citing); Isolation Forest's sensitivity to feature scaling and irrelevant features is discussed in the literature following Liu, Ting and Zhou (2008) (verify); safetensors / ONNX as non-executable model formats instead of pickle (verify which tools apply to scikit-learn models).

### 2.35 The anomaly model: Isolation Forest vs other unsupervised detectors

- **What we do:** an Isolation Forest (scikit-learn, Decisions 077–080) fitted on normal verification events only, over the 24 features of feature set v1; hyperparameters chosen by PR-AUC on a validation split with labelled synthetic anomalies; the decision threshold set by a false-positive budget (FPR ≤ 1 % of normal validation events); the score is the original paper's s(x) in [0, 1]; the file is a joblib pickle loaded only after its SHA-256 matches the manifest; reasons are approximate robust z-scores.
- **Why Isolation Forest:** it models "few and different" directly instead of modelling the density of normal data; training and scoring are cheap (linear in the number of trees, sub-samples of 128–512 rows; about 4 ms per request here); it needs no feature scaling or distance metric, which suits a mix of log counts, ratios, cyclical hours and 0 / 1 flags; it has few hyperparameters; it is a standard, citable baseline for tabular anomaly detection.
- **Alternatives (all "(verify)" before citing):**

  | Method                                                                                      | Idea                                                                    | For (here)                                                | Against (here)                                                                                                                                                                              |
  | ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | **Isolation Forest** (Liu, Ting and Zhou 2008; extended IF, Hariri et al. 2019) (verify)    | Anomalies are isolated by few random axis-parallel cuts                 | Fast, scale-free, few parameters, works on mixed features | Axis-parallel cuts give "ghost" regions (the extended variant addresses this) (verify); values inside the training range (e.g. at a learned cap) cannot be isolated; no native explanations |
  | **One-Class SVM** (Schölkopf et al. 2001) (verify)                                          | A boundary around the normal data in a kernel space                     | Smooth boundary; well studied                             | Needs scaling and a kernel / ν / γ choice; training cost grows roughly quadratically with rows (verify); sensitive to the mix of binary and continuous features                             |
  | **Local Outlier Factor** (Breunig et al. 2000) (verify)                                     | Local density of a point vs its k nearest neighbours                    | Finds local anomalies in clusters of different density    | Needs a distance metric and scaling; scoring a new point means a neighbour search over stored training data (novelty mode); memory grows with the data (verify)                             |
  | **Autoencoder** (reconstruction error; e.g. surveys by Chalapathy and Chawla 2019) (verify) | A neural network that reconstructs normal data well and anomalies badly | Learns non-linear structure; scales to many features      | Much more to tune and to justify; a new framework at serving time; training data of 17 000 rows and 24 features is small for it; harder to reproduce byte for byte                          |
  | Statistical rules (baseline-0)                                                              | Hand-written thresholds per pattern                                     | Transparent; no training                                  | Only finds the patterns someone wrote down; on synthetic data optimistic by construction                                                                                                    |

- **Strengths:** reproducible end to end (same config → same bytes and scores); the test split never touched (a guard and a test); the threshold's meaning is explicit (a false-positive budget), not hidden in `contamination`; model-loading risk addressed (hash before unpickling, folder restriction, version and feature checks, fail closed at start-up); a model card states intended use (advisory, never auto-reject) and limitations.
- **Limitations:** on validation it does not beat the hand-written rules overall (PR-AUC 0.768 vs 0.791) and misses volume anomalies, because feature set v1's caps were learned on normal-only data (a fixed-cap feature set v2 is the TODO); 99.99 % synthetic data; reasons are approximations, not attributions (SHAP-style explanations for Isolation Forest exist (verify) but would add a dependency).
- **Others (verify):** EUDI wallet and verifier specifications do not prescribe anomaly detection for verifiers (verify); commercial identity-verification platforms advertise fraud / risk scoring with supervised models on large labelled datasets (verify), which a new national scheme without fraud labels cannot start with; benchmark comparisons of these detectors on tabular data (for example the ADBench study, Han et al. 2022) report no single best method (verify).

### 2.36 Evaluating the anomaly model: one test run, an FPR budget and a stress set

- **What we do:** the frozen iforest-v1 is evaluated **once** on the untouched test split (Decision 081, [docs/ai/evaluation.md](../ai/evaluation.md)): inputs verified against the features manifest, the model loaded only after its SHA-256 check, no refit and no threshold change (enforced by a wrapper and tests). The primary metric is the **false positive rate at the threshold tuned on validation**, with a Wilson 95 % interval. Detection rate, precision, F1, PR-AUC and ROC-AUC come with Wilson or episode-aware bootstrap intervals (2 000 resamples, fixed seed). The baseline is compared with McNemar's exact test. Episode-level detection and time to first detection are reported, and a separate out-of-distribution **stress set** (new seed, period, organisation mix, rush hour, month-end peaks, four anomaly intensities) is never used for training or tuning.
- **Why:** a verifier's cost is dominated by false flags (staff review), so the requirement is stated as an FPR budget (MPR §3.7.5). A test split spent once and guarded in code avoids the common leak of tuning on test. Events of one episode are correlated, so a row-level interval would overstate certainty.
- **Strengths:** FPR 0.0098 [0.0075, 0.0128] on test and 0.0051 on the stress set, both within the 1 % budget, including under drift. Every number is reproducible byte for byte (hashes, git commit and package versions recorded). The comparison with the hand-written baseline is a paired test, not two numbers side by side. The limitations are measured, not assumed (error analysis with approximate reasons and patterns).
- **Limitations:** detection is low (0.138 on test, 20 / 31 episodes; 0.107 on stress), and baseline-0 makes significantly fewer errors (McNemar p = 0.0048): an honest negative result for this feature set (learned caps; feature set v2 is the TODO). Every test row is synthetic, from the same pipeline family as training, so the real-data FPR is not estimable. 44 of 53 false positives are spill-over from org-level context windows during an episode. Per-scenario intervals are wide (3–5 episodes each). The test split is now spent: iforest-v2 needs a new dataset version.
- **Others (verify):** evaluation practice in anomaly detection benchmarks (for example ADBench, Han et al. 2022) reports threshold-free metrics such as ROC-AUC and PR-AUC rather than an operating point (verify). McNemar's test for comparing two classifiers on one test set is recommended by Dietterich (1998) (verify). Cluster (block) bootstrap for correlated observations is standard in statistics (verify the reference before citing).

### 2.37 Integrating the anomaly score: advisory by construction, append-only, and proven feature parity

- **What we do:** the backend scores `verified` / `rejected` synchronously in the transaction that ends the session, AFTER the outcome and its event are fixed, and `session_created` / `submission_refused` in a bounded background queue (Decision 082, [docs/ai/integration.md](../ai/integration.md)). A score is stored with the result and as a new, hash-chained `anomaly_scored` event, never as an update (Decision 083). Every failure is a fixed "Not Scored" reason (timeout, unavailable, unauthorized, invalid request / response, server error, circuit open, disabled, queue full, error); a circuit breaker (5 failures, 30 s, one half-open probe) answers at once when the service is down. The backend's TypeScript features are proven equal to the training pipeline's Python features by golden fixtures the pipeline itself generates (Decision 084).
- **Why:** the score must be visible for the decision a verifier looks at, but a statistical model with a 1 % false positive budget must never change a cryptographic outcome; computing it after the outcome makes that rule structural rather than a convention. Append-only keeps the audit chain verifiable. Training/serving skew is a classic failure of deployed models; exact equality on adversarial cases (window edges, ties, rounding, the time zone) turns it into a failing test.
- **Strengths:** the outcome and the wallet's answer are identical with the AI normal, suspicious, down or disabled (tested); a dead AI service costs at most the timeout once and then nothing (breaker); every lost score is recorded with a reason, never silent; the token, request and answer never reach a log (tested); the parity proof covers the half-to-even rounding difference between Python and JavaScript.
- **Limitations:** the synchronous call holds the organisation's chain lock for up to the timeout (300 ms); the breaker and queue are per process and a restart loses queued background scores; background scores are visible only in the export; the verifier portal shows it since 14 Dec (2.38); iforest-v1's low detection (2.36) means a "normal" label is weak evidence. The added latency is measured by `perf:e2e` (NFR-07 report §4.4).
- **Others (verify):** the circuit breaker pattern as described by Nygard (Release It!, 2007) and Fowler (2014) (verify before citing). Training/serving skew as a known risk of production ML is discussed in Google's "Rules of Machine Learning" and Sculley et al. (2015), "Hidden Technical Debt in Machine Learning Systems" (verify).

### 2.38 Presenting an anomaly score to verifier staff: advisory, amber, and generic about the holder

- **What we do:** the verifier portal shows a verification's anomaly result as an "Activity check" card BELOW the outcome and the checks (Decision 088, [verifier-portal.md](../frontend/verifier-portal.md) §6.6.1): Normal (neutral), "Unusual activity — review recommended" (amber, never the rejected red), "Activity check unavailable" with the reason, or "Not checked" for results from before scoring. The score is shown as "Score 0.81 · flagged above 0.64" (two decimals, the threshold, never a percentage) with a "What is this?" explanation. Reasons about the verifier's own organisation are specific sentences without numbers; reasons about the holder (how often and to how many verifiers the credential was shown, the holder's network or app) are one generic sentence. The history list carries the label only, with a filter.
- **Why:** a red badge next to "Accepted" reads as a rejection and a percentage reads as a probability of fraud; both would turn an advisory statistical signal (Decision 069) into a de facto decision. Field-level reasons about the holder would leak, through the platform's cross-verifier counts, what a person did with other verifiers.
- **Strengths:** the outcome, checks and shared details are tested byte-identical for every anomaly payload (property test over 8 payload shapes × accepted / rejected); a malformed payload never breaks the page; every feature and request field has words in English and Sinhala (a test reads the feature list and the request schema); the holder rule is applied in one module.
- **Limitations:** staff cannot see WHICH holder signal fired (by design); the reasons are approximate (model-iforest-v1.md §2.8); the score format and words were not tested with real verifier staff; the Sinhala texts need native-speaker review.
- **Others (verify):** guidance on communicating model uncertainty to non-experts and on avoiding automation bias (e.g. Parasuraman and Manzey, 2010, on complacency and automation bias) (verify before citing).

### 2.39 Human review of flagged activity: fixed labels, append-only, scoped

- **What we do:** every event whose latest activity check is Suspicious (a verification started, finished, or a refused submission, including background scores) appears on a **Flagged activity** page (Decision 089, [verifier-portal.md](../frontend/verifier-portal.md) §6.7); staff review it with a decision (Legitimate / Concern) and a category from a fixed list (known busy period, staff testing, system issue, suspected misuse, other), never free text. Reviews are append-only (the latest counts, earlier ones kept), scoped like the sessions (officers only their own sessions' events), and exported as labels only for a later real-world false-positive estimate and retraining ([integration.md](../ai/integration.md) §11). The history adds the score and a "highest score" sort.
- **Why:** an advisory flag nobody looks at is noise; a flag reviewed in free text would collect personal remarks about holders (PDPA) and be useless as a label. Fixed categories make the review a feedback signal (why a flag was a false positive) and keep the data minimal. Event level, because a burst of started sessions has no result to attach a badge to.
- **Strengths:** no change to the hash-chained events (reviews are a separate append-only table, no FK so the 180-day purge still works); the database enforces the category/decision pairs and append-only; tests check scope, pagination, permissions and that no network hint or credential activity count leaks; the page works without the AI service on seeded data.
- **Limitations:** reviewed flags are not a random sample, so a real-world FPR from them is biased and only a lower bound; false negatives stay invisible (normal scores are never reviewed); no workflow beyond the review (assignment, escalation, notifications); the categories were chosen without input from real verifier staff; Sinhala texts need native-speaker review.
- **Others (verify):** human-in-the-loop / analyst feedback in anomaly detection, e.g. active learning with analyst labels such as Veeramachaneni et al., "AI²" (2016) (verify before citing); alert triage in SIEM tools usually offers dispositions such as "true positive / false positive / benign" (verify).

### 2.40 Holder activity log: every attempt, names only, on the phone

- **What we do:** the wallet records every verification attempt (shared, declined by the holder, not sent with a fixed reason such as
  cancelled confirmation, expired request, no connection or app locked), with a snapshot of the verifier as shown then (name, legal
  name, domain, verified by UniVault or not), the purpose as a template id / version, the credential type and issuer, and the NAMES of
  the claims shared and of the optional claims withheld (Decision 090, [mobile-wallet.md](../frontend/mobile-wallet.md) §31.4,
  [wallet-history.md](../security/wallet-history.md)). The holder can search and filter, delete one entry, clear all, and choose
  retention (3 / 6 / 12 months, default 12; keep forever off by default). Stored only in the encrypted vault index on the phone.
- **Why:** transparency for the holder (PDPA: the data subject should know who processed which data) without building a second copy of
  the credential; a declined or failed request is as informative as a successful one (an unexpected request is a warning sign).
- **Strengths:** the vault refuses anything but allow-listed members, with a deny-list for tokens, keys, e-mail, NIC and phone numbers;
  withheld optional claims make selective disclosure visible afterwards; a lock mid-attempt defers the entry instead of losing it;
  older entries migrate and say "Not recorded" for what was not kept; works offline.
- **Limitations:** no session reference yet (the wallet does not know the verifier's session id); deferred entries are lost if the
  app process ends while locked; the deny-list cannot recognise letter-only values (the allow-list is the real control); the holder can
  delete the log, so it is not an audit trail; not tested on a phone; Sinhala texts need review.
- **Others (verify):** the EU Digital Identity Wallet Architecture and Reference Framework lists a transaction log / dashboard of
  presentations for the holder (verify the exact requirement and its retention); some wallets (e.g. the EUDI reference wallet app,
  Microsoft Authenticator's verified ID activity) show a history of presentations (verify what they keep and whether declines are
  logged).

### 2.41 Local language support: enforced bilingual UI, local date format, native review

- **What we do:** every wallet text exists in English and Sinhala (944 keys), the first start follows the phone's language, the choice
  is saved and switches every screen, tab, date and spoken label at once; a lint rule fails the build on literal UI text; dates in
  Sinhala use the modern CLDR month names ("2026 නොවැම්බර් 30"), the same on every engine; the iOS permission texts are localised;
  screen readers are told the language; a spreadsheet round trip lets a native speaker review every text without touching code,
  with placeholders protected (Decision 092, [mobile-wallet.md](../frontend/mobile-wallet.md) §34).
- **Why:** NFR-02; a holder who reads Sinhala more easily than English must understand what they share and with whom (informed
  consent under the PDPA).
- **Strengths:** enforced, not a convention (lint + parity / placeholder / plural tests); dates independent of the engine's ICU data;
  a pseudo-locale for layout checks; a reviewer workflow with a glossary.
- **Limitations:** Sinhala not yet reviewed by a native speaker; no Tamil; Android's biometric Cancel button follows the phone's
  language; not yet checked on a real phone (Hermes' Intl, clipping).
- **Others (verify):** the EUDI reference wallet supports the EU languages through Android / iOS resources (verify whether it lints for
  hard-coded text); platform wallets (Google Wallet, Apple Wallet) follow the phone's language and support Sinhala in their UI only
  where the OS does (verify Sinhala support); Sri Lanka's SL-UDI app plans Sinhala, Tamil and English (verify the published scope).

---

## 3. Points from engineering quality (for "why UniVault is special")

- Automated tests across all packages (backend 1218, issuer portal 529 plus 19 end-to-end, verifier portal 95 plus 10, their shared foundation 66, wallet 2128, crypto library 823, of which 259 are published RSA vectors, UI library 102 as of 1 Dec).
- Tests that caught real defects: a database rule that blocked revoking unredeemed credentials, a date-dependent test, a swapped issuer key file, QR modules too small to scan, an SQL check that let NULL through, and an app-lock bypass.
- 45 recorded design decisions with options considered, plus a daily development log and screenshot evidence for every task.

---

## 4. To research before writing the chapter

- [ ] Apple Wallet and Google Wallet ID: formats, device security, how verification works.
- [ ] Indy/Aries/AnonCreds: unlinkability and the cost of running a ledger.
- [ ] EUDI ARF: exact requirements for holder key protection, wallet attestation, trust lists and batch issuance.
- [ ] EUDI PID rulebook: the age-over attributes.
- [ ] Entra Verified ID: current issuance protocol and status mechanism.
- [ ] SL-UDI: latest rollout status and whether it plans to support verifiable credentials or selective disclosure.
- [ ] Other academic SSI wallet prototypes, for the related-work chapter.

---

## Sources

- [OpenID Foundation – EUDI Wallet community page](https://openid.net/eudiw_community_page/) (EU framework specs and formats)
- [Microsoft Entra Verified ID – supported standards](https://learn.microsoft.com/en-us/entra/verified-id/verifiable-credentials-standards)
- [ICTA – SLUDI project](https://www.icta.lk/projects/digital-government/sludi)
- [Biometric Update – Sri Lanka targets year-end digital ID pilot (Sep 2026)](https://www.biometricupdate.com/202609/sri-lanka-targets-year-end-digital-id-pilot-as-funding-talks-with-india-continue)
- [IETF datatracker – Token Status List](https://datatracker.ietf.org/doc/draft-ietf-oauth-status-list/)
- [OpenID4VCI 1.0](https://openid.net/specs/openid-4-verifiable-credential-issuance-1_0.html)
- [OpenID4VP 1.0 (Final, 9 July 2025)](https://openid.net/specs/openid-4-verifiable-presentations-1_0.html) (sections 6, 7, 15 and B.3: DCQL)
- [OpenID4VC High Assurance Interoperability Profile 1.0 (Final, 24 Dec 2025)](https://openid.net/specs/openid4vc-high-assurance-interoperability-profile-1_0.html) (section 4, DPoP; section 5, DCQL)
- [RFC 9449, OAuth 2.0 Demonstrating Proof of Possession](https://www.rfc-editor.org/rfc/rfc9449)
- UniVault MPR (survey figures in 2.1 and 2.7)
