/**
 * What is measured: the same list on a phone and on a PC. The cryptography of crypto-core is called directly; what
 * belongs to a platform (native hash and AES, the PIN hash, the wallet's own verification) is passed in.
 */
import { p256 } from '@noble/curves/nist.js';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import { base64UrlToBytes, bytesToBase64Url } from '../common/base64url.js';
import { SALT_BYTES, type IssuerPublicJwk } from '../common/constants.js';
import { decodeSdJwt } from '../common/decode.js';
import { decodeDisclosures, disclosureDigest } from '../common/disclosures.js';
import { sha256Hasher } from '../common/hash.js';
import { verifyEs256, type HolderPublicJwk } from '../common/holder-key.js';
import { computeEcJwkThumbprint } from '../common/jwk-thumbprint.js';
import { verifyKeyBinding } from '../common/key-binding.js';
import { createPresentation, type HolderSigner } from '../common/presentation.js';
import { verifyRs256, type RsaPublicKeyInput } from '../common/rs256.js';
import { EMPLOYMENT, ISSUER_JWK, KYC, RS256, type CredentialFixture } from './fixtures.js';
import { PORTRAIT_BYTES, portraitDisclosure, syntheticBytes } from './portrait.js';
import { assertCheck, type Operation, type UnavailableOperation } from './runner.js';
import { TARGETS, type Target } from './targets.js';
import {
  BASE64URL_VECTORS,
  RFC6979_HOLDER_JWK,
  RFC6979_SAMPLE,
  rfc6979Secret,
  RFC9901_POLICY,
  RFC9901_PRESENTATION,
  SCRYPT_VECTOR,
  SHA256_VECTORS,
} from './vectors.js';

/** Between the credentials' iat (2027) and exp (2100). */
export const FIXTURE_NOW = 1_800_000_000;

export interface ScryptParams {
  N: number;
  r: number;
  p: number;
  dkLen: number;
}

/** The wallet's verifyReceivedCredential(). */
export type VerifyReceived = (
  token: string,
  expected: {
    issuer: string;
    vct: string;
    keys: readonly IssuerPublicJwk[];
    holderKey: HolderPublicJwk & { kid: string; alg: 'ES256'; use: 'sig' };
    now: number;
  },
) => Promise<{ credentialId: string; disclosed: { name: string }[] } | null>;

/** Something this platform may not have: the reason, if so. */
export type Optional<T> = T | { unavailable: string };

export interface AesGcm {
  encrypt: (
    key: Uint8Array,
    nonce: Uint8Array,
    plaintext: Uint8Array,
    aad: Uint8Array,
  ) => Promise<Uint8Array>;
  decrypt: (
    key: Uint8Array,
    nonce: Uint8Array,
    ciphertextWithTag: Uint8Array,
    aad: Uint8Array,
  ) => Promise<Uint8Array>;
}

export interface BenchmarkPlatform {
  randomBytes: (length: number) => Uint8Array;
  nativeSha256: Optional<(data: Uint8Array) => Promise<Uint8Array>>;
  aesGcm: Optional<AesGcm>;
  /** A whole vault file: nonce, AES, Base64URL, JSON. */
  vaultFile: Optional<{
    seal: (text: string) => Promise<string>;
    open: (content: string) => Promise<string>;
  }>;
  scrypt: (password: string, salt: string, params: ScryptParams) => Promise<Uint8Array>;
  /** One PIN hash, with the parameters in use, of throwaway data. */
  pinHash: () => Promise<unknown>;
  pinParams: ScryptParams;
  verifyReceived: VerifyReceived;
  /** Wycheproof (the wallet's fixtures/rs256-vectors.ts). */
  rs256Key: RsaPublicKeyInput;
  rs256Vectors: readonly { valid: boolean; msg: string; sig: string }[];
  /** GCM specification test cases 13 to 16 (the wallet's vault/gcm-vectors.ts). */
  gcmVectors: readonly {
    key: string;
    iv: string;
    plaintext: string;
    aad: string;
    ciphertext: string;
    tag: string;
  }[];
}

const utf8 = new TextEncoder();

/** The compact SD-JWT of a fixture, with its 40 KB portrait. */
export function fixtureCredential(fixture: CredentialFixture): string {
  const disclosures: string[] = [...fixture.disclosures];
  disclosures.splice(fixture.portraitIndex, 0, portraitDisclosure(fixture.portraitSalt));
  return [fixture.jwt, ...disclosures, ''].join('~');
}

/** ES256 exactly as the wallet's key manager does it, with the published key. */
const signWithPublishedKey = (data: Uint8Array): Uint8Array =>
  p256.sign(data, rfc6979Secret(), { prehash: true, format: 'compact' });

const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => bytesToHex(a) === bytesToHex(b);

type Timed = Pick<Operation, 'run' | 'check'> & Partial<Operation>;

export function createOperations(
  platform: BenchmarkPlatform,
): (Operation | UnavailableOperation)[] {
  const operations: (Operation | UnavailableOperation)[] = [];
  const add = (id: string, label: string, operation: Timed) =>
    operations.push({ id, label, ...operation });
  /** `make` only runs when the platform has it. */
  const addOptional = <T extends object>(
    id: string,
    label: string,
    part: Optional<T>,
    make: (part: T) => Timed,
  ) => {
    if ('unavailable' in part) operations.push({ id, label, unavailable: part.unavailable });
    else add(id, label, make(part));
  };

  const large = syntheticBytes(PORTRAIT_BYTES);
  const employment = fixtureCredential(EMPLOYMENT);
  const kyc = fixtureCredential(KYC);
  const disclosure = EMPLOYMENT.disclosures[1]!;
  const disclosureBytes = utf8.encode(disclosure);

  // --- SHA-256
  const checkJsSha = () => {
    for (const { text, hex } of SHA256_VECTORS) {
      assertCheck(bytesToHex(sha256Hasher(text)) === hex, 'SHA-256 vector');
    }
  };
  add('sha256-js-disclosure', 'SHA-256 of a disclosure (JavaScript)', {
    batch: 20,
    target: TARGETS.sha256Disclosure,
    check: checkJsSha,
    run: () => disclosureDigest(disclosure),
  });
  add('sha256-js-40kb', 'SHA-256 of 40 KB (JavaScript)', {
    check: checkJsSha,
    run: () => sha256Hasher(large.buffer as ArrayBuffer),
  });
  for (const [id, label, data, batch] of [
    ['sha256-native-disclosure', 'SHA-256 of a disclosure (native)', disclosureBytes, 20],
    ['sha256-native-40kb', 'SHA-256 of 40 KB (native)', large, 1],
  ] as const) {
    addOptional(id, label, platform.nativeSha256, (sha256) => ({
      batch,
      check: async () => {
        for (const { text, hex } of SHA256_VECTORS) {
          assertCheck(bytesToHex(await sha256(utf8.encode(text))) === hex, 'SHA-256 vector');
        }
        assertCheck(
          sameBytes(await sha256(large), sha256Hasher(large.buffer as ArrayBuffer)),
          'native and JavaScript SHA-256 agree',
        );
      },
      run: () => sha256(data),
    }));
  }

  // --- Base64URL, salts
  const largeText = bytesToBase64Url(large);
  const checkBase64Url = () => {
    for (const { hex, text } of BASE64URL_VECTORS) {
      assertCheck(bytesToBase64Url(hexToBytes(hex)) === text, 'Base64URL encoding');
      assertCheck(bytesToHex(base64UrlToBytes(text)) === hex, 'Base64URL decoding');
    }
  };
  add('base64url-encode-40kb', 'Base64URL encode 40 KB', {
    check: checkBase64Url,
    run: () => bytesToBase64Url(large),
  });
  add('base64url-decode-40kb', 'Base64URL decode 40 KB', {
    check: checkBase64Url,
    run: () => base64UrlToBytes(largeText),
  });
  const salt = () => bytesToBase64Url(platform.randomBytes(SALT_BYTES));
  add('salt', 'Salt (128 random bits)', {
    batch: 20,
    check: () => {
      const [a, b] = [salt(), salt()];
      assertCheck(a.length === 22 && b.length === 22 && a !== b, 'two different 128-bit salts');
    },
    run: salt,
  });

  // --- Decoding
  for (const [id, name, fixture, token] of [
    ['employment', 'Employment', EMPLOYMENT, employment],
    ['kyc', 'KYC', KYC, kyc],
  ] as const) {
    const sameNames = (names: string[]) =>
      names.length === fixture.claimNames.length &&
      fixture.claimNames.every((claim) => names.includes(claim));
    add(`decode-${id}`, `Decode SD-JWT (${name}, 40 KB portrait)`, {
      check: async () => {
        const { disclosures, payload, claims } = await decodeSdJwt(token);
        assertCheck(
          sameNames(disclosures.map((d) => d.name)) &&
            payload.vct === fixture.vct &&
            String(claims.portrait).length === 54_639,
          'decoded credential',
        );
      },
      run: () => decodeSdJwt(token),
    });
    add(`disclosures-${id}`, `Decode and check disclosures (${name}, 40 KB portrait)`, {
      check: () => {
        const { valid, disclosures } = decodeDisclosures(token);
        assertCheck(valid && sameNames(disclosures.map((d) => d.name)), 'disclosures');
      },
      run: () => decodeDisclosures(token),
    });
  }

  // --- RS256
  for (const { bits, key, message, signature } of RS256) {
    const data = utf8.encode(message);
    const bytes = base64UrlToBytes(signature);
    add(`rs256-verify-${bits}`, `RS256 verify (${bits} bits)`, {
      target: TARGETS.rs256Verify,
      check: () => {
        for (const { valid, msg, sig } of platform.rs256Vectors) {
          const answer = verifyRs256(platform.rs256Key, hexToBytes(msg), hexToBytes(sig));
          assertCheck(answer === valid, 'RSA vector');
        }
        assertCheck(verifyRs256(key, data, bytes), 'OpenSSL signature');
        assertCheck(!verifyRs256(key, utf8.encode(`${message}.`), bytes), 'changed message');
      },
      run: () => verifyRs256(key, data, bytes),
    });
  }

  // --- ES256
  const es256Data = utf8.encode(RFC6979_SAMPLE.message);
  const es256Signature = hexToBytes(RFC6979_SAMPLE.signature);
  const generate = () => {
    const seed = platform.randomBytes(48);
    const secret = p256.utils.randomSecretKey(seed);
    const point = p256.getPublicKey(secret, false);
    const jwk: HolderPublicJwk = {
      kty: 'EC',
      crv: 'P-256',
      x: bytesToBase64Url(point.subarray(1, 33)),
      y: bytesToBase64Url(point.subarray(33, 65)),
    };
    return { secret, jwk, kid: computeEcJwkThumbprint(jwk) };
  };
  add('es256-keygen', 'ES256 key pair and thumbprint (not stored)', {
    runClass: 'keygen',
    check: () => {
      const { secret, jwk } = generate();
      const signature = p256.sign(es256Data, secret, { prehash: true, format: 'compact' });
      assertCheck(verifyEs256(jwk, es256Data, signature), 'a new key signs and verifies');
      const published = p256.getPublicKey(rfc6979Secret(), false);
      assertCheck(
        bytesToBase64Url(published.subarray(1, 33)) === RFC6979_HOLDER_JWK.x &&
          bytesToBase64Url(published.subarray(33, 65)) === RFC6979_HOLDER_JWK.y,
        'RFC 6979 public key',
      );
    },
    run: generate,
  });
  add('es256-sign', 'ES256 sign', {
    check: () => {
      const signature = signWithPublishedKey(es256Data);
      // the RFC prints the other of the two valid s (n - s): noble normalises to the low one
      assertCheck(
        sameBytes(signature.subarray(0, 32), es256Signature.subarray(0, 32)) &&
          verifyEs256(RFC6979_HOLDER_JWK, es256Data, signature),
        'RFC 6979 signature',
      );
    },
    run: () => signWithPublishedKey(es256Data),
  });
  add('es256-verify', 'ES256 verify', {
    check: () => {
      assertCheck(verifyEs256(RFC6979_HOLDER_JWK, es256Data, es256Signature), 'RFC 6979 signature');
      assertCheck(
        !verifyEs256(RFC6979_HOLDER_JWK, utf8.encode('samplf'), es256Signature),
        'changed message',
      );
    },
    run: () => verifyEs256(RFC6979_HOLDER_JWK, es256Data, es256Signature),
  });

  // --- Presentation
  const chosen = ['designation', 'department'];
  const policy = {
    expectedAud: 'https://verifier.example',
    expectedNonce: 'benchmark-nonce',
    now: FIXTURE_NOW,
    maxAgeSeconds: 300,
  };
  const present = (signer: HolderSigner) =>
    createPresentation({
      sdJwt: employment,
      select: { claims: chosen },
      signer,
      nonce: policy.expectedNonce,
      audience: policy.expectedAud,
      issuedAt: FIXTURE_NOW,
    });
  const holderSigner: HolderSigner = {
    alg: 'ES256',
    publicJwk: RFC6979_HOLDER_JWK,
    sign: signWithPublishedKey,
  };
  // the selection alone (parse, digests, choice, sd_hash): a signer that does no ECDSA
  const noSignature = new Uint8Array(64);
  const selectionOnly: HolderSigner = { ...holderSigner, sign: () => noSignature };
  add('presentation', 'Choose 2 claims (40 KB portrait kept back)', {
    check: async () => {
      const shown = await present(selectionOnly);
      const { valid, disclosures } = decodeDisclosures(shown.slice(0, shown.lastIndexOf('~') + 1));
      const names = disclosures.map(({ name }) => name).sort();
      assertCheck(valid && names.join() === 'department,designation', 'the two chosen claims');
    },
    run: () => present(selectionOnly),
  });
  add('kb-jwt-create', 'createPresentation: 2 claims + KB-JWT', {
    target: TARGETS.kbJwtCreate,
    check: async () =>
      assertCheck(
        verifyKeyBinding(await present(holderSigner), policy).valid,
        'own KB-JWT verifies',
      ),
    run: () => present(holderSigner),
  });
  let withKb = '';
  add('kb-jwt-verify', 'KB-JWT verify (verifyKeyBinding)', {
    check: async () => {
      assertCheck(
        verifyKeyBinding(RFC9901_PRESENTATION, RFC9901_POLICY).valid,
        'RFC 9901 section 5.2 example',
      );
      const other = { ...RFC9901_POLICY, expectedNonce: 'other' };
      assertCheck(!verifyKeyBinding(RFC9901_PRESENTATION, other).valid, 'wrong nonce');
      withKb = await present(holderSigner);
    },
    run: () => verifyKeyBinding(withKb, policy),
  });

  // --- AES-256-GCM
  const aesKey = syntheticBytes(32);
  const nonceOf = () => platform.randomBytes(12);
  const noAad = new Uint8Array(0);
  const checkGcm = async ({ encrypt, decrypt }: AesGcm) => {
    for (const v of platform.gcmVectors) {
      const [key, iv, aad] = [hexToBytes(v.key), hexToBytes(v.iv), hexToBytes(v.aad)];
      const sealed = await encrypt(key, iv, hexToBytes(v.plaintext), aad);
      assertCheck(bytesToHex(sealed) === v.ciphertext + v.tag, 'GCM vector, encryption');
      const opened = await decrypt(key, iv, hexToBytes(v.ciphertext + v.tag), aad);
      assertCheck(bytesToHex(opened) === v.plaintext, 'GCM vector, decryption');
    }
  };
  addOptional(
    'aes-gcm-encrypt-40kb',
    'AES-256-GCM encrypt 40 KB (native)',
    platform.aesGcm,
    (aes) => ({
      target: TARGETS.aesGcm40Kb,
      check: () => checkGcm(aes),
      run: () => aes.encrypt(aesKey, nonceOf(), large, noAad),
    }),
  );
  addOptional(
    'aes-gcm-decrypt-40kb',
    'AES-256-GCM decrypt 40 KB (native)',
    platform.aesGcm,
    (aes) => {
      const nonce = nonceOf();
      let sealed: Uint8Array = noAad;
      return {
        target: TARGETS.aesGcm40Kb,
        check: async () => {
          await checkGcm(aes);
          sealed = await aes.encrypt(aesKey, nonce, large, noAad);
          const opened = await aes.decrypt(aesKey, nonce, sealed, noAad);
          assertCheck(sameBytes(opened, large), '40 KB round trip');
        },
        run: () => aes.decrypt(aesKey, nonce, sealed, noAad),
      };
    },
  );
  const fileText = largeText.slice(0, PORTRAIT_BYTES);
  addOptional('vault-seal-40kb', 'Vault file: seal 40 KB', platform.vaultFile, (file) => ({
    check: async () =>
      assertCheck((await file.open(await file.seal(fileText))) === fileText, 'vault round trip'),
    run: () => file.seal(fileText),
  }));
  addOptional('vault-open-40kb', 'Vault file: open 40 KB', platform.vaultFile, (file) => {
    let content = '';
    return {
      check: async () => {
        content = await file.seal(fileText);
        assertCheck((await file.open(content)) === fileText, 'vault round trip');
      },
      run: () => file.open(content),
    };
  });

  // --- PIN hash
  const { N, r, p } = platform.pinParams;
  add('scrypt-pin', `scrypt PIN hash (N=${N}, r=${r}, p=${p})`, {
    runClass: 'scrypt',
    target: TARGETS.scryptPin,
    check: async () => {
      const { password, salt: vectorSalt, params, hex } = SCRYPT_VECTOR;
      const hash = await platform.scrypt(password, vectorSalt, params);
      assertCheck(bytesToHex(hash) === hex, 'RFC 7914 vector');
    },
    run: platform.pinHash,
  });

  // --- The whole verification of a received credential
  for (const [id, name, fixture, token] of [
    ['employment', 'Employment', EMPLOYMENT, employment],
    ['kyc', 'KYC', KYC, kyc],
  ] as const) {
    const expected = {
      issuer: fixture.issuer,
      vct: fixture.vct,
      keys: [ISSUER_JWK],
      holderKey: {
        ...RFC6979_HOLDER_JWK,
        kid: computeEcJwkThumbprint(RFC6979_HOLDER_JWK),
        alg: 'ES256' as const,
        use: 'sig' as const,
      },
      now: FIXTURE_NOW,
    };
    add(`verify-received-${id}`, `Verify received credential (${name}, 40 KB portrait)`, {
      target: TARGETS.verifyCredential satisfies Target,
      check: async () => {
        const verified = await platform.verifyReceived(token, expected);
        assertCheck(
          verified?.disclosed.length === fixture.claimNames.length,
          'credential accepted',
        );
        const changed = token.replace(fixture.disclosures[0]!, fixture.disclosures[1]!);
        assertCheck(
          (await platform.verifyReceived(changed, expected)) === null,
          'changed credential',
        );
        const other = { ...expected, issuer: 'https://other.example' };
        assertCheck((await platform.verifyReceived(token, other)) === null, 'another issuer');
      },
      run: () => platform.verifyReceived(token, expected),
    });
  }
  return operations;
}
