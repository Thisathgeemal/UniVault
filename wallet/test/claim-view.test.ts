/**
 * buildClaimView() and the claim labels, at a fixed clock, on real SD-JWTs decoded by crypto-core:
 * Employment and KYC sections, order, formatting, masking, unknown and nested claims, the label chain,
 * and that untrusted content can neither load an address nor break the screen.
 */
import { decodeSdJwt } from '@univault/crypto-core';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  claimLabel,
  labelsToStore,
  MAX_STORED_LABELS,
  readableName,
  type StoredClaimLabel,
} from '../src/credentials/claim-labels';
import {
  buildClaimView,
  maskNumber,
  shorten,
  type ClaimField,
} from '../src/credentials/claim-view';
import { i18n, type Language } from '../src/i18n';
import { en } from '../src/i18n/locales/en';
import { si } from '../src/i18n/locales/si';
import { CLAIMS, issueSdJwt, type SdJwtOptions } from './receive-helpers';

const NOW = Date.parse('2026-11-30T10:00:00Z');
const seconds = (iso: string) => Date.parse(iso) / 1000;
const PHOTO = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
const HOLDER_KID = 'abcdefgh-ijklmnop-qrstuvwx-yz01';

async function view(
  options: SdJwtOptions = {},
  { labels = [] as StoredClaimLabel[], locale = 'en' as Language, now = NOW } = {},
) {
  const payload = {
    iat: seconds('2026-01-10T00:00:00Z'),
    exp: seconds('2027-10-12T00:00:00Z'),
    ...options.payload,
  };
  const sdJwt = issueSdJwt({ kty: 'EC' }, { ...options, payload });
  const decoded = await decodeSdJwt(sdJwt);
  return buildClaimView(
    { ...decoded, holderKid: HOLDER_KID, receivedAt: '2026-01-11T08:00:00Z' },
    labels,
    locale,
    now,
  );
}
const texts = (field: ClaimField) => field.lines.map((line) => line.text);
const pairs = (fields: ClaimField[]) => fields.map((f) => [f.label, texts(f).join(' | ')]);

const ADDRESS = {
  postal_code: '20000',
  country: 'LK',
  district: 'Kandy',
  city: 'Kandy',
  line2: 'Sample Village',
  line1: 'No. 1, Sample Road',
};
const KYC = {
  portrait: PHOTO,
  email: 'one@demo.example',
  permanent_address: ADDRESS,
  age_over_18: true,
  date_of_birth: '2000-01-01',
  full_name: 'Sample One',
  id_document_number: 'N1234567',
  id_document_type: 'passport',
  nationality: 'LK',
};
const KYC_PAYLOAD = {
  vct: 'urn:univault:vct:KYCCredential:1',
  schema_version: '1.0',
  kyc_verification_date: '2026-01-09',
  status: { status_uri: 'https://bank.example/api/v1/status/x' },
};

describe('Employment', () => {
  it('always shown: issuer, type, dates and the shortened id, which alone can be copied', async () => {
    const { always } = await view();
    expect(pairs(always)).toEqual([
      ['Issuer', 'Serendib Trading (Test)'],
      ['Credential type', 'Employment credential'],
      ['Issued on', '10 Jan 2026'],
      ['Expires on', '12 Oct 2027'],
      ['Credential ID', '3b9f0f6e…0001'],
    ]);
    expect(always.map((f) => f.copy)).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
      '3b9f0f6e-0000-4000-8000-000000000001',
    ]);
  });

  it('what the holder chooses: the portal’s groups and order, with built-in labels', async () => {
    const { choose, holderName } = await view();
    expect(choose.map((g) => [g.title, pairs(g.fields)])).toEqual([
      [
        'Personal details',
        [
          ['Full name', 'Zyx Fixture Person'],
          ['NIC number', '199912345678'],
        ],
      ],
      [
        'Employment details',
        [
          ['Employee ID', 'ZX-90001'],
          ['Employment type', 'Permanent'],
          ['Date of joining', '1 Mar 2024'],
        ],
      ],
    ]);
    expect(holderName).toBe('Zyx Fixture Person');
    expect(choose.flatMap((g) => g.fields).filter((f) => f.copy)).toEqual([]);
  });

  it('a Sinhala name and designation from the issuer portal are shown exactly, joiners kept (Decision 094)', async () => {
    const name = 'කසුන් ජයසූරිය';
    const designation = 'ජ්‍යෙෂ්ඨ මෘදුකාංග ඉංජිනේරු';
    for (const locale of ['en', 'si'] as const) {
      const { choose, holderName } = await view(
        { claims: { ...CLAIMS, full_name: name, designation } },
        { locale },
      );
      const fields = choose.flatMap((g) => g.fields);
      expect(holderName).toBe(name);
      expect(texts(fields.find((f) => f.name === 'full_name')!)).toEqual([name]);
      expect(texts(fields.find((f) => f.name === 'designation')!)).toEqual([designation]);
    }
  });

  it('technical details', async () => {
    const { technical } = await view();
    expect(pairs(technical)).toEqual([
      ['Format', 'dc+sd-jwt'],
      ['Type identifier (vct)', 'urn:univault:vct:EmploymentCredential:1'],
      ['Signature algorithm', 'RS256'],
      ['Issuer key ID', 'issuer-key-1'],
      ['Wallet key ID', 'abcdefgh…yz01'],
      ['Credential issuer identifier', 'http://192.168.1.20:4000/api/v1/issuers/employer-a'],
      ['Received on', '11 Jan 2026'],
    ]);
  });

  it.each([
    [-1, 'Expires on'],
    [0, 'Expired on'],
  ])('the expiry row %d ms from the date: %s', async (offset, label) => {
    const now = Date.parse('2027-10-12T00:00:00Z') + offset;
    expect((await view({}, { now })).always[3]!.label).toBe(label);
  });
});

describe('KYC', () => {
  const kyc = (locale: Language = 'en') => view({ payload: KYC_PAYLOAD, claims: KYC }, { locale });

  it('groups, order and formatting', async () => {
    const { choose } = await kyc();
    expect(choose.map((g) => [g.id, pairs(g.fields)])).toEqual([
      [
        'personal',
        [
          ['Full name', 'Sample One'],
          ['Date of birth', '1 Jan 2000'],
          ['Over 18', 'Yes'],
          ['Nationality', 'Sri Lanka'],
        ],
      ],
      [
        'identity',
        [
          ['ID document type', 'Passport'],
          ['ID document number', 'N1234567'],
        ],
      ],
      ['contact', [['Email', 'one@demo.example']]],
      [
        'permanentAddress',
        [
          [
            'Permanent address',
            'No. 1, Sample Road | Sample Village | Kandy | Kandy | 20000 | Sri Lanka',
          ],
        ],
      ],
      ['other', [['Photograph', '']]],
    ]);
  });

  it('over 18 is marked as calculated; the photo is a picture', async () => {
    const fields = (await kyc()).choose.flatMap((g) => g.fields);
    expect(fields.find((f) => f.name === 'age_over_18')!.note).toBe('Calculated by the issuer');
    expect(fields.filter((f) => f.note)).toHaveLength(1);
    expect(fields.find((f) => f.name === 'portrait')!.photo).toBe(PHOTO);
  });

  it('every visible claim is in "always shown" or the technical details: nothing is left out', async () => {
    const { always, technical } = await kyc();
    expect(pairs(always).at(-1)).toEqual(['KYC verification date', '9 Jan 2026']);
    expect(pairs(technical).slice(-2)).toEqual([
      ['Schema version', '1.0'],
      ['Status address', 'https://bank.example/api/v1/status/x'],
    ]);
  });

  it('Sinhala', async () => {
    const { always, choose } = await kyc('si');
    expect(always[1]!.lines[0]!.text).toBe(si.credentialTypes.KYCCredential);
    const fields = choose.flatMap((g) => g.fields);
    const over18 = fields.find((f) => f.name === 'age_over_18')!;
    expect([over18.label, ...texts(over18)]).toEqual([si.claims.labels.age_over_18, si.claims.yes]);
    const address = fields.find((f) => f.name === 'permanent_address')!;
    expect(texts(address).slice(-3)).toEqual(['මහනුවර', '20000', si.claims.sriLanka]);
  });

  it('false is No', async () => {
    const { choose } = await view({ payload: KYC_PAYLOAD, claims: { age_over_18: false } });
    expect(pairs(choose[0]!.fields)).toEqual([['Over 18', 'No']]);
  });
});

describe('ID numbers', () => {
  it.each([
    ['199912345678', '••••••5678'],
    ['991234567V', '••••••567V'],
    ['1234', '••••••'],
    ['', '••••••'],
  ])('%j → %s', (text, masked) => expect(maskNumber(text)).toBe(masked));

  it('NIC, passport and driving licence numbers are masked, and nothing else', async () => {
    const { choose } = await view({
      claims: {
        nic_number: '199912345678',
        passport_number: 'N1234567',
        driving_licence_number: 'B1234567',
        employee_id: 'EMP-00421',
        full_name: 'A B',
      },
    });
    const masked = choose.flatMap((g) => g.fields).filter((f) => f.masked);
    expect(masked.map((f) => [f.name, f.masked![0]!.text]).sort()).toEqual([
      ['driving_licence_number', '••••••4567'],
      ['nic_number', '••••••5678'],
      ['passport_number', '••••••4567'],
    ]);
  });

  it('also inside another claim, and as a number', async () => {
    const { choose } = await view({
      claims: { document: { kind: 'x', nic: 199912345678 }, nic_number: 199912345678 },
    });
    const fields = choose.flatMap((g) => g.fields);
    const document = fields.find((f) => f.name === 'document')!;
    expect(document.masked!.map((l) => l.text)).toEqual(['Kind: x', 'Nic: ••••••5678']);
    expect(texts(document)).toEqual(['Kind: x', 'Nic: 199912345678']);
    expect(fields.find((f) => f.name === 'nic_number')!.masked![0]!.text).toBe('••••••5678');
  });
});

describe('unknown, nested and hostile content', () => {
  const only = async (value: unknown, name = 'some_claim') => {
    const { choose } = await view({ claims: { [name]: value } });
    expect(choose.map((g) => g.id)).toEqual(['other']);
    return choose[0]!.fields[0]!;
  };

  it('an unknown claim: its readable name, in "Other details"', async () => {
    const field = await only('text', 'parking_space');
    expect([field.label, ...texts(field)]).toEqual(['Parking space', 'text']);
  });

  it.each([
    [42, '42'],
    [null, '–'],
    ['', '–'],
    [{}, '–'],
    [[], '–'],
    ['2026-05-01T20:00:00Z', '2 May 2026'], // Asia/Colombo
    ['2026-99-99', '2026-99-99'],
    ['a‮b​c', 'abc'],
    ['x'.repeat(501), `${'x'.repeat(500)}…`],
  ])('%j', async (value, expected) => expect(texts(await only(value))).toEqual([expected]));

  it('nested objects and lists: indented lines', async () => {
    const field = await only({
      make: 'Sample',
      owners: ['A', 'B'],
      engine: { power_kw: 70, dates: { built: '2020-02-03' } },
      rows: [{ a: 1 }],
    });
    expect(field.lines).toEqual([
      { text: 'Make: Sample', indent: 1 },
      { text: 'Owners', indent: 1 },
      { text: 'A', indent: 2 },
      { text: 'B', indent: 2 },
      { text: 'Engine', indent: 1 },
      { text: 'Power kw: 70', indent: 3 },
      { text: 'Dates', indent: 3 },
      { text: 'Built: 3 Feb 2020', indent: 5 },
      { text: 'Rows', indent: 1 },
      { text: 'A: 1', indent: 4 },
    ]);
  });

  it('an address keeps members it does not know', async () => {
    const { choose } = await view({
      payload: KYC_PAYLOAD,
      claims: { permanent_address: { line1: 'One', city: 'Two', landmark: 'Three' } },
    });
    expect(choose[0]!.fields[0]!.lines).toEqual([
      { text: 'One', indent: 0 },
      { text: 'Two', indent: 0 },
      { text: 'Landmark: Three', indent: 1 },
    ]);
  });

  it('very deep nesting ends', async () => {
    let value: unknown = 'x';
    for (let i = 0; i < 50; i += 1) value = [value];
    expect(texts(await only(value))).toEqual(['…']);
  });

  it.each([
    'https://tracker.example/x.jpg',
    'data:image/svg+xml;base64,AAAA',
    'data:image/jpeg;base64,AAAA"><x',
    'file:///data/x.jpg',
    7,
  ])(
    'a portrait that is not a picture inside the credential is never loaded: %s',
    async (value) => {
      const field = await only(value, 'portrait');
      expect(field.photo).toBeUndefined();
      expect(texts(field)).toEqual([en.detail.photoUnavailable]);
    },
  );

  it('a credential without the usual members has fewer rows, and does not fail', async () => {
    const decoded = { header: {}, payload: { iat: 'soon', exp: -1 }, disclosures: [] };
    const result = buildClaimView(
      { ...decoded, holderKid: 'short', receivedAt: '2026-01-11T08:00:00Z' },
      [],
      'en',
      NOW,
    );
    expect(result.always).toEqual([]);
    expect(result.choose).toEqual([]);
    expect(result.holderName).toBeNull();
    expect(pairs(result.technical)).toEqual([
      ['Wallet key ID', 'short'],
      ['Received on', '11 Jan 2026'],
    ]);
  });

  it('no issuer name: the host; an unknown type: its identifier and one group', async () => {
    const { always, choose } = await view({
      payload: { issuer_name: undefined, vct: 'urn:other:type', status: 'x' },
    });
    expect(pairs(always).slice(0, 2)).toEqual([
      ['Issuer', '192.168.1.20:4000'],
      ['Credential type', 'urn:other:type'],
    ]);
    expect(choose.map((g) => g.id)).toEqual(['other']);
  });

  it('shorten leaves a short id alone', () => {
    expect(shorten('1234567890123456')).toBe('1234567890123456');
    expect(shorten('12345678901234567')).toBe('12345678…4567');
  });
});

describe('labels', () => {
  const t = (language: Language) => i18n.getFixedT(language);
  const label = (labels: StoredClaimLabel[], name: string, language: Language = 'en') =>
    claimLabel(t(language), labels, name, language);

  it('stored, then built-in, then the other language, then the readable name', () => {
    const both = [{ name: 'nic_number', en: 'ID no. (issuer)', si: 'අංකය' }];
    expect(label(both, 'nic_number')).toBe('ID no. (issuer)');
    expect(label(both, 'nic_number', 'si')).toBe('අංකය');
    const english = [
      { name: 'nic_number', en: 'ID no. (issuer)' },
      { name: 'own_claim', en: 'Own claim (issuer)' },
    ];
    expect(label(english, 'nic_number', 'si')).toBe(si.claims.labels.nic_number); // Sinhala first
    expect(label(english, 'own_claim', 'si')).toBe('Own claim (issuer)');
    expect(label([{ name: 'own_claim', si: 'තමන්ගේ' }], 'own_claim')).toBe('තමන්ගේ');
    expect(label([], 'nic_number')).toBe('NIC number');
    expect(label([], 'own_claim')).toBe('Own claim');
  });

  it('stored labels are used in the view; names of object members do not count as labels', async () => {
    const { choose } = await view({}, { labels: [{ name: 'full_name', en: 'Name (issuer)' }] });
    expect(choose[0]!.fields[0]!.label).toBe('Name (issuer)');
    for (const name of ['constructor', '__proto__', 'toString']) {
      expect(typeof label([], name)).toBe('string');
    }
  });

  it.each([
    ['employee_id', 'Employee id'],
    ['homeTown', 'Home town'],
    ['a-b.c  d', 'A b c d'],
    ['__x__', 'X'],
    ['‮', '–'],
    ['y'.repeat(200), `Y${'y'.repeat(99)}`],
  ])('readableName(%j) = %s', (name, expected) => expect(readableName(name)).toBe(expected));

  it('the built-in labels are the schemas’ display names, in both languages', () => {
    for (const [locale, words] of [
      ['en', en.claims.labels],
      ['si', si.claims.labels],
    ] as const) {
      const fromSchemas = Object.assign(
        {},
        ...['employment', 'kyc'].map((file) => {
          const path = `../../docs/schemas/${file}-credential.v1.schema.json`;
          const schema = JSON.parse(readFileSync(join(__dirname, path), 'utf8')) as {
            'x-univault': { display: { claims: Record<string, Record<string, string>> } };
          };
          return Object.fromEntries(
            Object.entries(schema['x-univault'].display.claims).map(([k, v]) => [k, v[locale]]),
          );
        }),
      ) as Record<string, string>;
      const { kyc_verification_date: _own, ...shared } = words;
      expect(shared).toEqual(fromSchemas);
    }
  });

  it('labelsToStore: en and si, cleaned, limited; nothing else', () => {
    const display = (...entries: [string, string?][]) =>
      entries.map(([name, locale]) => ({ name, locale }));
    expect(
      labelsToStore([
        { name: 'a', display: display(['Name A', 'en-US'], ['නම', 'si-LK'], ['Nom', 'fr']) },
        { name: 'b', display: display(['  B‮ ']) }, // no language: English
        { name: 'c', display: display(['Nom', 'fr']) },
        { name: 'd', display: [] },
        { name: 'e', display: display(['​', 'en']) },
        { name: 'f', display: display(['නම', 'SI']) },
        { name: '', display: display(['X']) },
        { name: 'g', display: display(['x'.repeat(150), 'en']) },
      ]),
    ).toEqual([
      { name: 'a', en: 'Name A', si: 'නම' },
      { name: 'b', en: 'B' },
      { name: 'f', si: 'නම' },
      { name: 'g', en: 'x'.repeat(100) },
    ]);
    const many = Array.from({ length: 150 }, (_, n) => ({
      name: `c${n}`,
      display: display(['X']),
    }));
    expect(labelsToStore(many)).toHaveLength(MAX_STORED_LABELS);
  });
});
