/**
 * THE reason words (src/verify/reason-texts.ts): every reason code of the backend's verifyPresentationForSession() has its own
 * words in English and Sinhala, under its check, and nothing else is there. The backend's list is read from its source
 * file, so a new code there fails this test until it has words here. Unknown codes get the generic words.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { en, i18n, si } from '../src/i18n/index.js';
import {
  CHECK_IDS,
  REASON_CODES,
  REASON_GROUPS,
  reasonText,
  reasonTextKey,
  SUB_CHECKS,
} from '../src/verify/reason-texts.js';

// the tests run in verifier-portal/ (jsdom: import.meta.url is no file URL)
const BACKEND = readFileSync(
  resolve(process.cwd(), '../backend/src/services/presentation-verification.ts'),
  'utf8',
);
const listOf = (name: string) => {
  const match = new RegExp(`export const ${name} = \\[([^\\]]*)\\]`).exec(BACKEND);
  if (!match) throw new Error(`${name} not found in the backend`);
  return [...match[1]!.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
};
const SINHALA = /[඀-෿]/;

describe('the reason codes', () => {
  it('are exactly the backend’s REASON_CODES (38), each once', () => {
    const backend = listOf('REASON_CODES');
    expect(backend).toHaveLength(38);
    expect([...REASON_CODES].sort()).toEqual([...backend].sort());
    expect(new Set(REASON_CODES).size).toBe(REASON_CODES.length);
  });

  it('the checks and sub-checks are the backend’s', () => {
    expect([...CHECK_IDS]).toEqual(listOf('CHECK_IDS'));
    for (const id of CHECK_IDS) {
      const match = new RegExp(`${id}: \\[([^\\]]*)\\]`).exec(BACKEND)!;
      expect([...SUB_CHECKS[id]]).toEqual([...match[1]!.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]));
    }
  });

  it.each([...REASON_CODES])('%s has words in English and Sinhala', (code) => {
    const key = reasonTextKey(code);
    expect(key).not.toBe('reasons.generic');
    const [, group, name] = key.split('.') as [string, keyof typeof REASON_GROUPS, string];
    const english = (en.reasons[group] as Record<string, string>)[name];
    const sinhala = (si.reasons[group] as Record<string, string>)[name];
    expect(english).toMatch(/\w/);
    expect(sinhala).toMatch(SINHALA);
    expect(reasonText(i18n.t, code)).toBe(english);
  });

  it('the locales have nothing beyond the codes (no old or development-only text)', () => {
    for (const locale of [en, si]) {
      const { generic, ...groups } = locale.reasons;
      expect(generic).toBeTruthy();
      expect(Object.keys(groups).sort()).toEqual(Object.keys(REASON_GROUPS).sort());
      for (const [group, codes] of Object.entries(groups))
        expect(Object.keys(codes).sort()).toEqual(
          [...REASON_GROUPS[group as keyof typeof REASON_GROUPS]].sort(),
        );
    }
    expect(JSON.stringify(en)).not.toContain('dev_simulated');
    expect(JSON.stringify(en)).not.toContain('next release');
  });

  it('an unknown, empty or missing code: the generic words', () => {
    for (const code of ['something_new', '', null, undefined, 'generic', 'reasons'])
      expect(reasonText(i18n.t, code)).toBe(en.reasons.generic);
  });

  it('every check and sub-check has a name in both languages, every check its "passed" words', () => {
    for (const id of CHECK_IDS) {
      expect(en.result.checks.names[id]).toBeTruthy();
      expect(si.result.checks.names[id]).toMatch(SINHALA);
      expect(si.result.checks.passed[id]).toMatch(SINHALA);
      for (const sub of SUB_CHECKS[id]) {
        expect((en.result.checks.sub as Record<string, string>)[sub]).toBeTruthy();
        expect((si.result.checks.sub as Record<string, string>)[sub]).toMatch(SINHALA);
      }
    }
  });
});
