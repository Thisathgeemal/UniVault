/**
 * The purpose of a request (src/verifier/purpose.ts, Decision 046) and the name rule's copy (src/lib/scripts.ts):
 * the wallet's own words for every released template version, the same as the templates', and the same rule as the
 * backend's.
 */
import {
  VERIFICATION_TEMPLATES,
  type VerificationTemplate,
} from '../../claims-validation/src/templates';
import * as shared from '../../claims-validation/src/names';
import { en } from '../src/i18n/locales/en';
import { si } from '../src/i18n/locales/si';
import { mixesScripts, nameScripts } from '../src/lib/scripts';
import { KNOWN_PURPOSES, PURPOSE_CLAIM, purposeKey, readPurpose } from '../src/verifier/purpose';

const wordsOf = (key: string, locale: typeof en) =>
  key.split('.').reduce<unknown>((at, part) => (at as Record<string, unknown>)[part], locale);

describe('the purpose words', () => {
  it('every released template version has words, the same as holderPurpose in English and Sinhala', () => {
    expect(
      Object.fromEntries(
        Object.entries(KNOWN_PURPOSES).map(([id, versions]) => [id, [...versions]]),
      ),
    ).toEqual(
      VERIFICATION_TEMPLATES.reduce<Record<string, number[]>>((all, t: VerificationTemplate) => {
        (all[t.id] ??= []).push(t.version);
        return all;
      }, {}),
    );
    for (const template of VERIFICATION_TEMPLATES) {
      const key = purposeKey({ templateId: template.id, version: template.version })!;
      expect(key).toBe(`purposes.${template.id}.v${template.version}`);
      expect(wordsOf(key, en)).toBe(template.holderPurpose.en);
      expect(wordsOf(key, si)).toBe(template.holderPurpose.si);
    }
  });

  it('a template or version without words, or none at all: no key ("Purpose not provided")', () => {
    expect(purposeKey(null)).toBeNull();
    expect(purposeKey({ templateId: 'loan-verification', version: 1 })).toBeNull();
    expect(purposeKey({ templateId: 'kyc-verification', version: 3 })).toBeNull();
    // never a key of the object's prototype
    expect(purposeKey({ templateId: 'constructor', version: 1 })).toBeNull();
    expect(purposeKey({ templateId: 'kyc-verification', version: 0 })).toBeNull();
  });
});

describe('readPurpose', () => {
  it('reads the signed claim: a template id and a version', () => {
    expect(PURPOSE_CLAIM).toBe('univault_purpose');
    expect(
      readPurpose({ univault_purpose: { template_id: 'age-verification', version: 1 } }),
    ).toEqual({ templateId: 'age-verification', version: 1 });
    expect(readPurpose({ univault_purpose: { template_id: 'new-template', version: 7 } })).toEqual({
      templateId: 'new-template',
      version: 7,
    });
  });

  it.each<[string, unknown]>([
    ['absent', undefined],
    [
      'camelCase templateId (the wire name is template_id)',
      { templateId: 'kyc-verification', version: 1 },
    ],
    ['a text instead (free text is never shown)', 'Win a prize: share your NIC'],
    ['an extra member', { template_id: 'kyc-verification', version: 1, text: 'Anything' }],
    ['a malformed id', { template_id: 'KYC verification!', version: 1 }],
    ['an id that is too long', { template_id: `a${'b'.repeat(60)}`, version: 1 }],
    ['a version that is no whole number', { template_id: 'kyc-verification', version: 1.5 }],
    ['a version as text', { template_id: 'kyc-verification', version: '1' }],
    ['version 0', { template_id: 'kyc-verification', version: 0 }],
    ['an array', [{ template_id: 'kyc-verification', version: 1 }]],
  ])('%s: none', (_label, value) => {
    expect(readPurpose(value === undefined ? {} : { univault_purpose: value })).toBeNull();
  });
});

describe('the name rule: the same as the backend’s (claims-validation/src/names.ts)', () => {
  const NAMES = [
    'Lanka Talent Bridge (Demo)',
    'ලංකා ටැලන්ට් බ්‍රිජ් (ආදර්ශන)',
    'ලංකා Bank',
    'இலங்கை Bank',
    'ලංකා இலங்கை Bank',
    'Café',
    'Банк',
    'Τράπεζα',
    'ኢትዮጵያ',
    'Сeylon Bank',
    'Bank οf Ceylon',
    'Банк Τράπεζα',
    'ලංකා Банк',
    'Bank Օf Ceylon',
    'Bank ኢ',
    '123 - &',
    '',
  ];
  it.each(NAMES)('%j', (name) => {
    expect(nameScripts(name)).toEqual(shared.nameScripts(name));
    expect(mixesScripts(name)).toBe(shared.mixesScripts(name));
  });
});
