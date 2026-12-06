/**
 * createPresentation() (Decision 065): THE builder of SD-JWT+KB presentations. Exact disclosures, order and encoding,
 * nested and array selection with their parents, every refusal with its code, the KB-JWT exactly as specified (sd_hash
 * recomputed independently with node:crypto), and a property test over random credentials and subsets.
 */
import { createHash, createSign, generateKeyPairSync, randomBytes, verify } from 'node:crypto';
import fc from 'fast-check';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  createPresentation,
  createPresentationWithDetails,
  createSdJwt,
  CreatePresentationError,
  formatClaimPath,
  generateIssuerKeys,
  MAX_PRESENTATION_PARAMETER_LENGTH,
  parseClaimPath,
  PresentationError,
  processDisclosures,
  signerFromPrivateJwkForTesting,
  verifyKeyBinding,
  verifySdJwt,
  type CreatePresentationErrorCode,
  type CreatePresentationInput,
  type HolderSigner,
  type IssuerKeyPair,
  type PrivateEcJwkForTesting,
} from '../src/node/index.js';
import { HOLDER, newHolder, type TestHolder } from './holder.js';

const NOW = 1_796_000_000;
const AUD = 'verifier_attestation:https://verifier.example/univault';
const NONCE = 'n-0S6_WzA2Mj-synthetic-presentation';
const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
const dec = (part: string) =>
  JSON.parse(Buffer.from(part, 'base64url').toString()) as Record<string, unknown>;
const digestOf = (encoded: string) => createHash('sha256').update(encoded).digest('base64url');
const salt = () => randomBytes(16).toString('base64url');
const signerOf = (holder: TestHolder = HOLDER): HolderSigner => ({
  alg: 'ES256',
  publicJwk: holder.jwk,
  sign: holder.sign,
});
const partsOf = (presentation: string) => {
  const parts = presentation.split('~');
  return { jwt: parts[0]!, disclosures: parts.slice(1, -1), kb: parts.at(-1)! };
};
const withoutKb = (text: string) => text.slice(0, text.lastIndexOf('~') + 1);
const codeOf = async (promise: Promise<unknown>): Promise<string> => {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(CreatePresentationError);
    expect(error).toBeInstanceOf(PresentationError);
    return (error as CreatePresentationError).code;
  }
  throw new Error('expected a refusal');
};

let issuer: IssuerKeyPair;

/** An RS256 issuer JWT over `payload` and the SD-JWT with `disclosures` in this order. */
function issue(payload: Record<string, unknown>, disclosures: string[]): string {
  const input = `${b64({ alg: 'RS256', typ: 'dc+sd-jwt', kid: issuer.kid })}.${b64(payload)}`;
  const signature = createSign('RSA-SHA256').update(input).sign(issuer.privateKeyPem, 'base64url');
  return [`${input}.${signature}`, ...disclosures, ''].join('~');
}
const property = (name: string, value: unknown) => b64([salt(), name, value]);
const element = (value: unknown) => b64([salt(), value]);

/**
 * A credential with every kind RFC 9901 allows: flat claims, a disclosable object with disclosable members (address),
 * a plain array of disclosable elements (nationalities), a disclosable array of disclosable elements (degrees), plain
 * claims, decoy digests at the top, in an object and in an array.
 */
function nestedWorld(holderJwk = HOLDER.jwk) {
  const d = {
    given: property('given_name', 'Synthetic'),
    family: property('family_name', 'Person'),
    street: property('street', '1 Synthetic Road'),
    city: property('city', 'Kandy'),
    nat0: element('LK'),
    nat1: element('IN'),
    deg0: element('BSc'),
  };
  const address = property('address', {
    _sd: [digestOf(d.street), digestOf(d.city), digestOf(b64('decoy-a'))],
    country: 'LK',
  });
  const degrees = property('degrees', [{ '...': digestOf(d.deg0) }]);
  const payload = {
    iss: 'https://issuer.synthetic.example',
    vct: 'urn:univault:vct:Synthetic:1',
    iat: NOW - 100,
    exp: NOW + 100_000,
    cnf: { jwk: holderJwk },
    _sd_alg: 'sha-256',
    _sd: [
      digestOf(d.given),
      digestOf(b64('decoy-top')),
      digestOf(d.family),
      digestOf(address),
      digestOf(degrees),
    ],
    nationalities: [
      { '...': digestOf(d.nat0) },
      { '...': digestOf(b64('decoy-array')) },
      { '...': digestOf(d.nat1) },
    ],
    plain_claim: 'always visible',
  };
  // the credential's own order (not the payload's): the presentation must keep it
  const order = [d.street, d.given, d.city, address, d.nat0, d.family, d.nat1, degrees, d.deg0];
  return { d, address, degrees, payload, order, sdJwt: issue(payload, order) };
}

const input = (
  sdJwt: string,
  claims: string[],
  over: Partial<CreatePresentationInput> = {},
): CreatePresentationInput => ({
  sdJwt,
  select: { claims },
  signer: signerOf(),
  nonce: NONCE,
  audience: AUD,
  issuedAt: NOW,
  ...over,
});

let flat: string;
const FLAT = {
  iss: 'https://issuer.synthetic.example',
  vct: 'urn:univault:vct:EmploymentCredential:1',
  iat: NOW - 100,
  exp: NOW + 100_000,
  full_name: 'Synthetic Person',
  employee_id: 'SYN-0001',
  designation: 'Analyst',
  department: 'Synthetic Department',
};
const FLAT_FIELDS = ['full_name', 'employee_id', 'designation', 'department'];

beforeAll(async () => {
  issuer = await generateIssuerKeys();
  flat = await createSdJwt(
    FLAT,
    FLAT_FIELDS,
    { kid: issuer.kid, privateKey: issuer.privateKeyPem },
    { holderJwk: HOLDER.jwk },
  );
});

// ---------------------------------------------------------------------------------------------------------------------
describe('createPresentation(): the disclosures', () => {
  it('exactly the selected disclosures, nothing else, in the credential’s order and encoding', async () => {
    const { jwt, disclosures: all } = partsOf(flat);
    const presentation = await createPresentation(
      input(flat, ['designation', 'full_name']), // named in another order
    );
    const { jwt: shownJwt, disclosures } = partsOf(presentation);
    expect(shownJwt).toBe(jwt);
    const expected = all.filter((d) => ['full_name', 'designation'].includes(dec(d)[1] as string));
    expect(disclosures).toEqual(expected); // the same strings, byte for byte, in the credential's order
    const result = await verifySdJwt(presentation, issuer.publicJwk, { currentDate: NOW });
    expect(result).toMatchObject({
      valid: true,
      disclosedClaimNames: ['full_name', 'designation'],
    });
    expect(result.undisclosedCount).toBe(2);
  });

  it('all of them, none of them; duplicates are removed', async () => {
    expect(withoutKb(await createPresentation(input(flat, [...FLAT_FIELDS].reverse())))).toBe(flat);
    expect(withoutKb(await createPresentation(input(flat, [])))).toBe(`${partsOf(flat).jwt}~`);
    const twice = await createPresentationWithDetails(
      input(flat, ['full_name', 'full_name', 'full_name']),
    );
    expect(twice.disclosures).toHaveLength(1);
  });

  it('{ disclosures }: the exact strings, any order, duplicates removed, result in the credential’s order', async () => {
    const { disclosures: all } = partsOf(flat);
    const details = await createPresentationWithDetails({
      ...input(flat, []),
      select: { disclosures: [all[3]!, all[0]!, all[3]!] },
    });
    expect(details.disclosures).toEqual([all[0], all[3]]);
    expect(partsOf(details.presentation).disclosures).toEqual([all[0], all[3]]);
  });

  it('nested: a member of a disclosed object brings the object (its parent), not its siblings', async () => {
    const world = nestedWorld();
    const details = await createPresentationWithDetails(input(world.sdJwt, ['address.city']));
    expect(details.disclosures).toEqual([world.d.city, world.address]); // credential order
    expect(details.addedParents).toEqual(['address']);
    const shown = partsOf(details.presentation).disclosures;
    const processed = processDisclosures(shown, world.payload);
    expect(processed.valid).toBe(true);
    expect(processed.claims.address).toEqual({ country: 'LK', city: 'Kandy' }); // no street
    expect(processed.claims).not.toHaveProperty('given_name');
  });

  it('the object alone: its members stay hidden', async () => {
    const world = nestedWorld();
    const details = await createPresentationWithDetails(input(world.sdJwt, ['address']));
    expect(details).toMatchObject({ disclosures: [world.address], addedParents: [] });
    expect(processDisclosures([world.address], world.payload).claims.address).toEqual({
      country: 'LK',
    });
  });

  it('array elements: [1] is the second element the holder sees (decoys are not elements)', async () => {
    const world = nestedWorld();
    const second = await createPresentationWithDetails(input(world.sdJwt, ['nationalities[1]']));
    expect(second).toMatchObject({ disclosures: [world.d.nat1], addedParents: [] });
    expect(processDisclosures(second.disclosures, world.payload).claims.nationalities).toEqual([
      'IN',
    ]);
    // an element of a disclosed array brings the array
    const degree = await createPresentationWithDetails(input(world.sdJwt, ['degrees[0]']));
    expect(degree).toMatchObject({
      disclosures: [world.degrees, world.d.deg0],
      addedParents: ['degrees'],
    });
  });

  it('a parent selected as well is not reported as added; everything keeps the credential’s order', async () => {
    const world = nestedWorld();
    const details = await createPresentationWithDetails(
      input(world.sdJwt, ['degrees[0]', 'address.street', 'address', 'given_name']),
    );
    expect(details.addedParents).toEqual(['degrees']);
    expect(details.disclosures).toEqual([
      world.d.street,
      world.d.given,
      world.address,
      world.degrees,
      world.d.deg0,
    ]);
    const kb = verifyKeyBinding(details.presentation, {
      expectedAud: AUD,
      expectedNonce: NONCE,
      now: NOW,
      maxAgeSeconds: 60,
    });
    expect(kb.valid).toBe(true);
  });

  it('decoy digests in the issuer JWT change nothing', async () => {
    const world = nestedWorld();
    const all = await createPresentationWithDetails(
      input(world.sdJwt, [
        'given_name',
        'family_name',
        'address',
        'address.street',
        'address.city',
        'nationalities[0]',
        'nationalities[1]',
        'degrees',
        'degrees[0]',
      ]),
    );
    expect(withoutKb(all.presentation)).toBe(world.sdJwt);
    const processed = processDisclosures(all.disclosures, world.payload);
    expect(processed.undisclosedCount).toBe(3); // the three decoys
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe('createPresentation(): the key-binding JWT', () => {
  it('header exactly { typ, alg }, payload exactly { iat, aud, nonce, sd_hash }; sd_hash recomputed independently', async () => {
    const presentation = await createPresentation(input(flat, ['full_name']));
    const { kb } = partsOf(presentation);
    const [h, p, s] = kb.split('.') as [string, string, string];
    expect(dec(h)).toStrictEqual({ typ: 'kb+jwt', alg: 'ES256' });
    expect(Object.keys(dec(h))).toEqual(['typ', 'alg']);
    expect(Object.keys(dec(p)).sort()).toEqual(['aud', 'iat', 'nonce', 'sd_hash']);
    expect(dec(p)).toStrictEqual({
      iat: NOW,
      aud: AUD,
      nonce: NONCE,
      // RFC 9901 §4.3.1: SHA-256 over the US-ASCII bytes of <issuer JWT>~<disclosures>~, by node:crypto
      sd_hash: createHash('sha256').update(withoutKb(presentation), 'ascii').digest('base64url'),
    });
    expect(
      verify(
        'sha256',
        Buffer.from(`${h}.${p}`),
        { key: { ...HOLDER.jwk }, format: 'jwk', dsaEncoding: 'ieee-p1363' } as never,
        Buffer.from(s, 'base64url'),
      ),
    ).toBe(true);
  });

  it('the signer gets exactly the bytes of the signing input, once; it may be synchronous or asynchronous', async () => {
    const seen: Uint8Array[] = [];
    for (const sign of [
      (data: Uint8Array) => (seen.push(data), HOLDER.sign(data)),
      async (data: Uint8Array) => (seen.push(data), HOLDER.sign(data)),
    ]) {
      const { kb } = partsOf(
        await createPresentation(input(flat, ['full_name'], { signer: { ...signerOf(), sign } })),
      );
      expect(Buffer.from(seen.at(-1)!).toString('ascii')).toBe(kb.slice(0, kb.lastIndexOf('.')));
    }
    expect(seen).toHaveLength(2);
  });

  it('iat is injectable, and now by default', async () => {
    const at = async (issuedAt?: number) => {
      const { issuedAt: _drop, ...rest } = input(flat, ['full_name']);
      const text = await createPresentation(issuedAt === undefined ? rest : { ...rest, issuedAt });
      return Number(dec(partsOf(text).kb.split('.')[1]!).iat);
    };
    expect(await at(1_234_567_890)).toBe(1_234_567_890);
    const before = Math.floor(Date.now() / 1000);
    const iat = await at();
    expect(iat).toBeGreaterThanOrEqual(before);
    expect(iat).toBeLessThanOrEqual(before + 5);
  });

  it('nonce and audience of the maximum length are taken as they are', async () => {
    const long = 'n'.repeat(MAX_PRESENTATION_PARAMETER_LENGTH);
    const text = await createPresentation(input(flat, [], { nonce: long, audience: long }));
    expect(dec(partsOf(text).kb.split('.')[1]!)).toMatchObject({ nonce: long, aud: long });
  });

  it('an error of the signer reaches the caller unchanged', async () => {
    const error = new Error('the key manager refused');
    const sign = () => {
      throw error;
    };
    await expect(
      createPresentation(input(flat, ['full_name'], { signer: { ...signerOf(), sign } })),
    ).rejects.toBe(error);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe('createPresentation(): refusals, each with its code, before anything is signed', () => {
  const other = newHolder();
  const foreignDisclosure = property('full_name', 'Someone Else');

  const cases: [string, () => CreatePresentationInput, CreatePresentationErrorCode][] = [
    // the SD-JWT
    ['not text', () => input(undefined as never, []), 'MALFORMED_SDJWT'],
    ['no input at all', () => null as never, 'MALFORMED_SDJWT'],
    ['only a JWT', () => input(partsOf(flat).jwt, []), 'MALFORMED_SDJWT'],
    ['empty', () => input('~', []), 'MALFORMED_SDJWT'],
    ['a KB-JWT already attached', () => input(`${flat}a.b.c`, []), 'MALFORMED_SDJWT'],
    ['an issuer JWT of two parts', () => input('a.b~', []), 'MALFORMED_SDJWT'],
    [
      'a payload that is no object',
      () => input(`${b64({})}.${b64([])}.AA~`, []),
      'MALFORMED_SDJWT',
    ],
    ['a payload that is not JSON', () => input(`${b64({})}.AAAA.AA~`, []), 'MALFORMED_SDJWT'],
    ['a disclosure that is not Base64URL', () => input(`${flat}a=b~`, []), 'MALFORMED_SDJWT'],
    ['an empty disclosure', () => input(`${flat}~`, []), 'MALFORMED_SDJWT'],
    [
      'a disclosure twice',
      () => input(`${flat}${partsOf(flat).disclosures[0]}~`, []),
      'MALFORMED_SDJWT',
    ],
    [
      'a disclosure with a short salt',
      () => input(issue({ _sd: [digestOf(b64(['s', 'a', 1]))] }, [b64(['s', 'a', 1])]), []),
      'MALFORMED_SDJWT',
    ],
    ['another _sd_alg', () => input(issue({ _sd_alg: 'sha-512' }, []), []), 'UNSUPPORTED_SD_ALG'],
    [
      'a disclosure the issuer JWT does not reference (foreign)',
      () => input(`${flat}${foreignDisclosure}~`, []),
      'DISCLOSURE_NOT_IN_SDJWT',
    ],
    // the selection
    ['a claim that is not there', () => input(flat, ['nic_number']), 'PRESENTATION_UNKNOWN_CLAIM'],
    ['not a claim path', () => input(flat, ['full_name.']), 'PRESENTATION_UNKNOWN_CLAIM'],
    ['an empty path', () => input(flat, ['']), 'PRESENTATION_UNKNOWN_CLAIM'],
    [
      'a known and an unknown claim',
      () => input(flat, ['full_name', 'email']),
      'PRESENTATION_UNKNOWN_CLAIM',
    ],
    ['an envelope claim', () => input(flat, ['iss']), 'PRESENTATION_NOT_DISCLOSABLE'],
    [
      'a nested claim that is not there',
      () => input(nestedWorld().sdJwt, ['address.zip']),
      'PRESENTATION_UNKNOWN_CLAIM',
    ],
    [
      'an element that is not there',
      () => input(nestedWorld().sdJwt, ['nationalities[2]']),
      'PRESENTATION_UNKNOWN_CLAIM',
    ],
    [
      'a member of a string',
      () => input(nestedWorld().sdJwt, ['given_name.x']),
      'PRESENTATION_UNKNOWN_CLAIM',
    ],
    [
      'an index into an object',
      () => input(nestedWorld().sdJwt, ['address[0]']),
      'PRESENTATION_UNKNOWN_CLAIM',
    ],
    [
      'a plain member of a disclosed object (it would disclose the whole object)',
      () => input(nestedWorld().sdJwt, ['address.country']),
      'PRESENTATION_NOT_DISCLOSABLE',
    ],
    [
      'a plain claim',
      () => input(nestedWorld().sdJwt, ['plain_claim']),
      'PRESENTATION_NOT_DISCLOSABLE',
    ],
    [
      'a disclosure of another credential',
      () => ({ ...input(flat, []), select: { disclosures: [foreignDisclosure] } }),
      'DISCLOSURE_NOT_IN_SDJWT',
    ],
    [
      'no selection',
      () => ({ ...input(flat, []), select: undefined as never }),
      'INVALID_SELECTION',
    ],
    [
      'both kinds of selection',
      () => ({ ...input(flat, []), select: { claims: [], disclosures: [] } as never }),
      'INVALID_SELECTION',
    ],
    [
      'claims that are not a list of strings',
      () => ({ ...input(flat, []), select: { claims: 'full_name' as never } }),
      'INVALID_SELECTION',
    ],
    [
      'disclosures that are not a list of strings',
      () => ({ ...input(flat, []), select: { disclosures: [1] as never } }),
      'INVALID_SELECTION',
    ],
    // the holder key
    [
      'a signer of another key',
      () => input(flat, [], { signer: signerOf(other) }),
      'HOLDER_KEY_MISMATCH',
    ],
    [
      'a credential without cnf',
      () => input(issue({ iss: 'x', _sd: [] }, []), []),
      'HOLDER_KEY_MISSING',
    ],
    [
      'a credential with an invalid cnf',
      () => input(issue({ iss: 'x', cnf: { jwk: { kty: 'RSA' } } }, []), []),
      'HOLDER_KEY_MISSING',
    ],
    [
      'alg RS256',
      () => input(flat, [], { signer: { ...signerOf(), alg: 'RS256' as never } }),
      'UNSUPPORTED_ALG',
    ],
    [
      'alg none',
      () => input(flat, [], { signer: { ...signerOf(), alg: 'none' as never } }),
      'UNSUPPORTED_ALG',
    ],
    ['no signer', () => input(flat, [], { signer: undefined as never }), 'INVALID_SIGNER'],
    [
      'a signer without sign()',
      () => input(flat, [], { signer: { alg: 'ES256', publicJwk: HOLDER.jwk } as never }),
      'INVALID_SIGNER',
    ],
    [
      'a signer whose publicJwk is private',
      () =>
        input(flat, [], {
          signer: { ...signerOf(), publicJwk: { ...HOLDER.jwk, d: 'AAAA' } as never },
        }),
      'INVALID_SIGNER',
    ],
    [
      'a DER signature',
      () => input(flat, [], { signer: { ...signerOf(), sign: () => new Uint8Array(70) } }),
      'INVALID_SIGNER',
    ],
    [
      'no signature',
      () => input(flat, [], { signer: { ...signerOf(), sign: () => undefined as never } }),
      'INVALID_SIGNER',
    ],
    // nonce, audience, iat
    ['an empty nonce', () => input(flat, [], { nonce: '' }), 'INVALID_NONCE'],
    ['a nonce that is a number', () => input(flat, [], { nonce: 1 as never }), 'INVALID_NONCE'],
    [
      'a nonce that is too long',
      () => input(flat, [], { nonce: 'n'.repeat(MAX_PRESENTATION_PARAMETER_LENGTH + 1) }),
      'INVALID_NONCE',
    ],
    ['an empty audience', () => input(flat, [], { audience: '' }), 'INVALID_AUDIENCE'],
    ['an audience list', () => input(flat, [], { audience: [AUD] as never }), 'INVALID_AUDIENCE'],
    [
      'an audience that is too long',
      () => input(flat, [], { audience: 'a'.repeat(MAX_PRESENTATION_PARAMETER_LENGTH + 1) }),
      'INVALID_AUDIENCE',
    ],
    ['iat with a fraction', () => input(flat, [], { issuedAt: 1.5 }), 'INVALID_ISSUED_AT'],
    ['iat 0', () => input(flat, [], { issuedAt: 0 }), 'INVALID_ISSUED_AT'],
    ['iat as text', () => input(flat, [], { issuedAt: '1' as never }), 'INVALID_ISSUED_AT'],
  ];

  it.each(cases)('%s → %s', async (_name, make, code) => {
    expect(await codeOf(createPresentation(make()))).toBe(code);
  });

  it('a refused input never reaches the signer (no signature spent), and the message quotes nothing', async () => {
    let calls = 0;
    const counting: HolderSigner = {
      ...signerOf(),
      sign: (data) => {
        calls += 1;
        return HOLDER.sign(data);
      },
    };
    for (const [, make, code] of cases) {
      if (code === 'INVALID_SIGNER' || code === 'UNSUPPORTED_ALG' || code === 'HOLDER_KEY_MISMATCH')
        continue;
      const made = make();
      const attempt = made === null ? made : { ...made, signer: counting };
      try {
        await createPresentation(attempt as CreatePresentationInput);
      } catch (error) {
        const text = String((error as Error).message);
        for (const secret of ['nic_number', 'address.zip', 'Someone Else', NONCE, 'email']) {
          expect(text).not.toContain(secret);
        }
      }
    }
    expect(calls).toBe(0);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe('claim paths', () => {
  it.each<[string, (string | number)[] | null]>([
    ['full_name', ['full_name']],
    ['address.city', ['address', 'city']],
    ['nationalities[1]', ['nationalities', 1]],
    ['a.b[0][2].c', ['a', 'b', 0, 2, 'c']],
    ['', null],
    ['a.', null],
    ['.a', null],
    ['a[x]', null],
    ['a[1', null],
    ['[0]', null],
    [`a[${'9'.repeat(20)}]`, null],
  ])('%s', (text, path) => {
    expect(parseClaimPath(text)).toEqual(path);
    if (path) expect(formatClaimPath(path)).toBe(text);
  });
  it('not text', () => expect(parseClaimPath(1 as never)).toBeNull());
});

// ---------------------------------------------------------------------------------------------------------------------
describe('signerFromPrivateJwkForTesting() (Node.js entry only)', () => {
  const pair = () => {
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    return privateKey.export({ format: 'jwk' }) as unknown as PrivateEcJwkForTesting;
  };
  it('signs with the key whose public half it names; createPresentation() accepts it', async () => {
    const jwk = pair();
    const signer = signerFromPrivateJwkForTesting(jwk);
    expect(signer.alg).toBe('ES256');
    expect(signer.publicJwk).toStrictEqual({ kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y });
    const sdJwt = await createSdJwt(
      FLAT,
      FLAT_FIELDS,
      { kid: issuer.kid, privateKey: issuer.privateKeyPem },
      { holderJwk: signer.publicJwk },
    );
    const text = await createPresentation({ ...input(sdJwt, ['full_name']), signer });
    expect(
      verifyKeyBinding(text, {
        expectedAud: AUD,
        expectedNonce: NONCE,
        now: NOW,
        maxAgeSeconds: 60,
      }),
    ).toMatchObject({ valid: true, holderJwk: signer.publicJwk });
  });
  it('refuses a public key, or nothing', () => {
    const { d: _d, ...publicOnly } = pair();
    expect(() => signerFromPrivateJwkForTesting(publicOnly as never)).toThrow();
    expect(() => signerFromPrivateJwkForTesting(undefined as never)).toThrow();
    expect(() => signerFromPrivateJwkForTesting({ ...pair(), crv: 'P-384' as never })).toThrow();
  });
});

// ---------------------------------------------------------------------------------------------------------------------
/**
 * Property: for random flat credentials (random claim names and JSON values) and random subsets, the presentation has
 * exactly the chosen disclosures (in the credential's order, encoding kept), its KB-JWT verifies with the right
 * sd_hash, and verifySdJwt() names exactly the chosen claims. Bounded runs with a fixed seed (printed on failure by
 * fast-check); FC_SEED overrides it.
 */
const SEED = Number(process.env.FC_SEED ?? 20261206);
const RUNS = 200;

describe('property: exactly the selected disclosures, for any credential and subset', () => {
  const claimName = fc
    .stringMatching(/^[a-z][a-z0-9_]{0,15}$/)
    .filter(
      (name) =>
        !['iss', 'nbf', 'exp', 'cnf', 'vct', 'status', 'aud', 'iat', 'jti', 'sub'].includes(name),
    );
  const claimValue = fc.oneof(
    fc.string({ maxLength: 40 }),
    fc.integer(),
    fc.boolean(),
    fc.array(fc.string({ maxLength: 8 }), { maxLength: 3 }),
    fc.dictionary(fc.stringMatching(/^[a-z]{1,6}$/), fc.string({ maxLength: 8 }), { maxKeys: 3 }),
  );
  const world = fc
    .uniqueArray(fc.tuple(claimName, claimValue), {
      minLength: 1,
      maxLength: 8,
      selector: ([name]) => name,
    })
    .chain((claims) =>
      fc.record({
        claims: fc.constant(claims),
        chosen: fc.subarray(claims.map(([name]) => name)),
      }),
    );

  it(`${RUNS} random credentials and subsets (seed ${SEED})`, async () => {
    await fc.assert(
      fc.asyncProperty(world, async ({ claims, chosen }) => {
        const sdJwt = await createSdJwt(
          {
            iss: 'https://issuer.synthetic.example',
            iat: NOW - 10,
            exp: NOW + 1000,
            ...Object.fromEntries(claims),
          },
          claims.map(([name]) => name),
          { kid: issuer.kid, privateKey: issuer.privateKeyPem },
          { holderJwk: HOLDER.jwk },
        );
        const text = await createPresentation(input(sdJwt, chosen));
        const { disclosures } = partsOf(text);
        const issued = partsOf(sdJwt).disclosures;
        expect(disclosures).toEqual(issued.filter((d) => chosen.includes(dec(d)[1] as string)));
        const kb = verifyKeyBinding(text, {
          expectedAud: AUD,
          expectedNonce: NONCE,
          now: NOW,
          maxAgeSeconds: 60,
        });
        expect(kb.valid).toBe(true);
        const result = await verifySdJwt(text, issuer.publicJwk, { currentDate: NOW });
        expect(result.valid).toBe(true);
        expect([...result.disclosedClaimNames].sort()).toEqual([...chosen].sort());
      }),
      { seed: SEED, numRuns: RUNS, endOnFailure: true },
    );
  }, 60_000);

  const NESTED_PATHS = [
    'given_name',
    'family_name',
    'address',
    'address.street',
    'address.city',
    'nationalities[0]',
    'nationalities[1]',
    'degrees',
    'degrees[0]',
  ];
  it(`nested and array claims: the subset plus exactly its parents (${RUNS} runs, seed ${SEED})`, async () => {
    const nested = nestedWorld();
    const parentOf = (path: string): string | null =>
      path.startsWith('address.') ? 'address' : path.startsWith('degrees[') ? 'degrees' : null;
    await fc.assert(
      fc.asyncProperty(fc.subarray(NESTED_PATHS), async (chosen) => {
        const details = await createPresentationWithDetails(input(nested.sdJwt, chosen));
        const expectedParents = [
          ...new Set(
            chosen.map(parentOf).filter((p): p is string => p !== null && !chosen.includes(p)),
          ),
        ].sort();
        expect([...details.addedParents].sort()).toEqual(expectedParents);
        const processed = processDisclosures(details.disclosures, nested.payload);
        expect(processed.valid).toBe(true);
        const shownPaths = processed.disclosures.map((d) => formatClaimPath(d.path));
        // array positions are renumbered for the verifier: compare the number of elements instead
        const expectedCount = new Set([...chosen, ...expectedParents]).size;
        expect(shownPaths).toHaveLength(expectedCount);
        expect(details.disclosures).toEqual(
          nested.order.filter((d) => details.disclosures.includes(d)),
        );
      }),
      { seed: SEED, numRuns: RUNS, endOnFailure: true },
    );
  });
});
