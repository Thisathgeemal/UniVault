/**
 * processDisclosures() (RFC 9901 §7.1 for a verifier): flat, decoy, nested (recursive), array-element disclosures, and
 * every refusal with its code. Disclosures are built by hand here (base64url JSON) so that malformed ones can be made.
 */
import { describe, expect, it } from 'vitest';
import { disclosureDigest, MIN_SALT_LENGTH, processDisclosures } from '../src/index.js';

const SALT = 'Zx8Jf3cT0rQwYpL2aV9bKw'; // 22 characters, as UniVault's issuer makes them
const enc = (value: unknown) => Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
const disclose = (name: string, value: unknown, salt = SALT) => {
  const encoded = enc([salt, name, value]);
  return { encoded, digest: disclosureDigest(encoded) };
};
const element = (value: unknown, salt = SALT) => {
  const encoded = enc([salt, value]);
  return { encoded, digest: disclosureDigest(encoded) };
};
const decoy = (n: number) => disclosureDigest(enc([`decoy-salt-${n}-xxxxxxxx`, 'x', n]));
const codes = (r: ReturnType<typeof processDisclosures>) => r.errors.map((e) => e.code);

describe('accepted', () => {
  it('flat object-property disclosures: claims in place, _sd and _sd_alg gone, paths at the top level', () => {
    const a = disclose('full_name', 'Synthetic Person');
    const b = disclose('employee_id', 'EMP-1');
    const result = processDisclosures([a.encoded, b.encoded], {
      iss: 'https://issuer.example',
      _sd: [a.digest, b.digest],
      _sd_alg: 'sha-256',
    });
    expect(result.valid).toBe(true);
    expect(result.claims).toEqual({
      iss: 'https://issuer.example',
      full_name: 'Synthetic Person',
      employee_id: 'EMP-1',
    });
    expect(result.disclosures.map((d) => [d.kind, d.name, d.path])).toEqual([
      ['property', 'full_name', ['full_name']],
      ['property', 'employee_id', ['employee_id']],
    ]);
  });

  it('_sd_alg absent means sha-256 (RFC 9901 §4.1.1)', () => {
    const a = disclose('full_name', 'X');
    expect(processDisclosures([a.encoded], { _sd: [a.digest] }).valid).toBe(true);
  });

  it('decoy digests (nobody discloses them) are allowed and counted; nothing undisclosed appears', () => {
    const a = disclose('full_name', 'X');
    const result = processDisclosures([a.encoded], { _sd: [decoy(1), a.digest, decoy(2)] });
    expect(result.valid).toBe(true);
    expect(result.undisclosedCount).toBe(2);
    expect(Object.keys(result.claims)).toEqual(['full_name']);
  });

  it('nested: a disclosure inside a plain object, and a disclosure inside a disclosed value (recursive)', () => {
    const street = disclose('street', 'Main Road');
    const city = disclose('city', 'Colombo');
    const address = disclose('address', { _sd: [city.digest], country: 'LK' });
    const result = processDisclosures([street.encoded, address.encoded, city.encoded], {
      place: { _sd: [street.digest], kind: 'home' },
      _sd: [address.digest],
    });
    expect(result.valid).toBe(true);
    expect(result.claims).toEqual({
      place: { kind: 'home', street: 'Main Road' },
      address: { country: 'LK', city: 'Colombo' },
    });
    expect(result.disclosures.map((d) => d.path)).toEqual([
      ['place', 'street'],
      ['address', 'city'],
      ['address'],
    ]);
  });

  it('array elements: a disclosed element takes its place, an undisclosed one is dropped, plain ones stay', () => {
    const lk = element('LK');
    const result = processDisclosures([lk.encoded], {
      nationalities: [{ '...': lk.digest }, 'IN', { '...': decoy(3) }],
    });
    expect(result.valid).toBe(true);
    expect(result.claims).toEqual({ nationalities: ['LK', 'IN'] });
    expect(result.disclosures).toEqual([
      expect.objectContaining({ kind: 'array_element', value: 'LK', path: ['nationalities', 0] }),
    ]);
  });

  it('an array element that is itself an object with disclosures (recursive in arrays)', () => {
    const number = disclose('number', '0771234567');
    const phone = element({ _sd: [number.digest], type: 'mobile' });
    const result = processDisclosures([phone.encoded, number.encoded], {
      phones: [{ '...': phone.digest }],
    });
    expect(result.valid).toBe(true);
    expect(result.claims).toEqual({ phones: [{ type: 'mobile', number: '0771234567' }] });
  });

  it('a claim named __proto__ stays an own member, never the prototype', () => {
    const evil = disclose('__proto__', { admin: true });
    const result = processDisclosures([evil.encoded], { _sd: [evil.digest] });
    expect(Object.getPrototypeOf(result.claims)).toBe(Object.prototype);
    expect(Object.hasOwn(result.claims, '__proto__')).toBe(true);
    expect((result.claims as { admin?: boolean }).admin).toBeUndefined();
  });

  it('no disclosures and no _sd: the payload as it is', () => {
    expect(processDisclosures([], { a: 1, b: [1, { c: 2 }] })).toMatchObject({
      valid: true,
      claims: { a: 1, b: [1, { c: 2 }] },
      disclosures: [],
    });
  });
});

describe('refused, with a code', () => {
  const a = disclose('full_name', 'X');

  it.each<[string, () => [string[], Record<string, unknown>], string]>([
    [
      '_sd_alg sha-512',
      () => [[a.encoded], { _sd: [a.digest], _sd_alg: 'sha-512' }],
      'UNSUPPORTED_HASH_ALGORITHM',
    ],
    [
      '_sd_alg sha-512 even without disclosures',
      () => [[], { _sd_alg: 'sha-512' }],
      'UNSUPPORTED_HASH_ALGORITHM',
    ],
    [
      '_sd_alg below the top level',
      () => [[], { o: { _sd_alg: 'sha-256' } }],
      'INVALID_SD_STRUCTURE',
    ],
    ['not base64url', () => [['not base64url!'], {}], 'MALFORMED_DISCLOSURE'],
    [
      'base64url of no JSON',
      () => [[Buffer.from('{oops').toString('base64url')], {}],
      'MALFORMED_DISCLOSURE',
    ],
    [
      'base64url of text that is no UTF-8',
      () => [[Buffer.from([0x22, 0xff, 0x22]).toString('base64url')], {}],
      'MALFORMED_DISCLOSURE',
    ],
    ['an object, not an array', () => [[enc({ salt: SALT })], {}], 'MALFORMED_DISCLOSURE'],
    ['an array of 4', () => [[enc([SALT, 'a', 1, 2])], {}], 'MALFORMED_DISCLOSURE'],
    ['an array of 1', () => [[enc([SALT])], {}], 'MALFORMED_DISCLOSURE'],
    ['a salt that is no string', () => [[enc([42, 'a', 1])], {}], 'MALFORMED_DISCLOSURE'],
    [
      'a salt shorter than MIN_SALT_LENGTH',
      () => {
        const short = disclose('full_name', 'X', 's'.repeat(MIN_SALT_LENGTH - 1));
        return [[short.encoded], { _sd: [short.digest] }];
      },
      'SALT_TOO_SHORT',
    ],
    ['an empty claim name', () => [[enc([SALT, '', 1])], {}], 'MALFORMED_DISCLOSURE'],
    ['a claim name that is no string', () => [[enc([SALT, 7, 1])], {}], 'MALFORMED_DISCLOSURE'],
    [
      'the claim name "_sd"',
      () => {
        const d = disclose('_sd', ['x']);
        return [[d.encoded], { _sd: [d.digest] }];
      },
      'RESERVED_CLAIM_NAME',
    ],
    [
      'the claim name "..."',
      () => {
        const d = disclose('...', 'x');
        return [[d.encoded], { _sd: [d.digest] }];
      },
      'RESERVED_CLAIM_NAME',
    ],
    [
      'the claim name "_sd_alg"',
      () => {
        const d = disclose('_sd_alg', 'sha-256');
        return [[d.encoded], { _sd: [d.digest] }];
      },
      'RESERVED_CLAIM_NAME',
    ],
    [
      'the same disclosure twice',
      () => [[a.encoded, a.encoded], { _sd: [a.digest] }],
      'DUPLICATE_DISCLOSURE',
    ],
    [
      'a digest twice in one _sd',
      () => [[a.encoded], { _sd: [a.digest, a.digest] }],
      'DUPLICATE_DIGEST',
    ],
    [
      'a digest in two places',
      () => [[a.encoded], { _sd: [a.digest], o: { _sd: [a.digest] } }],
      'DUPLICATE_DIGEST',
    ],
    ['a decoy digest twice', () => [[], { _sd: [decoy(9), decoy(9)] }], 'DUPLICATE_DIGEST'],
    [
      'a disclosure no digest references',
      () => [[a.encoded], { _sd: [decoy(1)] }],
      'DISCLOSURE_NOT_IN_SD',
    ],
    [
      'a disclosed name that is a plain claim of the same object',
      () => [[a.encoded], { full_name: 'Y', _sd: [a.digest] }],
      'CLAIM_NAME_CONFLICT',
    ],
    [
      'two disclosures for one name in one object',
      () => {
        const b = disclose('full_name', 'Z', 'another-salt-0123456');
        return [[a.encoded, b.encoded], { _sd: [a.digest, b.digest] }];
      },
      'DUPLICATE_CLAIM_NAME',
    ],
    [
      'two disclosures for one name in one nested object',
      () => {
        const b = disclose('full_name', 'Z', 'another-salt-0123456');
        return [[a.encoded, b.encoded], { address: { _sd: [a.digest, b.digest] } }];
      },
      'DUPLICATE_CLAIM_NAME',
    ],
    [
      'a nested plain claim whose name is disclosed in another object only: a conflict, no duplicate',
      () => {
        const b = disclose('full_name', 'Z', 'another-salt-0123456');
        return [
          [a.encoded, b.encoded],
          { other: { _sd: [a.digest] }, address: { full_name: 'plain', _sd: [b.digest] } },
        ];
      },
      'CLAIM_NAME_CONFLICT',
    ],
    [
      'an array-element disclosure referenced from _sd',
      () => {
        const e = element('LK');
        return [[e.encoded], { _sd: [e.digest] }];
      },
      'WRONG_DISCLOSURE_KIND',
    ],
    [
      'a property disclosure referenced from an array element',
      () => [[a.encoded], { list: [{ '...': a.digest }] }],
      'WRONG_DISCLOSURE_KIND',
    ],
    ['_sd that is no array', () => [[], { _sd: 'abc' }], 'INVALID_SD_STRUCTURE'],
    ['_sd with something that is no string', () => [[], { _sd: [1] }], 'INVALID_SD_STRUCTURE'],
    [
      'a {"...": …} element with another member',
      () => [[], { list: [{ '...': decoy(1), x: 1 }] }],
      'INVALID_SD_STRUCTURE',
    ],
    [
      'a {"...": …} element whose digest is no string',
      () => [[], { list: [{ '...': 5 }] }],
      'INVALID_SD_STRUCTURE',
    ],
  ])('%s', (_label, make, code) => {
    const [disclosures, payload] = make();
    const result = processDisclosures(disclosures, payload);
    expect(result.valid).toBe(false);
    expect(codes(result)).toContain(code);
  });

  it('a modified disclosure (one character): its digest is in no _sd', () => {
    const tampered = enc([SALT, 'full_name', 'Someone Else']);
    const result = processDisclosures([tampered], { _sd: [a.digest] });
    expect(codes(result)).toEqual(['DISCLOSURE_NOT_IN_SD']);
  });

  it('a modified array element: refused, the original digest stays undisclosed', () => {
    const lk = element('LK');
    const forged = element('US');
    const result = processDisclosures([forged.encoded], { n: [{ '...': lk.digest }] });
    expect(codes(result)).toEqual(['DISCLOSURE_NOT_IN_SD']);
    expect(result.claims).toEqual({ n: [] });
  });

  it('errors name the disclosure by position, never its content', () => {
    const result = processDisclosures([a.encoded, 'bad!'], { _sd: [a.digest] });
    expect(result.errors).toEqual([{ index: 1, code: 'MALFORMED_DISCLOSURE' }]);
    expect(JSON.stringify(result.errors)).not.toContain('X');
  });
});
