/**
 * The built-in verification templates (Decision 040): against the schema files, and their DCQL against
 * OpenID4VP 1.0 (sections 6, 6.1, 6.3, 6.4.1, 7 and B.3.5; examples of 7.4 and Appendix D).
 */
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { readCredentialSchemas } from '../src/node.js';
import {
  checkTemplate,
  currentTemplates,
  describeTemplate,
  effectiveStatusMaxAge,
  findTemplate,
  MAX_OPTIONAL_ATTRIBUTES,
  PLATFORM_STATUS_MAX_AGE_SECONDS,
  PURPOSE_CLAIM,
  purposeClaim,
  templateSchemaOf,
  toDcqlQuery,
  VERIFICATION_TEMPLATES,
  type TemplateAttribute,
  type TemplateSchemas,
  type VerificationTemplate,
} from '../src/templates.js';

const files = readCredentialSchemas(fileURLToPath(new URL('../../docs/schemas/', import.meta.url)));
const schemas: TemplateSchemas = {
  EmploymentCredential: templateSchemaOf(files.EmploymentCredential),
  KYCCredential: templateSchemaOf(files.KYCCredential),
};
const EMPLOYMENT = 'urn:univault:vct:EmploymentCredential:1';
const KYC = 'urn:univault:vct:KYCCredential:1';

const attribute = (path: string[], required = true): TemplateAttribute => ({
  path: path as [string, ...string[]],
  required,
  reason: { en: 'r', si: 'r' },
});
const template = (changes: Partial<VerificationTemplate> = {}): VerificationTemplate => ({
  id: 'test-template',
  version: 1,
  name: { en: 'n', si: 'n' },
  purpose: { en: 'p', si: 'p' },
  holderPurpose: { en: 'h', si: 'h' },
  credentialTypes: [KYC],
  attributes: [attribute(['full_name'])],
  acceptedIssuers: 'any',
  ...changes,
});
const pathsOf = (t: VerificationTemplate) => t.attributes.map((a) => a.path.join('.'));

// ---------------------------------------------------------------------------
describe('the built-in templates', () => {
  /** What each released version asks for. Released = never changed: add a line, do not edit one. */
  const RELEASED: Record<string, { types: string[]; required: string[]; optional: string[] }> = {
    'employment-verification@1': {
      types: [EMPLOYMENT],
      required: ['full_name', 'employee_id', 'designation'],
      optional: [],
    },
    'kyc-verification@1': {
      types: [KYC],
      required: [
        'full_name',
        'id_document_type',
        'id_document_number',
        'date_of_birth',
        'nationality',
        'permanent_address',
      ],
      optional: [],
    },
    'age-verification@1': { types: [KYC], required: ['age_over_18'], optional: [] },
    // Decision 047: nationality optional (the same claims as v1, none more)
    'kyc-verification@2': {
      types: [KYC],
      required: [
        'full_name',
        'id_document_type',
        'id_document_number',
        'date_of_birth',
        'permanent_address',
      ],
      optional: ['nationality'],
    },
  };

  it('ask for exactly what was released: a change is a new version', () => {
    expect(
      Object.fromEntries(
        VERIFICATION_TEMPLATES.map((t) => [
          `${t.id}@${t.version}`,
          {
            types: [...t.credentialTypes],
            required: pathsOf({ ...t, attributes: t.attributes.filter((a) => a.required) }),
            optional: pathsOf({ ...t, attributes: t.attributes.filter((a) => !a.required) }),
          },
        ]),
      ),
    ).toEqual(RELEASED);
  });

  /** Versions of an id count 1, 2, 3 and never ask for more: an organisation enabled the id. */
  const versionProblems = (all: readonly VerificationTemplate[]) =>
    all.flatMap((t, index) => {
      const before = all.slice(0, index).filter((other) => other.id === t.id);
      const problems = t.version === before.length + 1 ? [] : [`${t.id}: version`];
      for (const path of pathsOf(t))
        if (before.length > 0 && !pathsOf(before.at(-1)!).includes(path))
          problems.push(`${t.id}: ${path}`);
      return problems;
    });

  it('a new version never asks for more than the one before', () => {
    expect(versionProblems(VERIFICATION_TEMPLATES)).toEqual([]);
    // and the rule finds it
    const v1 = template();
    const more = template({
      version: 2,
      attributes: [attribute(['full_name']), attribute(['email'])],
    });
    expect(versionProblems([v1, more])).toEqual(['test-template: email']);
    expect(versionProblems([v1, template()])).toEqual(['test-template: version']);
  });

  it.each(VERIFICATION_TEMPLATES.map((t) => [`${t.id} v${t.version}`, t] as const))(
    '%s: every claim exists, is selectively disclosable and has a label',
    (_name, t) => {
      expect(checkTemplate(t, schemas)).toEqual([]);
    },
  );

  it.each(VERIFICATION_TEMPLATES.map((t) => [`${t.id} v${t.version}`, t] as const))(
    '%s: every credential of its types has the required claims',
    (_name, t) => {
      for (const vct of t.credentialTypes) {
        const [file] = Object.values(files).filter((f) => templateSchemaOf(f).vct === vct);
        for (const a of t.attributes.filter((x) => x.required))
          expect(file!.required, `${vct} ${a.path.join('.')}`).toContain(a.path[0]);
      }
    },
  );

  it('age verification accepts every type that has age_over_18, and no other', () => {
    const having = Object.values(schemas).filter((s) => s.claims.includes('age_over_18'));
    expect(findTemplate('age-verification')!.credentialTypes).toEqual(having.map((s) => s.vct));
    // the Employment credential has neither the claim nor a date of birth
    expect(schemas.EmploymentCredential.claims).not.toContain('age_over_18');
    expect(schemas.EmploymentCredential.claims).not.toContain('date_of_birth');
  });

  it('age verification accepts only age_over_18 = true; the expected value is not in the query', () => {
    const age = findTemplate('age-verification')!;
    expect(age.attributes.map((a) => [a.path[0], a.expected])).toEqual([['age_over_18', true]]);
    expect(JSON.stringify(toDcqlQuery(age))).not.toContain('expected');
    // no other template restricts a value
    for (const t of VERIFICATION_TEMPLATES.filter((x) => x.id !== 'age-verification'))
      expect(t.attributes.every((a) => a.expected === undefined)).toBe(true);
  });

  it('no template asks for department, portrait, mobile_number or occupation (data minimisation)', () => {
    for (const t of VERIFICATION_TEMPLATES)
      for (const claim of ['department', 'portrait', 'mobile_number', 'occupation'])
        expect(pathsOf(t), t.id).not.toContain(claim);
  });

  it('KYC asks for the nationality (v1 required, v2 optional), selectively disclosable and in every KYC credential', () => {
    const nationality = (version: number) =>
      findTemplate('kyc-verification', version)!.attributes.find(
        (a) => a.path[0] === 'nationality',
      );
    expect(nationality(1)).toMatchObject({
      required: true,
      reason: { en: 'Required for customer due diligence.' },
    });
    expect(nationality(2)).toMatchObject({
      required: false,
      reason: { en: 'Helps customer due diligence; it may be left out.' },
    });
    expect(findTemplate('kyc-verification')!.version).toBe(2);
    expect(schemas.KYCCredential.selectivelyDisclosable).toContain('nationality');
    expect(files.KYCCredential.required).toContain('nationality');
  });

  it('every template but KYC v2 has no optional claim; at most 3 anywhere (Decision 047)', () => {
    expect(MAX_OPTIONAL_ATTRIBUTES).toBe(3);
    const withOptional = VERIFICATION_TEMPLATES.filter((t) =>
      t.attributes.some((a) => !a.required),
    );
    expect(withOptional.map((t) => `${t.id}@${t.version}`)).toEqual(['kyc-verification@2']);
    // Employment v2: none. Its candidates either are banned (department, portrait) or not needed to confirm an
    // employment; and an optional claim the version before did not ask for is still "more" (a new id)
    expect(findTemplate('employment-verification')!.version).toBe(1);
  });

  it('the employer is the issuer, not a claim', () => {
    expect(findTemplate('employment-verification')!.issuerLabel!.en).toBe('Employer');
    expect(schemas.EmploymentCredential.claims.filter((c) => /employer/.test(c))).toEqual([]);
  });

  it('texts are there in English and in Sinhala script', () => {
    for (const t of VERIFICATION_TEMPLATES) {
      const texts = [t.name, t.purpose, ...t.attributes.map((a) => a.reason)];
      if (t.issuerLabel) texts.push(t.issuerLabel);
      for (const { en, si } of texts) {
        expect(en).toMatch(/^[\x20-\x7e]+$/);
        expect(si).toMatch(/[඀-෿]/);
      }
    }
  });
});

// ---------------------------------------------------------------------------
describe('checkTemplate', () => {
  it.each<[string, Partial<VerificationTemplate>, string]>([
    [
      'a claim that does not exist',
      { attributes: [attribute(['shoe_size'])] },
      `${KYC}: shoe_size is not in the schema`,
    ],
    [
      'a claim that one of the types does not have',
      { credentialTypes: [KYC, EMPLOYMENT], attributes: [attribute(['age_over_18'])] },
      `${EMPLOYMENT}: age_over_18 is not in the schema`,
    ],
    [
      'a part of a claim that is disclosed as a whole',
      { attributes: [attribute(['permanent_address', 'city'])] },
      `${KYC}: permanent_address.city is not disclosed on its own`,
    ],
    ['an unknown type', { credentialTypes: ['urn:x'] }, 'urn:x: no schema has this type'],
    ['no type', { credentialTypes: [] }, 'no credential type'],
    [
      'the same claim twice',
      { attributes: [attribute(['full_name']), attribute(['full_name'])] },
      'a claim is asked for twice',
    ],
    ['an id that DCQL refuses', { id: 'age.18' }, 'the id is not accepted'],
    [
      'nothing required',
      { attributes: [attribute(['full_name'], false)] },
      'no required attribute',
    ],
    [
      'too many optional attributes',
      {
        attributes: [
          attribute(['full_name']),
          ...['email', 'occupation', 'employer_name', 'nationality', 'portrait'].map((c) =>
            attribute([c], false),
          ),
        ],
      },
      `more than ${MAX_OPTIONAL_ATTRIBUTES} optional attributes`,
    ],
    [
      'one optional attribute more than 3',
      {
        attributes: [
          attribute(['full_name']),
          ...['email', 'employer_name', 'nationality', 'residential_address'].map((c) =>
            attribute([c], false),
          ),
        ],
      },
      'more than 3 optional attributes',
    ],
  ])('finds %s', (_label, changes, problem) => {
    expect(checkTemplate(template(changes), schemas)).toContain(problem);
  });

  it('accepts 3 optional attributes', () => {
    const three = template({
      attributes: [
        attribute(['full_name']),
        ...['email', 'employer_name', 'nationality'].map((c) => attribute([c], false)),
      ],
    });
    expect(checkTemplate(three, schemas)).toEqual([]);
  });

  it('finds a claim that is not selectively disclosable, or has no label in a language', () => {
    const changed = (kyc: Partial<(typeof schemas)['KYCCredential']>) =>
      checkTemplate(template(), {
        ...schemas,
        KYCCredential: { ...schemas.KYCCredential, ...kyc },
      });
    expect(changed({ selectivelyDisclosable: ['email'] })).toEqual([
      `${KYC}: full_name is not selectively disclosable`,
    ]);
    const { display } = schemas.KYCCredential;
    expect(
      changed({ display: { ...display, claims: { full_name: { en: 'Full name' } } } }),
    ).toEqual([`${KYC}: full_name has no label in both languages`]);
  });
});

describe('maxStatusAgeSeconds (Decision 060)', () => {
  const LIMIT_PROBLEM = `maxStatusAgeSeconds must be a whole number from 1 to the platform maximum (${PLATFORM_STATUS_MAX_AGE_SECONDS})`;

  it.each([1, 60, PLATFORM_STATUS_MAX_AGE_SECONDS])('accepts %s s', (seconds) => {
    expect(checkTemplate(template({ maxStatusAgeSeconds: seconds }), schemas)).toEqual([]);
  });

  it.each([PLATFORM_STATUS_MAX_AGE_SECONDS + 1, 3600, 0, -5, 59.5, Number.NaN])(
    'refuses %s s (above the platform maximum, or no whole positive number)',
    (seconds) => {
      expect(checkTemplate(template({ maxStatusAgeSeconds: seconds }), schemas)).toEqual([
        LIMIT_PROBLEM,
      ]);
    },
  );

  it('is 300 s, the default of the backend STATUS_MAX_AGE_SECONDS', () => {
    expect(PLATFORM_STATUS_MAX_AGE_SECONDS).toBe(300);
  });

  it('kyc-verification (v1 and v2) has 60 s; the others use the platform limit', () => {
    expect(
      VERIFICATION_TEMPLATES.map((t) => [`${t.id}@${t.version}`, t.maxStatusAgeSeconds ?? null]),
    ).toEqual([
      ['employment-verification@1', null],
      ['kyc-verification@1', 60],
      ['age-verification@1', null],
      ['kyc-verification@2', 60],
    ]);
  });

  it('is policy only: the DCQL query does not change with it', () => {
    const kyc = findTemplate('kyc-verification')!;
    const { maxStatusAgeSeconds: _limit, ...without } = kyc;
    expect(toDcqlQuery(without)).toEqual(toDcqlQuery(kyc));
  });

  it.each<[string, number, number | undefined, number]>([
    ['no template limit: the platform', 300, undefined, 300],
    ['a stricter template limit', 300, 60, 60],
    ['a platform set lower than the template', 30, 60, 30],
    ['equal', 60, 60, 60],
  ])('effectiveStatusMaxAge: %s', (_label, platform, own, expected) => {
    expect(
      effectiveStatusMaxAge(platform, own === undefined ? {} : { maxStatusAgeSeconds: own }),
    ).toBe(expected);
  });
});

describe('describeTemplate', () => {
  it('takes the labels and the type names from the schema files', () => {
    const described = describeTemplate(findTemplate('kyc-verification')!, schemas);
    expect(described.credentialTypes).toEqual([
      { vct: KYC, name: { en: 'KYC credential', si: 'KYC අක්තපත්‍රය' } },
    ]);
    expect(described.attributes.map((a) => a.label.en)).toEqual([
      'Full name',
      'ID document type',
      'ID document number',
      'Date of birth',
      'Nationality',
      'Permanent address',
    ]);
    expect(described.attributes[5]!.label.si).toBe('ස්ථිර ලිපිනය');
    expect(described.dcql).toEqual(toDcqlQuery(findTemplate('kyc-verification')!));
  });
});

describe('versions', () => {
  it('the newest version is used, an older one can be named', () => {
    const all = [template({ version: 1 }), template({ id: 'other' }), template({ version: 2 })];
    expect(currentTemplates(all).map((t) => [t.id, t.version])).toEqual([
      ['test-template', 2],
      ['other', 1],
    ]);
    expect(findTemplate('test-template', undefined, all)!.version).toBe(2);
    expect(findTemplate('test-template', 1, all)!.version).toBe(1);
    expect(findTemplate('test-template', 3, all)).toBeUndefined();
    expect(findTemplate('nothing')).toBeUndefined();
    expect(currentTemplates()).toHaveLength(3);
    expect(currentTemplates().map((t) => [t.id, t.version])).toEqual([
      ['employment-verification', 1],
      ['kyc-verification', 2],
      ['age-verification', 1],
    ]);
    // the older version stays: sessions made with it are checked against it
    expect(findTemplate('kyc-verification', 1)!.attributes.every((a) => a.required)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
/** The MUSTs of the specification that concern what a verifier writes. [] = conforms. */
function dcqlProblems(query: unknown): string[] {
  const problems: string[] = [];
  const must = (rule: boolean, text: string) => void (rule || problems.push(text));
  const list = (value: unknown): unknown[] => (Array.isArray(value) ? (value as unknown[]) : []);
  const isId = (value: unknown) => typeof value === 'string' && /^[A-Za-z0-9_-]+$/.test(value);
  const unique = (values: unknown[]) => new Set(values.map((v) => JSON.stringify(v))).size;
  const credentials = list((query as Record<string, unknown>).credentials) as Record<
    string,
    unknown
  >[];
  must(credentials.length > 0, '6: credentials is a non-empty array');
  must(unique(credentials.map((c) => c.id)) === credentials.length, '6.1: id is unique');
  for (const c of credentials) {
    must(isId(c.id), '6.1: id');
    must(c.format === 'dc+sd-jwt', 'B.3.1: format');
    const types = list((c.meta as Record<string, unknown> | undefined)?.vct_values);
    must(types.length > 0 && types.every((v) => typeof v === 'string'), 'B.3.5: vct_values');
    const claims = list(c.claims) as Record<string, unknown>[];
    if ('claims' in c) must(claims.length > 0, '6.1: claims is a non-empty array');
    must(unique(claims.map((x) => x.path)) === claims.length, '6.1: the same claim twice');
    for (const claim of claims) {
      const path = list(claim.path);
      must(
        path.length > 0 &&
          path.every(
            (p) =>
              typeof p === 'string' || p === null || (Number.isInteger(p) && (p as number) >= 0),
          ),
        '7: path',
      );
      if ('id' in claim) must(isId(claim.id), '6.3: id');
      if ('values' in claim) must(list(claim.values).length > 0, '6.3: values');
      if ('claim_sets' in c) must('id' in claim, '6.3: id is required with claim_sets');
    }
    const ids = claims.filter((x) => 'id' in x).map((x) => x.id);
    must(unique(ids) === ids.length, '6.3: id is unique');
    if ('claim_sets' in c) {
      must('claims' in c, '6.4.1: claim_sets without claims');
      const sets = list(c.claim_sets).map(list);
      must(sets.length > 0 && sets.every((s) => s.length > 0), '6.1: claim_sets');
      must(
        sets.flat().every((id) => ids.includes(id)),
        '6.1: claim_sets name claims',
      );
    }
  }
  return problems;
}

/** Copied from the specification (OpenID4VP 1.0, non-normative examples). */
const SPEC_7_4 = {
  credentials: [
    {
      id: 'my_credential',
      format: 'dc+sd-jwt',
      meta: { vct_values: ['https://credentials.example.com/identity_credential'] },
      claims: [
        { path: ['last_name'] },
        { path: ['first_name'] },
        { path: ['address', 'street_address'] },
      ],
    },
  ],
};
const SPEC_D_CLAIM_SETS = {
  credentials: [
    {
      id: 'pid',
      format: 'dc+sd-jwt',
      meta: { vct_values: ['https://credentials.example.com/identity_credential'] },
      claims: [
        { id: 'a', path: ['last_name'] },
        { id: 'b', path: ['postal_code'] },
        { id: 'c', path: ['locality'] },
        { id: 'd', path: ['region'] },
        { id: 'e', path: ['date_of_birth'] },
      ],
      claim_sets: [
        ['a', 'c', 'd', 'e'],
        ['a', 'b', 'e'],
      ],
    },
  ],
};
const SPEC_D_VALUES = {
  credentials: [
    {
      id: 'my_credential',
      format: 'dc+sd-jwt',
      meta: { vct_values: ['https://credentials.example.com/identity_credential'] },
      claims: [
        { path: ['last_name'], values: ['Doe'] },
        { path: ['first_name'] },
        { path: ['address', 'street_address'] },
        { path: ['postal_code'], values: ['90210', '90211'] },
      ],
    },
  ],
};

describe('toDcqlQuery', () => {
  it('the check accepts the examples of the specification, and refuses broken queries', () => {
    for (const example of [SPEC_7_4, SPEC_D_CLAIM_SETS, SPEC_D_VALUES])
      expect(dcqlProblems(example)).toEqual([]);
    const broken = (changes: object) =>
      dcqlProblems({ credentials: [{ ...SPEC_D_CLAIM_SETS.credentials[0], ...changes }] });
    expect(dcqlProblems({ credentials: [] })).toEqual(['6: credentials is a non-empty array']);
    expect(broken({ id: 'a.b' })).toEqual(['6.1: id']);
    expect(broken({ format: 'vc+sd-jwt' })).toEqual(['B.3.1: format']);
    expect(broken({ meta: {} })).toEqual(['B.3.5: vct_values']);
    expect(broken({ claims: SPEC_7_4.credentials[0]!.claims })).toContain(
      '6.3: id is required with claim_sets',
    );
    expect(broken({ claim_sets: [['z']] })).toEqual(['6.1: claim_sets name claims']);
  });

  const plain = VERIFICATION_TEMPLATES.filter((t) => t.attributes.every((a) => a.required));
  it.each(plain.map((t) => [`${t.id} v${t.version}`, t] as const))(
    '%s conforms, and asks for its claims and nothing else (no ids, no claim_sets)',
    (_name, t) => {
      const query = toDcqlQuery(t);
      expect(dcqlProblems(query)).toEqual([]);
      expect(query).toEqual({
        credentials: [
          {
            id: t.id,
            format: 'dc+sd-jwt',
            meta: { vct_values: [...t.credentialTypes] },
            claims: t.attributes.map((a) => ({ path: [...a.path] })),
          },
        ],
      });
    },
  );

  it('age verification, written out', () => {
    expect(toDcqlQuery(findTemplate('age-verification')!)).toEqual({
      credentials: [
        {
          id: 'age-verification',
          format: 'dc+sd-jwt',
          meta: { vct_values: ['urn:univault:vct:KYCCredential:1'] },
          claims: [{ path: ['age_over_18'] }],
        },
      ],
    });
  });

  it('the queries of the v1 templates are byte for byte what they were (Decision 047 changes none)', () => {
    const V1: Record<string, string> = {
      'employment-verification':
        '{"credentials":[{"id":"employment-verification","format":"dc+sd-jwt","meta":{"vct_values":["urn:univault:vct:EmploymentCredential:1"]},"claims":[{"path":["full_name"]},{"path":["employee_id"]},{"path":["designation"]}]}]}',
      'kyc-verification':
        '{"credentials":[{"id":"kyc-verification","format":"dc+sd-jwt","meta":{"vct_values":["urn:univault:vct:KYCCredential:1"]},"claims":[{"path":["full_name"]},{"path":["id_document_type"]},{"path":["id_document_number"]},{"path":["date_of_birth"]},{"path":["nationality"]},{"path":["permanent_address"]}]}]}',
      'age-verification':
        '{"credentials":[{"id":"age-verification","format":"dc+sd-jwt","meta":{"vct_values":["urn:univault:vct:KYCCredential:1"]},"claims":[{"path":["age_over_18"]}]}]}',
    };
    for (const [id, json] of Object.entries(V1))
      expect(JSON.stringify(toDcqlQuery(findTemplate(id, 1)!)), id).toBe(json);
  });

  it('KYC verification v2, written out: two claim sets, with the nationality first', () => {
    const query = toDcqlQuery(findTemplate('kyc-verification', 2)!);
    expect(dcqlProblems(query)).toEqual([]);
    expect(query).toEqual({
      credentials: [
        {
          id: 'kyc-verification',
          format: 'dc+sd-jwt',
          meta: { vct_values: ['urn:univault:vct:KYCCredential:1'] },
          claims: [
            { id: 'full_name', path: ['full_name'] },
            { id: 'id_document_type', path: ['id_document_type'] },
            { id: 'id_document_number', path: ['id_document_number'] },
            { id: 'date_of_birth', path: ['date_of_birth'] },
            { id: 'nationality', path: ['nationality'] },
            { id: 'permanent_address', path: ['permanent_address'] },
          ],
          claim_sets: [
            [
              'full_name',
              'id_document_type',
              'id_document_number',
              'date_of_birth',
              'nationality',
              'permanent_address',
            ],
            [
              'full_name',
              'id_document_type',
              'id_document_number',
              'date_of_birth',
              'permanent_address',
            ],
          ],
        },
      ],
    });
  });

  it.each(VERIFICATION_TEMPLATES.map((t) => [`${t.id} v${t.version}`, t] as const))(
    '%s: one claim set per combination of optional claims, each once, all required in each, the largest first',
    (_name, t) => {
      const [query] = toDcqlQuery(t).credentials;
      const optional = t.attributes.filter((a) => !a.required).map((a) => a.path.join('-'));
      const required = t.attributes.filter((a) => a.required).map((a) => a.path.join('-'));
      if (optional.length === 0) {
        expect(query).not.toHaveProperty('claim_sets');
        return;
      }
      const sets = query!.claim_sets!;
      expect(query!.claims.every((c) => typeof c.id === 'string')).toBe(true);
      expect(sets).toHaveLength(2 ** optional.length);
      expect(new Set(sets.map((set) => [...set].sort().join())).size).toBe(sets.length);
      for (const set of sets) expect(set).toEqual(expect.arrayContaining(required));
      for (let i = 1; i < sets.length; i++)
        expect(sets[i - 1]!.length).toBeGreaterThanOrEqual(sets[i]!.length);
      expect(sets[0]).toHaveLength(t.attributes.length);
      expect(sets.at(-1)).toEqual(required);
    },
  );

  it('KYC verification v1, written out', () => {
    expect(toDcqlQuery(findTemplate('kyc-verification', 1)!)).toEqual({
      credentials: [
        {
          id: 'kyc-verification',
          format: 'dc+sd-jwt',
          meta: { vct_values: ['urn:univault:vct:KYCCredential:1'] },
          claims: [
            { path: ['full_name'] },
            { path: ['id_document_type'] },
            { path: ['id_document_number'] },
            { path: ['date_of_birth'] },
            { path: ['nationality'] },
            { path: ['permanent_address'] },
          ],
        },
      ],
    });
  });

  it('gives the example of section 7.4', () => {
    expect(
      toDcqlQuery(
        template({
          id: 'my_credential',
          credentialTypes: ['https://credentials.example.com/identity_credential'],
          attributes: [
            attribute(['last_name']),
            attribute(['first_name']),
            attribute(['address', 'street_address']),
          ],
        }),
      ),
    ).toEqual(SPEC_7_4);
  });

  it('several types are alternatives of one credential query', () => {
    const query = toDcqlQuery(template({ credentialTypes: [KYC, EMPLOYMENT] }));
    expect(query.credentials).toHaveLength(1);
    expect(query.credentials[0]!.meta.vct_values).toEqual([KYC, EMPLOYMENT]);
    expect(dcqlProblems(query)).toEqual([]);
  });

  it('3 optional claims: 8 claim sets, the fullest first, the required alone last', () => {
    const query = toDcqlQuery(
      template({
        attributes: [
          attribute(['full_name']),
          ...['a', 'b', 'c'].map((name) => attribute([name], false)),
        ],
      }),
    );
    expect(query.credentials[0]!.claim_sets).toEqual([
      ['full_name', 'a', 'b', 'c'],
      ['full_name', 'a', 'b'],
      ['full_name', 'a', 'c'],
      ['full_name', 'b', 'c'],
      ['full_name', 'a'],
      ['full_name', 'b'],
      ['full_name', 'c'],
      ['full_name'],
    ]);
  });

  it('optional claims: claim_sets with all required claims in each, the fullest first', () => {
    const query = toDcqlQuery(
      template({
        attributes: [
          attribute(['email'], false),
          attribute(['full_name']),
          attribute(['occupation'], false),
        ],
      }),
    );
    expect(dcqlProblems(query)).toEqual([]);
    expect(query.credentials[0]).toMatchObject({
      claims: [
        { id: 'email', path: ['email'] },
        { id: 'full_name', path: ['full_name'] },
        { id: 'occupation', path: ['occupation'] },
      ],
      claim_sets: [
        ['email', 'full_name', 'occupation'],
        ['email', 'full_name'],
        ['full_name', 'occupation'],
        ['full_name'],
      ],
    });
  });

  it('does not hand out the template itself', () => {
    const query = toDcqlQuery(findTemplate('age-verification')!);
    query.credentials[0]!.meta.vct_values.push('urn:more');
    query.credentials[0]!.claims[0]!.path.push('more');
    expect(checkTemplate(findTemplate('age-verification')!, schemas)).toEqual([]);
  });

  it('refuses a template without a required claim, and one with too many optional ones', () => {
    expect(() => toDcqlQuery(template({ attributes: [] }))).toThrow('no required attribute');
    expect(() =>
      toDcqlQuery(
        template({
          attributes: [
            attribute(['full_name']),
            ...['a', 'b', 'c', 'd'].map((name) => attribute([name], false)),
          ],
        }),
      ),
    ).toThrow('more than 3 optional attributes');
  });
});

// ---------------------------------------------------------------------------
describe('the purpose shown to holders (Decision 046)', () => {
  /** Reviewed wording (3 Dec 2026). A change is display only: no new version, a changelog line in templates.md. */
  const WORDING: Record<string, string> = {
    'employment-verification@1': 'Confirm your employment details',
    'kyc-verification@1': 'Confirm your identity',
    'age-verification@1': 'Confirm you are 18 or older',
    'kyc-verification@2': 'Confirm your identity',
  };

  it('every version has one, in English and in Sinhala script, short and without a full stop', () => {
    expect(
      Object.fromEntries(
        VERIFICATION_TEMPLATES.map((t) => [`${t.id}@${t.version}`, t.holderPurpose.en]),
      ),
    ).toEqual(WORDING);
    for (const { holderPurpose } of VERIFICATION_TEMPLATES) {
      expect(holderPurpose.si).toMatch(/\p{Script=Sinhala}/u);
      for (const text of [holderPurpose.en, holderPurpose.si]) {
        expect(text.length).toBeLessThanOrEqual(60);
        expect(text).not.toMatch(/[.<>]$|[<>]/);
      }
    }
  });

  it('is not part of the query: the DCQL of a template does not change with it', () => {
    for (const t of VERIFICATION_TEMPLATES) {
      const other = { ...t, holderPurpose: { en: 'Something else', si: 'වෙනත්' } };
      expect(toDcqlQuery(other)).toEqual(toDcqlQuery(t));
    }
  });

  it('a template without one in both languages is a problem', () => {
    expect(checkTemplate(template({ holderPurpose: { en: ' ', si: 'h' } }), schemas)).toContain(
      'no purpose for holders in both languages',
    );
    expect(checkTemplate(template({ holderPurpose: { en: 'h', si: '' } }), schemas)).toContain(
      'no purpose for holders in both languages',
    );
    expect(checkTemplate(template(), schemas)).toEqual([]);
  });

  it('the signed claim names the template and version, never a text', () => {
    expect(PURPOSE_CLAIM).toBe('univault_purpose');
    const kyc = findTemplate('kyc-verification')!;
    expect(purposeClaim(kyc)).toEqual({ template_id: 'kyc-verification', version: 2 });
    expect(JSON.stringify(purposeClaim(kyc))).not.toContain(kyc.holderPurpose.en);
  });

  it('describeTemplate() keeps it', () => {
    const age = findTemplate('age-verification')!;
    expect(describeTemplate(age, schemas).holderPurpose).toEqual(age.holderPurpose);
  });
});
