/**
 * Independent verification (Decision 049, Step 3): the presentation the wallet builds is checked by a second,
 * unrelated SD-JWT implementation, @meeco/sd-jwt (Apache-2.0, a DEV dependency of the wallet only: never imported
 * from src/ or app/, so it is not in the app bundle). @sd-jwt/core is not used here because crypto-core already
 * depends on it at run time, so it would not be independent.
 *
 * Every case runs through both verifiers: UniVault (crypto-core verifySdJwt() + verifyKeyBinding(), what the
 * backend's presentation-verification.ts uses) and Meeco (verifySDJWT() with node:crypto callbacks). Meeco does not
 * check aud or nonce itself (its options have no such fields); they are read from its decodeSDJWT() and compared
 * here, as a verifier using Meeco would have to.
 */
import {
  createHash,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  sign,
  verify,
  type JsonWebKey,
  type KeyObject,
} from 'node:crypto';
import { decodeSDJWT, verifySDJWT } from '@meeco/sd-jwt';
import { verifyKeyBinding, verifySdJwt } from '@univault/crypto-core';
import { mintAuthProof } from '../src/security/auth-proof';
import { createKey, getPublicJwk } from '../src/security/keys';
import { buildPresentation } from '../src/verifier/share';
import { b64, issueSdJwt, issuerJwk, otherRsa } from './receive-helpers';
import { CLIENT_ID, NONCE } from './request-helpers';

const CLAIMS = {
  full_name: 'Zyx Interop Person',
  employee_id: 'ZX-27182',
  designation: 'Clerk',
  department: 'Zyx Hidden Department',
};
const SELECTED = ['full_name', 'designation'];

const issuerKey = createPublicKey({ key: issuerJwk as JsonWebKey, format: 'jwk' });

/** Meeco's callbacks, all node:crypto. */
const issuerVerifier = async (compactJwt: string) => {
  const [h, p, s] = compactJwt.split('.');
  return verify('sha256', Buffer.from(`${h}.${p}`), issuerKey, Buffer.from(s!, 'base64url'));
};
const kbVerifier = async (kbJwt: string, jwk: object) => {
  const [h, p, s] = kbJwt.split('.');
  return verify(
    'sha256',
    Buffer.from(`${h}.${p}`),
    { key: createPublicKey({ key: jwk as JsonWebKey, format: 'jwk' }), dsaEncoding: 'ieee-p1363' },
    Buffer.from(s!, 'base64url'),
  );
};
const getHasher = async (alg: string) => {
  if (alg !== 'sha-256') throw new Error(`unsupported ${alg}`);
  return (data: string) => createHash('sha256').update(data).digest('base64url');
};

interface Verdict {
  ok: boolean;
  claims?: Record<string, unknown> | undefined;
  error?: string;
}

async function byMeeco(presentation: string): Promise<Verdict> {
  try {
    const claims = (await verifySDJWT(presentation, issuerVerifier, getHasher, {
      kb: { verifier: kbVerifier },
    })) as Record<string, unknown>;
    // Meeco leaves aud and nonce to the caller.
    const kb = decodeSDJWT(presentation).keyBindingJWT;
    const kbPayload = JSON.parse(Buffer.from(kb!.split('.')[1]!, 'base64url').toString()) as {
      aud?: unknown;
      nonce?: unknown;
    };
    if (kbPayload.aud !== CLIENT_ID) return { ok: false, error: 'aud (checked by the caller)' };
    if (kbPayload.nonce !== NONCE) return { ok: false, error: 'nonce (checked by the caller)' };
    return { ok: true, claims };
  } catch (error) {
    return { ok: false, error: (error as Error).message };
  }
}

/** Meeco alone, without the caller's aud/nonce checks. */
async function meecoLibraryOnly(presentation: string): Promise<boolean> {
  try {
    await verifySDJWT(presentation, issuerVerifier, getHasher, { kb: { verifier: kbVerifier } });
    return true;
  } catch {
    return false;
  }
}

async function byUniVault(presentation: string): Promise<Verdict> {
  const now = Math.floor(Date.now() / 1000);
  const sdJwt = await verifySdJwt(presentation, issuerJwk);
  if (!sdJwt.valid) return { ok: false, error: sdJwt.errors.join(',') };
  const kb = verifyKeyBinding(presentation, {
    expectedAud: CLIENT_ID,
    expectedNonce: NONCE,
    now,
    maxAgeSeconds: 300,
  });
  if (!kb.valid) return { ok: false, error: kb.error };
  return { ok: true, claims: sdJwt.claims };
}

/** The wallet's real presentation (keys.ts + share.ts). */
async function walletPresentation() {
  const { kid } = await createKey('credential');
  const holderJwk = await getPublicJwk(kid);
  const sdJwt = issueSdJwt(holderJwk, { claims: CLAIMS });
  return buildPresentation({
    sdJwt,
    holderKid: kid,
    claimNames: SELECTED,
    clientId: CLIENT_ID,
    nonce: NONCE,
    proof: mintAuthProof({ nonce: NONCE, signatures: 1, now: Date.now() }),
  });
}

/**
 * Forged presentations need a KB-JWT signed over whatever was changed, so these are made by hand with a node:crypto
 * holder key (the wallet would never build them).
 */
const holder = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const holderJwk = holder.publicKey.export({ format: 'jwk' });

function kbJwt(
  presentation: string,
  overrides: Record<string, unknown> = {},
  header: object = { typ: 'kb+jwt', alg: 'ES256' },
  key: KeyObject = holder.privateKey,
): string {
  const payload = {
    iat: Math.floor(Date.now() / 1000),
    aud: CLIENT_ID,
    nonce: NONCE,
    sd_hash: createHash('sha256').update(presentation).digest('base64url'),
    ...overrides,
  };
  const input = `${b64(header)}.${b64(payload)}`;
  return `${input}.${sign('sha256', Buffer.from(input), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`;
}

/** Issuer JWT + the chosen disclosures + "~" (what createPresentation() returns). */
function select(sdJwt: string, names: string[]): string {
  const [jwt, ...rest] = sdJwt.split('~');
  const chosen = rest
    .filter(Boolean)
    .filter((d) =>
      names.includes((JSON.parse(Buffer.from(d, 'base64url').toString()) as string[])[1]!),
    );
  return `${jwt}~${chosen.map((d) => `${d}~`).join('')}`;
}

const signed = (
  presentation: string,
  ...args: Parameters<typeof kbJwt> extends [string, ...infer R] ? R : never
) => presentation + kbJwt(presentation, ...args);

describe('a presentation the wallet built: both verifiers accept it', () => {
  it('issuer signature, disclosures, KB-JWT signature, aud, nonce and sd_hash all check out in both', async () => {
    const presentation = await walletPresentation();
    const meeco = await byMeeco(presentation);
    const univault = await byUniVault(presentation);
    expect(meeco).toMatchObject({ ok: true });
    expect(univault).toMatchObject({ ok: true });
    for (const name of SELECTED) {
      expect(meeco.claims![name]).toBe(CLAIMS[name as keyof typeof CLAIMS]);
      expect(univault.claims![name]).toBe(CLAIMS[name as keyof typeof CLAIMS]);
    }
    for (const hidden of ['employee_id', 'department']) {
      expect(meeco.claims).not.toHaveProperty(hidden);
      expect(univault.claims).not.toHaveProperty(hidden);
    }
    // Meeco's own reading of the KB-JWT: the values it hands to the caller.
    const { keyBindingJWT, disclosures } = decodeSDJWT(presentation);
    expect(disclosures.map((d) => d.key).sort()).toEqual([...SELECTED].sort());
    const kbPayload = JSON.parse(
      Buffer.from(keyBindingJWT!.split('.')[1]!, 'base64url').toString(),
    ) as Record<string, unknown>;
    expect(kbPayload).toMatchObject({ aud: CLIENT_ID, nonce: NONCE });
  });

  it('a hand-made presentation (node:crypto holder key) is accepted by both too: the baseline for the forgeries', async () => {
    const presentation = signed(select(issueSdJwt(holderJwk, { claims: CLAIMS }), SELECTED));
    expect(await byMeeco(presentation)).toMatchObject({ ok: true });
    expect(await byUniVault(presentation)).toMatchObject({ ok: true });
  });
});

describe('forgeries: both verifiers refuse each one', () => {
  const sdJwt = () => issueSdJwt(holderJwk, { claims: CLAIMS });

  const cases: [string, () => Promise<string> | string][] = [
    [
      'KB-JWT signature changed',
      async () => {
        const p = await walletPresentation();
        // flip one bit of a signature BYTE (the last base64url character also holds unused padding bits)
        const dot = p.lastIndexOf('.');
        const signature = Buffer.from(p.slice(dot + 1), 'base64url');
        signature[10] = signature[10]! ^ 0x01;
        return `${p.slice(0, dot + 1)}${signature.toString('base64url')}`;
      },
    ],
    [
      'KB-JWT signed by another key than cnf.jwk',
      () => {
        const other = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey;
        const p = select(sdJwt(), SELECTED);
        return p + kbJwt(p, {}, undefined, other);
      },
    ],
    [
      'sd_hash over other disclosures',
      () => {
        const p = select(sdJwt(), SELECTED);
        return (
          p +
          kbJwt(p, {
            sd_hash: createHash('sha256')
              .update(select(sdJwt(), ['full_name']))
              .digest('base64url'),
          })
        );
      },
    ],
    [
      'a disclosure added after signing the KB-JWT',
      () => {
        const full = sdJwt();
        const p = select(full, SELECTED);
        const kb = kbJwt(p);
        return `${select(full, [...SELECTED, 'department'])}${kb}`;
      },
    ],
    [
      'a disclosure with a changed value (its digest is not in _sd), KB re-signed',
      () => {
        const p = select(sdJwt(), ['full_name']);
        const forged = b64([randomBytes(16).toString('base64url'), 'designation', 'Director']);
        return signed(`${p}${forged}~`);
      },
    ],
    [
      'issuer JWT signed by another key',
      () =>
        signed(
          select(
            issueSdJwt(holderJwk, { claims: CLAIMS, signWith: otherRsa.privateKey }),
            SELECTED,
          ),
        ),
    ],
    [
      'expired credential',
      () => {
        const now = Math.floor(Date.now() / 1000);
        return signed(
          select(issueSdJwt(holderJwk, { claims: CLAIMS, payload: { exp: now - 3600 } }), SELECTED),
        );
      },
    ],
    [
      'KB-JWT typ is not kb+jwt',
      () => signed(select(sdJwt(), SELECTED), {}, { typ: 'JWT', alg: 'ES256' }),
    ],
    [
      'KB-JWT too old',
      () => signed(select(sdJwt(), SELECTED), { iat: Math.floor(Date.now() / 1000) - 3600 }),
    ],
    [
      'aud is another verifier',
      () => signed(select(sdJwt(), SELECTED), { aud: 'verifier_attestation:other.example' }),
    ],
    [
      'aud is only the host part of client_id',
      () =>
        signed(select(sdJwt(), SELECTED), { aud: CLIENT_ID.replace(/^verifier_attestation:/, '') }),
    ],
    [
      'nonce is another requestâ€™s',
      () => signed(select(sdJwt(), SELECTED), { nonce: 'another-nonce-0123456789' }),
    ],
    ['no KB-JWT at all', () => select(sdJwt(), SELECTED)],
  ];

  it.each(cases)('%s', async (_name, make) => {
    const presentation = await make();
    const meeco = await byMeeco(presentation);
    const univault = await byUniVault(presentation);
    expect({ meeco: meeco.ok, univault: univault.ok }).toEqual({ meeco: false, univault: false });
  });

  it('what Meeco itself checks, and what it leaves to the caller (aud, nonce)', async () => {
    const p = select(sdJwt(), SELECTED);
    expect(await meecoLibraryOnly(p + kbJwt(p))).toBe(true);
    // Not checked by the library: a verifier using Meeco must compare these itself (byMeeco() does).
    expect(
      await meecoLibraryOnly(p + kbJwt(p, { aud: 'verifier_attestation:other.example' })),
    ).toBe(true);
    expect(await meecoLibraryOnly(p + kbJwt(p, { nonce: 'another-nonce-0123456789' }))).toBe(true);
    // Checked by the library.
    expect(await meecoLibraryOnly(p + kbJwt(p, { sd_hash: 'AAAA' }))).toBe(false);
    expect(await meecoLibraryOnly(p + kbJwt(p, {}, { typ: 'JWT', alg: 'ES256' }))).toBe(false);
  });
});
