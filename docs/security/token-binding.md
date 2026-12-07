# Token and credential binding: DPoP, one key per redemption, cnf and the key-binding JWT

**Sprint:** 2 · **Requirements:** FR-ISS-02, FR-WAL-03, NFR-01, NFR-06 · **Decisions:** 031, 032 (with 007, 010, 027, 029)
**Code:** `backend/src/services/dpop-proof.ts`, `openid4vci.service.ts`; `wallet/src/offers/dpop.ts`, `receive-flow.ts`;
`crypto-core/src/common/holder-key.ts`, `key-binding.ts`
**Tests:** `backend/test/openid4vci.test.ts`, `backend/test/wallet-receive.test.ts`, `wallet/test/receive-flow.test.ts`,
`crypto-core/test/holder-binding.test.ts`, `key-binding.test.ts`
**Protocol details:** [openid4vci-api.md](../api/openid4vci-api.md) sections 5 to 8

[RFC 9449](https://www.rfc-editor.org/rfc/rfc9449) ("DPoP"), read on 30 Nov 2026; "§" is a section of it.

## 1. The threat

Between the QR code and the credential there is one thing worth stealing: the **access token**. Until 30 Nov it was a
bearer token (RFC 6750): whoever had it could collect the credential **bound to a key of their own**. TLS protects it on
the way; it does not help when the token leaks from a log, a proxy that ends TLS, a crash report, or a copied request. The
token lived 300 seconds and worked once, which made the theft harder, not useless.

## 2. What stops it

| Attack                                                        | What stops it                                                                                                                                                                        |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Stolen token, used with the thief's key**                   | The token is bound to the thumbprint (`jkt`) of the wallet's key (§6). A proof of another key: `401 invalid_token`                                                                   |
| **Stolen token as a plain bearer token**                      | Only the `DPoP` scheme is accepted (§7.2)                                                                                                                                            |
| **Stolen token and a captured proof**                         | A proof is for one method and URL (`htm`, `htu`), one token (`ath`), 60 seconds (`iat`), a recent server nonce, and once (`jti`, §11.1)                                              |
| **An intercepted request whose proof was not used yet**       | The **same-key rule**: the key proof in the body must be signed by the DPoP key too, so the thief cannot put a key of their own into the credential                                  |
| **Proofs made in advance on the holder's phone and exported** | The server's nonce must be in the proof (§8, §11.2): 256 unpredictable bits, 300 seconds                                                                                             |
| **Stolen code (a photographed QR code), used first**          | **Not stopped.** The thief makes a key and redeems the code properly. Five minutes, single use, staff see "collected"; a transaction code (`tx_code`) would be needed (Decision 021) |
| **Malware in the wallet app or the phone**                    | **Not stopped:** it can ask the wallet to sign. The key is software-held (Decision 027)                                                                                              |

**The same-key rule is UniVault's own,** stricter than RFC 9449 and OpenID4VCI 1.0, which treat the DPoP key and the
credential key as unrelated. Its effect: from the token request on, only one key can ever end up in `cnf`, and
`cnf` thumbprint = `jkt` = `redeemed_wallet_thumbprint` = `holder_key_thumbprint` in the issuer's records.

**Re-delivery (Decision 032) keeps this rule.** A token can deliver its credential up to 3 times in its 300 seconds, so that a lost
answer does not lose the credential. Every delivery needs the token, a fresh DPoP proof **and** a fresh key proof of the bound key,
whose thumbprint must also be the record's. It is refused once the credential is revoked, superseded or expired.

| Attack on re-delivery                 | Result                                                                                    |
| ------------------------------------- | ----------------------------------------------------------------------------------------- |
| Stolen token after the first delivery | Nothing without the key: `401 invalid_token`                                              |
| Replayed request                      | Refused: the DPoP proof and the `c_nonce` are single use                                  |
| A second, different credential        | Not possible: same `jti`, claims, dates and key; one status and one revocation for all    |
| A copy after a revocation or reissue  | Refused: the row is locked and checked in the transaction that counts the delivery        |
| Unnoticed extra copies                | At most 3, and every re-delivery is an event (`redelivered`) in the credential's timeline |

## 3. Cost and privacy of the rule

- **No new linkability.** Each received credential already has a key of its own (Decision 027); the DPoP key is that key and
  is used with that issuer only. A separate DPoP key would be another identifier, not less of one.
- **One key, three kinds of signature** (DPoP proof, key proof, later the key-binding JWT). They cannot be mistaken for each
  other: each has its own `typ` (`dpop+jwt`, `openid4vci-proof+jwt`, `kb+jwt`), and every verifier requires it
  (RFC 8725 section 3.11).
- **Interoperability:** a wallet that uses two keys gets `invalid_proof` from UniVault. The UniVault wallet refuses an issuer
  that does not offer DPoP with ES256.

## 4. What is stored

| Value        | Server                                                                                  | Wallet                                 |
| ------------ | --------------------------------------------------------------------------------------- | -------------------------------------- |
| Access token | SHA-256, the key's thumbprint, number of deliveries                                     | Memory, one redemption                 |
| DPoP nonce   | SHA-256, 300 s, usable until then                                                       | Memory, one redemption                 |
| Used proof   | SHA-256 of thumbprint and `jti`, until the proof would be refused for its age (≤ 2 min) | Nothing                                |
| Private key  | Never                                                                                   | Secure store, one per credential (027) |

Nothing of it is logged (`REDACT_PATHS` is the second line; the evidence script searches the log).

## 5. Order of the checks

1. **Credential endpoint:** scheme → token (hash, fewer than 3 deliveries, unexpired, offer not ended) → proof (format, signature, `htm`,
   `htu`, `iat`, `ath`) → key = `jkt` → nonce → `jti` → request → key proof → same key → `c_nonce` → sign. A caller without
   a valid token and its key causes **no write**.
2. **Token endpoint:** parameters → proof → nonce → `jti` → code. A refused proof does not use up the code and does not
   count as a failed attempt on it.

## 6. Limitations

- **Software key** (Decision 027): the proof shows possession of the key, not of a particular phone.
- **Clocks:** `iat` is checked although the nonce would allow more (§11.1): the key proof needs a right clock anyway.
- **Nonces and used proofs are in the database:** correct with several servers, at the price of two writes per accepted
  request. At the token endpoint anyone can make the server store a nonce; the rate limit (30 a minute per address) bounds
  it and expired ones are deleted.
- **`PUBLIC_BASE_URL` must be the address wallets use:** `htu` is compared with it, not with the request's `Host` header
  (which the client controls).
- **Not audited,** and not tested against another vendor's DPoP implementation.

## 7. From issuance to presentation: `cnf` and the key-binding JWT

DPoP protects the way to the credential. `cnf` and the key-binding JWT (KB-JWT) protect the credential afterwards: a **copied
credential is useless without the private key**. Both are in crypto-core since 30 Nov (RFC 9901; RFC 7800 section 3; SD-JWT VC
draft 27 sections 2.2.2.3 and 2.4). The verifier that uses them is Sprint 3.

```mermaid
sequenceDiagram
    participant W as Wallet (holder key)
    participant I as Issuer
    participant V as Verifier
    Note over W,I: Issuance binds the key (Sprint 2)
    W->>I: key proof (openid4vci-proof+jwt) with the public jwk
    I->>I: validateHolderPublicJwk(), then createSdJwt(…, { holderJwk })
    I-->>W: SD-JWT, signed RS256, with cnf.jwk = kty, crv, x, y
    W->>W: verifySdJwt(expectedHolderJwk = the key it made), then store
    Note over W,V: Presentation proves possession (Sprint 3)
    V->>W: nonce and audience
    W->>W: createPresentation() (Decision 065): chosen claims + KB-JWT, signer = keyBindingSigner()
    W-->>V: issuer JWT ~ disclosures ~ KB-JWT (iat, aud, nonce, sd_hash)
    V->>V: verifySdJwt() with typ dc+sd-jwt: issuer signature, disclosures, cnf
    V->>V: verifyKeyBinding(): KB-JWT with the key in cnf
```

| Attack on a presentation                                                 | What stops it                                                                            |
| ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| Copied credential, no KB-JWT                                             | `KEY_BINDING_MISSING`                                                                    |
| KB-JWT signed with the thief's key (also with their `jwk` in the header) | `INVALID_SIGNATURE`: the key comes from `cnf` only                                       |
| `cnf` replaced in the credential                                         | `verifySdJwt()`: the issuer's signature. `verifyKeyBinding()` alone would accept it      |
| `cnf` put into a disclosure                                              | `cnf` is read from the signed payload only, and the issuer can never make it disclosable |
| KB-JWT replayed, or relayed to another verifier                          | `WRONG_NONCE` (single use is the verifier's duty), `WRONG_AUDIENCE`, `STALE`             |
| Disclosures added or removed after signing, KB-JWT of another credential | `SD_HASH_MISMATCH`                                                                       |
| A DPoP proof, key proof or status answer used as a KB-JWT or credential  | `typ`: `kb+jwt` and `dc+sd-jwt` are required                                             |
| Not binding on purpose, by leaving `cnf` out                             | `createSdJwt()` needs the holder key; `verifySdJwt()` requires `cnf` for `dc+sd-jwt`     |

**The holder's side is one function (Decision 065):** `createPresentation({ sdJwt, select, signer, nonce, audience })` makes
the presentation and its KB-JWT; it refuses a signer whose `publicJwk` is not the credential's `cnf.jwk`, so a wallet never
sends a presentation that would fail `INVALID_SIGNATURE`. The signer is a callback (in the wallet `keyBindingSigner()`, behind
the AuthProof of Decision 048): no private key enters crypto-core. The attacks in the table above are forged by hand in the
tests (`forgeKeyBindingJwt()`), because `createPresentation()` will not make them.

**The verifier must do both, on the same text:** `verifySdJwt()` (issuer signature, `typ` `dc+sd-jwt`, disclosures, time, `cnf`)
**and** `verifyKeyBinding()` (RFC 9901 section 7.3). Whether a KB-JWT is needed is the verifier's policy, never decided by
whether one was sent (section 7.3 step 1).

**Limits:** a live relay (a fake verifier that passes a real verifier's nonce on at once) is not stopped by `aud` alone if the
wallet cannot tell who asks; how the wallet learns the audience is Sprint 3 work. Two showings of one credential can be linked
(holder-keys.md section 2).

## 8. Security tests of presentations (7 Dec 2026)

Replay (a used nonce, another session's nonce, a rotated nonce, two answers at once, a late answer), tampering (a disclosure changed,
inserted or removed, the issuer payload altered), audience confusion (another verifier's or no `aud`), key substitution (a KB-JWT by
another key, altered, re-algorithmed or missing) and staleness (an old or future KB-JWT, an expired credential or session) are 19
named scenarios (`SEC-…`) tested on three layers: crypto-core, the backend's engine and lifecycle, and HTTP end to end. Plan, threats
and pass criteria: [security-test-plan.md](../testing/security-test-plan.md); dated results:
[security-test-report.md](../testing/security-test-report.md) (`npm run test:security-report`); scenario → test:
[verification-test-matrix.md](../verification/verification-test-matrix.md) §11.
