/**
 * The name rule over holder claims (Decision 094): the schema lists its free-text claims in
 * `x-univault.scriptCheckedFields`; scriptIssues() reports each one that mixes alphabets. Sinhala, Tamil and Latin
 * (alone or together) pass; ID numbers, codes and emails are never listed, so their strict patterns stay as they are.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  MIXED_SCRIPTS_MESSAGE,
  scriptCheckedFields,
  scriptIssues,
  toClaimIssues,
} from '../src/index.js';
import { createClaimsAjv, readCredentialSchemas } from '../src/node.js';

const schemas = readCredentialSchemas(
  fileURLToPath(new URL('../../docs/schemas/', import.meta.url)),
);

const fixture = (name: string) =>
  JSON.parse(
    readFileSync(new URL(`../../docs/schemas/${name}`, import.meta.url), 'utf8'),
  ) as unknown;

describe('scriptCheckedFields', () => {
  it('reads the list of each schema: names, job and address texts only, never IDs, codes or emails', () => {
    expect(scriptCheckedFields(schemas.EmploymentCredential)).toEqual([
      'full_name',
      'designation',
      'department',
      'work_location',
    ]);
    const kyc = scriptCheckedFields(schemas.KYCCredential);
    expect(kyc).toContain('full_name');
    expect(kyc).toContain('permanent_address.line1');
    expect(kyc).toContain('residential_address.city');
    for (const strict of [
      'employee_id',
      'nic_number',
      'id_document_number',
      'work_email',
      'email',
      'mobile_number',
      'nationality',
      'permanent_address.postal_code',
    ]) {
      expect([...scriptCheckedFields(schemas.EmploymentCredential), ...kyc]).not.toContain(strict);
    }
  });

  it('every listed path is a string property of its schema', () => {
    for (const schema of [schemas.EmploymentCredential, schemas.KYCCredential]) {
      const root = schema as { properties: Record<string, { type?: string; $ref?: string }> };
      const defs = (
        schema as { $defs?: Record<string, { properties: Record<string, { type?: string }> }> }
      ).$defs;
      for (const path of scriptCheckedFields(schema)) {
        const [top, sub] = path.split('.') as [string, string | undefined];
        const property = root.properties[top];
        expect(property, path).toBeDefined();
        if (sub === undefined) expect(property!.type, path).toBe('string');
        else {
          const def = property!.$ref!.split('/').at(-1)!;
          expect(defs![def]!.properties[sub]!.type, path).toBe('string');
        }
      }
    }
  });

  it('is empty without the block or with something else in it', () => {
    expect(scriptCheckedFields(null)).toEqual([]);
    expect(scriptCheckedFields({})).toEqual([]);
    expect(scriptCheckedFields({ 'x-univault': { scriptCheckedFields: 'full_name' } })).toEqual([]);
    expect(scriptCheckedFields({ 'x-univault': { scriptCheckedFields: ['a', 3] } })).toEqual(['a']);
  });
});

describe('scriptIssues', () => {
  const employment = (claims: Record<string, unknown>) =>
    scriptIssues(schemas.EmploymentCredential, claims);

  it.each([
    'පෙරේරා මහතා', // Sinhala
    'நிஷாந்தி கணேசன்', // Tamil
    'Nimal Perera',
    'නිමල් Perera', // Sinhala with Latin: allowed together
    'Café Société',
  ])('accepts %j as a name', (name) => {
    expect(employment({ full_name: name, designation: 'ජ්‍යෙෂ්ඨ ඉංජිනේරු' })).toEqual([]);
  });

  it('refuses a name that mixes Latin with Cyrillic, or Greek, with the shared message', () => {
    expect(employment({ full_name: 'Nimal Pеrera' /* Cyrillic е */ })).toEqual([
      { path: 'full_name', code: 'mixedScripts', message: MIXED_SCRIPTS_MESSAGE },
    ]);
    expect(employment({ full_name: 'Nimal', designation: 'Μanager' /* Greek Μ */ })).toEqual([
      { path: 'designation', code: 'mixedScripts', message: MIXED_SCRIPTS_MESSAGE },
    ]);
  });

  it('checks nested address texts and ignores absent or non-string values', () => {
    expect(
      scriptIssues(schemas.KYCCredential, {
        full_name: 'සුනිල් ද සිල්වා',
        permanent_address: { line1: '12 Gаlle Road' /* Cyrillic а */, city: 'කොළඹ' },
        residential_address: null,
        occupation: 42,
      }),
    ).toEqual([
      { path: 'permanent_address.line1', code: 'mixedScripts', message: MIXED_SCRIPTS_MESSAGE },
    ]);
    expect(scriptIssues(schemas.KYCCredential, null)).toEqual([]);
  });

  it('the schema itself accepts Sinhala names (no Latin-only pattern on a listed field)', () => {
    const ajv = createClaimsAjv();
    const validate = ajv.compile(schemas.EmploymentCredential);
    const claims = {
      employee_id: 'EMP-0001',
      full_name: 'කසුන් ජයසූරිය',
      nic_number: '199012345678',
      designation: 'ජ්‍යෙෂ්ඨ මෘදුකාංග ඉංජිනේරු',
      department: 'තොරතුරු තාක්ෂණ',
      employment_type: 'permanent',
      date_of_joining: '2024-01-15',
      work_location: 'කොළඹ 03',
    };
    expect(validate(claims) ? [] : toClaimIssues(validate.errors)).toEqual([]);
    // ...while an ID number stays strictly ASCII
    expect(validate({ ...claims, nic_number: '෧෩෩෩෩෩෩෩෩V' })).toBe(false);
  });

  it('the schema files on disk carry the same lists (no drift between the file and the loader)', () => {
    expect(scriptCheckedFields(fixture('employment-credential.v1.schema.json'))).toEqual(
      scriptCheckedFields(schemas.EmploymentCredential),
    );
  });
});
