# @univault/crypto-core

Shared cryptography for UniVault. It wraps `@sd-jwt/core` (Decision 006) and
holds the key-management helpers used by the backend.

| Entry point                   | Runs on                         | Contents                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ----------------------------- | ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@univault/crypto-core`       | Node.js and React Native (Expo) | `decodeDisclosures`, `validateDisclosures`, `decodeDisclosure`, `disclosureDigest`, `decodeSdJwt`, `sha256Hasher`, `computeEcJwkThumbprint`, `bytesToBase64Url`, `base64UrlToBytes`, `verifySdJwt`, `verifyJwt`, `verifyRs256` (pure JavaScript RSA, Decision 030); holder binding: `validateHolderPublicJwk`, `verifyEs256`, `createPresentation`, `createKeyBindingJwt`, `verifyKeyBinding`, `sdHash`; constants (`SD_HASH_ALG`, `SD_JWT_VC_TYP`, `KB_JWT_TYP`, `HOLDER_KEY_ALG`, `SALT_BYTES`, `NON_DISCLOSABLE_CLAIMS`) |
| `@univault/crypto-core/node`  | Node.js only                    | Everything above, plus issuer RS256 key generation, JWKS export, key storage (`generateIssuerKeys`, `saveIssuerKeyPair`, `loadIssuerPrivateKey`, `toJwks`, `computeRsaJwkThumbprint`, …), `createSdJwt`, `createJwt`, `verifySdJwt` (the same checks, OpenSSL)                                                                                                                                                                                                                                                              |
| `@univault/crypto-core/bench` | Node.js and React Native (Expo) | The crypto benchmark: operations, vectors, runner, statistics, targets, report. Never imported by the other entries; the wallet bundles it only with its flag                                                                                                                                                                                                                                                                                                                                                               |

The verifier service and the wallet's presentation screens, which call the holder-binding functions, are
Sprint 3.

## Scripts

```
npm install
npm test          # vitest (811 tests, 259 of them Wycheproof RSA vectors)
npm run test:coverage # tests + coverage table (fails below the thresholds)
npm run test:report # tests + coverage, listing every test name
npm run test:watch # vitest in watch mode
npm run typecheck # tsc --noEmit
npm run build     # compile to dist/
npm run demo:issue # build, create a sample credential and print its contents
npm run demo:verify # build, verify a genuine and three tampered credentials
npm run demo:disclosures # build, decode disclosures and show tampering being rejected
npm run bench     # the PC baseline of the crypto benchmark (needs Node 22.18+)
npm run bench:interpreter # the same with the JIT compilers off (closer to Hermes)
npm run demo:binding # build, bind a credential, present two claims with a KB-JWT, show attacks being refused
```

## Issuer keys (`./node`)

```ts
import {
  generateIssuerKeys,
  saveIssuerKeyPair,
  loadIssuerPrivateKey,
  toJwks,
} from '@univault/crypto-core/node';

const keys = await generateIssuerKeys({ passphrase: process.env.ISSUER_KEY_PASSPHRASE });
await saveIssuerKeyPair(process.env.ISSUER_KEYS_DIR!, keys); // encrypted PEM + public JWK
const jwks = toJwks([keys]); // serve at GET /issuers/:id/keys
const signingKey = await loadIssuerPrivateKey(dir, keys.kid, passphrase);
```

- **Algorithm:** RS256. RSA-2048 by default (3072 supported), public exponent 65537.
- **Key ID (`kid`):** the RFC 7638 SHA-256 JWK thumbprint of the public key. It is
  unique, deterministic, and checked again when a key is loaded.
- **Public key format:** JWK `{ kty, n, e, kid, alg: "RS256", use: "sig" }`,
  published as a JWKS. Private members (`d`, `p`, `q`, …) never appear.
- **Private key protection:**
  - Exported as PKCS#8 PEM, encrypted with AES-256-CBC when a passphrase is
    given (minimum 12 characters).
  - `saveIssuerKeyPair` refuses unencrypted keys and never overwrites a file.
    It sets permissions to 0600 where supported (not on Windows).
  - Keys are stored only in `ISSUER_KEYS_DIR`, which is git-ignored (`keys/`,
    `*.pem`).
  - The passphrase lives in the backend `.env` (`ISSUER_KEY_PASSPHRASE`) and is
    never committed or logged.

## Creating credentials (`createSdJwt`)

```ts
import { createSdJwt, decodeSdJwt, loadIssuerPrivateKey } from '@univault/crypto-core/node';

const privateKey = await loadIssuerPrivateKey(keysDir, kid, passphrase);
const sdJwt = await createSdJwt(
  { iss, issuer_name, vct, schema_version, jti, iat, exp, status, ...subjectClaims },
  schema['x-univault'].selectivelyDisclosable, // fields to hide behind _sd digests
  { kid, privateKey },
  { holderJwk }, // the wallet's public key: becomes cnf (null = not bound, on purpose)
);
const { header, payload, disclosures, claims } = await decodeSdJwt(sdJwt); // inspect
```

For each disclosable field, `@sd-jwt/core` (Decision 006) does the following:

1. Generates a random 128-bit salt.
2. Builds the disclosure `[salt, name, value]`.
3. Base64URL-encodes it.
4. Takes its SHA-256 digest and puts it in `_sd` (with `_sd_alg: "sha-256"`).

The JWT is then signed with **RS256**, with header `{ alg: "RS256", typ: "dc+sd-jwt", kid }`.

- **Output:** `<JWT>~<disclosure 1>~…~<disclosure n>~`
- **Rules enforced:** `iss` is required; every disclosable field must exist in the
  claims; there must be no duplicates; envelope claims (`iss`, `nbf`, `exp`, `cnf`,
  `vct`, `vct#integrity`, `aka_vcts`, `status`: SD-JWT VC draft 27 section 2.2.2.3; and `aud`, `iat`, `jti`, `sub`,
  `issuer_name`, `schema_version`, `kyc_verification_date`: UniVault) can never be disclosable; the key must be an
  RSA private key.
- **`holderJwk` is required:** leaving it out throws, so no credential is unbound by accident. `createSdJwt` makes
  `cnf` from it (`{ jwk: { kty, crv, x, y } }`, nothing else); a `cnf` among the claims throws.
- **Object values** (e.g. `permanent_address`) are disclosed as one unit.
- **`decodeSdJwt`** does not verify the signature. It only decodes for display,
  debugging and tests. Verification belongs to the verifier.

## Verifying credentials (`verifySdJwt`)

```ts
import { verifySdJwt } from '@univault/crypto-core/node';

const result = await verifySdJwt(token, issuerPublicJwk); // JWK from GET /issuers/:id/keys
if (result.valid) use(result.claims);
else log(result.errors); // e.g. ['INVALID_SIGNATURE']
```

The function never throws for a bad token. It returns `valid`, plus one entry
per check, so the verifier portal can show a checklist:

| Check            | Fails with                                                                         | Catches                                                     |
| ---------------- | ---------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `format`         | `MALFORMED_TOKEN`                                                                  | broken or truncated tokens                                  |
| `algorithm`      | `UNSUPPORTED_ALGORITHM`                                                            | `alg: none` / HS256 substitution                            |
| `key_id`         | `KEY_ID_MISMATCH`                                                                  | header `kid` not matching the issuer key                    |
| `signature`      | `INVALID_SIGNATURE`                                                                | modified payload, wrong key, forged signature               |
| `disclosures`    | `DISCLOSURE_NOT_IN_SD`, `DUPLICATE_…`, `MALFORMED_…`, `UNSUPPORTED_HASH_ALGORITHM` | forged or edited disclosures                                |
| `expiry`         | `EXPIRED`                                                                          | `exp` passed (60 s clock skew allowed)                      |
| `not_before`     | `NOT_YET_VALID`                                                                    | used before `nbf`                                           |
| `holder_binding` | `HOLDER_BINDING_MISSING`, `INVALID_HOLDER_KEY`                                     | no `cnf`; a `cnf` that is not one public P-256 key by value |
| `holder_match`   | `HOLDER_MISMATCH`                                                                  | bound to another key than the expected one                  |

- **`claims`** (visible + disclosed claims) is returned only when `valid` is
  true.
- **Holder binding:** `requireHolderBinding` (default `true` for `typ` `dc+sd-jwt`), `expectedHolderJwk` or
  `expectedHolderThumbprint` (the wallet passes the key it made; without one, `holder_match` is skipped). `cnf` is read
  from the signed payload only. A valid result has `holderJwk`. Whether `cnf` is required never depends on whether a
  KB-JWT was sent (RFC 9901 section 7.3).
- **Presentations:** a token with a key-binding JWT attached is accepted, and `hasKeyBinding` is set, but the KB-JWT is
  **not** checked here: call `verifyKeyBinding()` too (next section). Revocation status and request policy are the
  verifier's work (Sprint 3).

## Holder binding and key-binding JWTs

Runs on Node.js **and** the phone. RFC 9901 (SD-JWT) sections 4.1.2, 4.3 and 7; RFC 7800 section 3; SD-JWT VC draft 27
section 2.2.2.3. How it fits together: [token-binding.md](../docs/security/token-binding.md) section 7.

```ts
import {
  createKeyBindingJwt,
  createPresentation,
  validateHolderPublicJwk,
  verifyKeyBinding,
  verifySdJwt,
} from '@univault/crypto-core';

// Wallet: choose the claims, then prove possession of the key in cnf
const presentation = createPresentation(sdJwt, ['designation', 'department']); // <JWT>~<D1>~<D2>~
const kbJwt = await createKeyBindingJwt({
  presentation,
  aud,
  nonce,
  sign: (data) => sign(kid, data),
});
const token = presentation + kbJwt;

// Verifier: BOTH checks, always
const credential = await verifySdJwt(token, issuerJwk);
const binding = verifyKeyBinding(token, { expectedAud, expectedNonce, now, maxAgeSeconds: 300 });
const accepted = credential.valid && credential.header?.typ === 'dc+sd-jwt' && binding.valid;
```

> **`verifyKeyBinding()` does not check the issuer's signature.** Anyone can write a credential with their own key in
> `cnf` and sign a correct KB-JWT for it. Only `verifySdJwt()` on the same text makes `cnf` trustworthy; a test and the
> demo show the attack.

- **`validateHolderPublicJwk(jwk)`** is the one check of a holder key, used by the issuer, the wallet and the verifier.
  It returns exactly `kty`, `crv`, `x`, `y` and drops other public members, or throws `HolderJwkError`: `NOT_A_JWK`,
  `PRIVATE_MEMBER` (`d`, `k`, `p`, `q`, `dp`, `dq`, `qi`, `oth`, whatever their value), `WRONG_KEY_TYPE`, `WRONG_CURVE`,
  `INVALID_COORDINATE` (not exactly 32 bytes of canonical Base64URL), `NOT_ON_CURVE`, `UNEXPECTED_KEY_OPS` (only
  `["verify"]`). Messages are fixed and never repeat a value.
- **`createPresentation(sdJwt, claimNames)`** keeps the issuer JWT and the named disclosures, in the credential's order.
  A name the credential cannot disclose, a name given twice, or a damaged credential throws `PresentationError`: nothing
  is left out silently.
- **`createKeyBindingJwt()`** builds header `{ typ: "kb+jwt", alg: "ES256" }` and payload `{ iat, aud, nonce, sd_hash }`.
  No private key enters the library: `sign` is a callback that returns the raw 64 bytes. `sd_hash` is SHA-256 over the
  presentation up to and including its last `~`, so the KB-JWT fits these disclosures of this credential only.
- **`verifyKeyBinding()`** never throws for a bad token and returns the first failure. The key comes from `cnf` only (a
  `jwk` in the header is ignored).

| Error                                 | Catches                                                                                            |
| ------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `MALFORMED_TOKEN`, `MALFORMED_CLAIMS` | unreadable parts; `iat`, `aud`, `nonce`, `sd_hash` missing or of another type (an `aud` array too) |
| `KEY_BINDING_MISSING`                 | a credential without a KB-JWT (a copied one)                                                       |
| `INVALID_HOLDER_KEY`                  | no usable key in `cnf`                                                                             |
| `UNSUPPORTED_ALGORITHM`, `WRONG_TYPE` | `alg` other than ES256; `typ` other than `kb+jwt`; `crit`                                          |
| `INVALID_SIGNATURE`                   | another key, or a changed KB-JWT                                                                   |
| `SD_HASH_MISMATCH`                    | disclosures added, removed, reordered; a KB-JWT of another credential                              |
| `WRONG_AUDIENCE`, `WRONG_NONCE`       | a KB-JWT relayed to another verifier, or replayed                                                  |
| `STALE`, `FROM_FUTURE`                | older than `maxAgeSeconds` or past `exp`; `iat` or `nbf` ahead by more than 60 s                   |

The verifier must remember each nonce and accept it once: the library keeps no state.

**Cross-checked** against `@sd-jwt/core` in both directions (its KB-JWTs pass `verifyKeyBinding()`, ours pass its verifier)
and against the SD-JWT+KB example of RFC 9901 section 5.2.

## Decoding and checking disclosures (`decodeDisclosures`)

Runs on Node.js **and** the phone. It is the single place disclosures are
checked: `verifySdJwt` uses it too.

```ts
import { decodeDisclosures, validateDisclosures } from '@univault/crypto-core';

const r = decodeDisclosures(sdJwt); // reads _sd from the token's payload
r.disclosures; // [{ salt, name, value, digest, encoded }] – only those that passed
r.errors; // [{ index, code, message }] – one per rejected disclosure
r.undisclosedDigests; // claims the holder did not reveal
```

For each disclosure it does the following:

1. Base64URL-decodes it.
2. Checks that it is a `[salt, name, value]` array with a non-empty string salt
   and name.
3. Recalculates its SHA-256 digest and requires that digest to be in `_sd`.

It also rejects:

- **`DUPLICATE_DISCLOSURE`:** the same disclosure sent twice.
- **`DUPLICATE_CLAIM_NAME`:** two disclosures for one claim.
- **`CLAIM_NAME_CONFLICT`:** a disclosure that would overwrite a visible claim.
- **`RESERVED_CLAIM_NAME`:** reserved names (`_sd`, `...`, `_sd_alg`).
- **`UNSUPPORTED_HASH_ALGORITHM`:** any `_sd_alg` other than `sha-256`.
- **`MALFORMED_DISCLOSURE`:** anything that doesn't decode to the required array.
- **`DISCLOSURE_NOT_IN_SD`:** a tampered or forged disclosure whose digest isn't
  in `_sd`.

`decodeDisclosures` does **not** check the issuer signature. Without that check,
`_sd` itself could be fake, so use `verifySdJwt` whenever trust matters.

## Benchmark (`npm run bench`)

Runs the operations of the wallet's crypto benchmark on Node.js, each checked against published vectors first, and prints the same table and JSON as
the phone ([mobile-crypto-performance.md](../docs/testing/mobile-crypto-performance.md)). `npm run bench -- --runs 100` changes the number of runs. The credential check is
the wallet's own file (`wallet/src/offers/verify-credential.ts`, loaded by type stripping); native hash and AES are Node's. Exit code 1 if a check
fails. `npm run bench:fixtures` makes new synthetic credentials (throwaway issuer key; then run Prettier). The private key in `src/bench/vectors.ts` is the
published one of RFC 6979 A.2.5: never use it for anything else.

## Base64url of bytes (`bytesToBase64Url`, `base64UrlToBytes`)

Runs on Node.js **and** the phone. The same encoder `@sd-jwt/core` uses, without padding. The
decoder is our own (table-based, several times faster, the same answers) and refuses anything that is not base64url; its error never repeats the input. The wallet's
key manager uses both ([holder-keys.md](../docs/security/holder-keys.md)).

## Holder key thumbprints (`computeEcJwkThumbprint`)

Runs on Node.js **and** the phone (pure JavaScript, no `node:crypto`).

```ts
import { computeEcJwkThumbprint } from '@univault/crypto-core';

const thumbprint = computeEcJwkThumbprint({ kty: 'EC', crv: 'P-256', x, y });
// e.g. "cn-I_WNMClehiVp51i_0VpOENW1upEerA8sEam5hn-s" (43-character Base64URL)
```

- **What it is:** the RFC 7638 JWK thumbprint, i.e. SHA-256 over
  `{"crv","kty","x","y"}` in that order, Base64URL-encoded.
- **Where it is used:** the backend stores the thumbprint of the wallet key in
  a credential's `cnf.jwk` as `holder_key_thumbprint`. The wallet can compute
  the same value to identify its key.
- **Other members** (`kid`, `alg`, `use`, even `d`) are ignored. The function
  does not check that the key is public: a key from outside goes through
  `validateHolderPublicJwk()` first.
- **Errors:** throws for a non-EC key, a missing `crv`, `x` or `y`, or
  coordinates that are not Base64URL.
- **RSA keys:** use `computeRsaJwkThumbprint` from `./node`. Issuer `kid`s are
  computed with it.
