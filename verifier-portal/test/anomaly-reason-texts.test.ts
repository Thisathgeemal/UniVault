/**
 * THE activity check reason words (src/anomaly/anomaly-reason-texts.ts, Decision 088): every feature of feature set v1
 * (docs/ai/features-v1.md, ai-service/features/registry.py) and every field of the score request
 * (docs/api/ai-service/score-request.schema.json) has words in English and Sinhala, read from those files so that a new
 * feature or field fails here until it has words. Holder-related reasons are ONE generic sentence without a number;
 * unknown names get the generic words.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { en, i18n, si } from '../src/i18n/index.js';
import {
  anomalyReasonKey,
  anomalyReasonTexts,
  FEATURE_SOURCES,
  HOLDER_REASON_FIELDS,
  isHolderReason,
  VERIFIER_REASON_FIELDS,
} from '../src/anomaly/anomaly-reason-texts.js';

// the tests run in verifier-portal/ (jsdom: import.meta.url is no file URL)
const repo = (path: string) => readFileSync(resolve(process.cwd(), '..', path), 'utf8');
const SINHALA = /[඀-෿]/;

/** docs/ai/features-v1.md §2: `| n | \`feature\` | \`source\`[, \`source\`] | …` → [feature, first source]. */
const DOC_FEATURES = [
  ...repo('docs/ai/features-v1.md').matchAll(/^\| \d+\s+\| `([a-z0-9_]+)`\s*\| `([a-z0-9_]+)`/gm),
].map((m) => [m[1]!, m[2]!] as const);
/** ai-service/features/registry.py: the hand-written FeatureSpecs (name, description…, (sources…)) and the flagged map. */
const REGISTRY = repo('ai-service/features/registry.py');
const REGISTRY_FEATURES = [
  ...REGISTRY.matchAll(/FeatureSpec\(\s*"([a-z0-9_]+)",[\s\S]*?\(\s*"([a-z0-9_]+)"/g),
].map((m) => [m[1]!, m[2]!] as const);
const SCHEMA = JSON.parse(repo('docs/api/ai-service/score-request.schema.json')) as {
  properties: { event: { properties: object }; context: { properties: object } };
};
const REQUEST_FIELDS = [
  ...Object.keys(SCHEMA.properties.event.properties),
  ...Object.keys(SCHEMA.properties.context.properties),
];
const words = (locale: typeof en, key: string) =>
  (locale.activity.reasons as Record<string, string>)[key.replace('activity.reasons.', '')];

describe('every feature of feature set v1 has words', () => {
  it('the documentation lists the 24 features; the registry’s hand-written ones agree', () => {
    expect(DOC_FEATURES).toHaveLength(24);
    expect(REGISTRY_FEATURES.length).toBeGreaterThanOrEqual(18);
    const doc = new Map(DOC_FEATURES);
    for (const [name, source] of REGISTRY_FEATURES) expect(doc.get(name), name).toBe(source);
  });

  it('FEATURE_SOURCES is exactly the documented feature → source map', () => {
    expect(FEATURE_SOURCES).toEqual(Object.fromEntries(DOC_FEATURES));
  });

  it.each(DOC_FEATURES)(
    '%s (source %s): its own words, or the holder words; never the generic ones',
    (feature) => {
      const key = anomalyReasonKey(feature);
      expect(key).not.toBe('activity.reasons.generic');
      expect(words(en, key)).toMatch(/\w/);
      expect(words(si, key)).toMatch(SINHALA);
      expect(anomalyReasonTexts(i18n.t, [feature])).toEqual([words(en, key)]);
    },
  );
});

describe('every field of the score request has words', () => {
  it('the schema has the fields of contract 1.2', () => {
    expect(REQUEST_FIELDS).toContain('org_sessions_1h');
    expect(REQUEST_FIELDS).toContain('credential_distinct_verifiers_1h');
    expect(REQUEST_FIELDS.length).toBeGreaterThanOrEqual(30);
  });

  it.each(REQUEST_FIELDS)('%s', (field) => {
    const key = anomalyReasonKey(field);
    expect(key).not.toBe('activity.reasons.generic');
    expect(words(en, key)).toMatch(/\w/);
    expect(words(si, key)).toMatch(SINHALA);
  });

  it('the lists cover the request fields exactly, each in one list', () => {
    expect([...VERIFIER_REASON_FIELDS, ...HOLDER_REASON_FIELDS].sort()).toEqual(
      [...REQUEST_FIELDS].sort(),
    );
    for (const field of HOLDER_REASON_FIELDS)
      expect(VERIFIER_REASON_FIELDS as readonly string[]).not.toContain(field);
  });
});

describe('holder-related reasons (Decision 088)', () => {
  const HOLDER = [
    'credential_verifications_1h',
    'credential_distinct_verifiers_1h',
    'log_credential_distinct_verifiers_1h',
    'log_credential_distinct_verifiers_1h_missing',
    'network_hint_sessions_1h',
    'device_unrecognised',
    'device_unrecognised_missing',
    'device_platform',
    // a credential-level field the portal does not know yet: generic holder words too
    'credential_new_count_24h',
  ];

  it.each(HOLDER)('%s: the one generic sentence, no number or value', (name) => {
    expect(isHolderReason(name)).toBe(true);
    expect(anomalyReasonKey(name)).toBe('activity.reasons.holder');
    const [text] = anomalyReasonTexts(i18n.t, [name]);
    expect(text).toBe('Unusual usage pattern for this credential');
    expect(text).not.toMatch(/\d/);
  });

  it('the holder words in both languages have no digit; the credential TYPE is not a holder reason', () => {
    expect(en.activity.reasons.holder).not.toMatch(/\d/);
    expect(si.activity.reasons.holder).not.toMatch(/\d/);
    expect(si.activity.reasons.holder).toMatch(SINHALA);
    expect(isHolderReason('credential_type')).toBe(false);
    expect(isHolderReason('cred_other')).toBe(false);
  });

  it('no reason words hold a count or a value (only the time window "24 hours" is a number)', () => {
    for (const locale of [en, si])
      for (const [key, text] of Object.entries(locale.activity.reasons))
        expect(text.replace(/24 hours|පැය 24/, ''), key).not.toMatch(/\d/);
  });

  it('several holder reasons: one sentence, in the service’s order with the others', () => {
    expect(
      anomalyReasonTexts(i18n.t, [
        'org_sessions_1h',
        'credential_distinct_verifiers_1h',
        'credential_verifications_1h',
        'hour_of_day',
        'hour_sin',
      ]),
    ).toEqual([
      en.activity.reasons.org_sessions_1h,
      en.activity.reasons.holder,
      en.activity.reasons.hour_of_day,
    ]);
  });
});

describe('unknown names and the locales', () => {
  it.each([
    'something_new',
    '',
    'Org_Sessions_1h',
    'constructor',
    '__proto__',
    'holder',
    'generic',
  ])('%s: the generic words', (name) => {
    expect(anomalyReasonKey(name)).toBe('activity.reasons.generic');
    expect(anomalyReasonTexts(i18n.t, [name])).toEqual([en.activity.reasons.generic]);
  });

  it('the locales have exactly the fields, the holder and the generic words', () => {
    const expected = [...VERIFIER_REASON_FIELDS, 'holder', 'generic'].sort();
    expect(Object.keys(en.activity.reasons).sort()).toEqual(expected);
    expect(Object.keys(si.activity.reasons).sort()).toEqual(expected);
  });

  it('no reasons: no words', () => {
    expect(anomalyReasonTexts(i18n.t, [])).toEqual([]);
  });
});
