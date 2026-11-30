# Token binding: DPoP and one key per redemption

**Sprint:** 2 · **Requirements:** FR-ISS-02, FR-WAL-03, NFR-01, NFR-06 · **Decisions:** 031, 032 (with 007, 027, 029)
**Code:** `backend/src/services/dpop-proof.ts`, `openid4vci.service.ts`; `wallet/src/offers/dpop.ts`, `receive-flow.ts`
**Tests:** `backend/test/openid4vci.test.ts`, `backend/test/wallet-receive.test.ts`, `wallet/test/receive-flow.test.ts`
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
