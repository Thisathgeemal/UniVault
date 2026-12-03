/**
 * The organisation name rule (claims-validation/src/names.ts, docs/security/verifier-identity.md §1.1): no mixed
 * alphabets, except Latin, Sinhala and Tamil with each other.
 */
import { describe, expect, it } from 'vitest';
import {
  MIXED_SCRIPTS_MESSAGE,
  mixesScripts,
  NAME_SCRIPTS_ALLOWED_TOGETHER,
  nameScripts,
} from '../src/index.js';

describe('nameScripts', () => {
  it('lists the scripts of the letters in order, without digits, spaces, punctuation or joiners', () => {
    expect(nameScripts('Lanka Talent Bridge (Demo) 2026 – Ltd.')).toEqual(['Latin']);
    expect(nameScripts('ලංකා ටැලන්ට් බ්‍රිජ්')).toEqual(['Sinhala']); // ZWJ is Inherited
    expect(nameScripts('ලංකා Bank இலங்கை')).toEqual(['Sinhala', 'Latin', 'Tamil']);
    expect(nameScripts('Сeylon')).toEqual(['Cyrillic', 'Latin']);
    expect(nameScripts('ኢትዮጵያ')).toEqual(['Other']); // Ethiopic: not listed
    expect(nameScripts('123 - &')).toEqual([]);
  });
});

describe('mixesScripts', () => {
  it.each([
    'Lanka Talent Bridge (Demo)',
    'Serendib Trading (Pvt) Ltd',
    'ලංකා ටැලන්ට් බ්‍රිජ් (ආදර්ශන)',
    'ලංකා Bank',
    'இலங்கை வங்கி',
    'இலங்கை Bank',
    'ලංකා இலங்கை Bank',
    'Café Société', // Latin with accents (combining or not)
    'Café',
    'Банк', // one script alone
    'Τράπεζα',
    'ኢትዮጵያ',
    '',
  ])('accepts %j', (name) => {
    expect(mixesScripts(name)).toBe(false);
  });

  it.each([
    ['Latin + Cyrillic (С is Cyrillic)', 'Сeylon Bank'],
    ['Latin + Cyrillic (о in Bоok)', 'Lanka Bоok Shop'],
    ['Latin + Greek (ο is Greek)', 'Bank οf Ceylon'],
    ['Cyrillic + Greek', 'Банк Τράπεζα'],
    ['Sinhala + Cyrillic', 'ලංකා Банк'],
    ['Latin + Armenian', 'Bank Օf Ceylon'],
    ['Latin + an unlisted script', 'Bank ኢ'],
  ])('refuses %s', (_label, name) => {
    expect(mixesScripts(name)).toBe(true);
  });

  it('allows exactly Latin, Sinhala and Tamil together; the message says so', () => {
    expect(NAME_SCRIPTS_ALLOWED_TOGETHER).toEqual(['Latin', 'Sinhala', 'Tamil']);
    expect(MIXED_SCRIPTS_MESSAGE).toMatch(/Cyrillic or Greek.*Sinhala and Tamil/);
    // the verifier portal recognises the refusal by these first words (verifier-portal/src/profile/form-model.ts)
    expect(MIXED_SCRIPTS_MESSAGE.startsWith('must not mix alphabets')).toBe(true);
  });
});
