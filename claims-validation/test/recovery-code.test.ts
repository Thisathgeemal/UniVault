/** The recovery request code (claims-validation/src/recovery-code.ts, Decision 091): format, check character, reading. */
import { describe, expect, it } from 'vitest';
import {
  formatRecoveryCode,
  readRecoveryCode,
  RECOVERY_CODE_ALPHABET,
  RECOVERY_CODE_PATTERN,
  recoveryCheckCharacter,
  recoveryCodeFrom,
  recoveryCodeHint,
  recoveryReferenceProblem,
} from '../src/index.js';

const random = (seed: number) => Array.from({ length: 7 }, (_, i) => (seed * 7 + i * 13) % 32);

describe('recoveryCodeFrom', () => {
  it('makes RQ-XXXX-XXXX codes that read back unchanged', () => {
    for (let seed = 0; seed < 200; seed += 1) {
      const code = recoveryCodeFrom(random(seed));
      expect(code).toMatch(RECOVERY_CODE_PATTERN);
      expect(readRecoveryCode(code)).toEqual({ ok: true, code });
    }
  });

  it('refuses anything but seven values from 0 to 31', () => {
    expect(() => recoveryCodeFrom([1, 2, 3])).toThrow(RangeError);
    expect(() => recoveryCodeFrom([0, 0, 0, 0, 0, 0, 32])).toThrow(RangeError);
    expect(() => recoveryCodeFrom([0, 0, 0, 0, 0, 0, -1])).toThrow(RangeError);
    expect(() => recoveryCodeFrom([0, 0, 0, 0, 0, 0, 1.5])).toThrow(RangeError);
  });
});

describe('the check character', () => {
  const code = recoveryCodeFrom([3, 14, 15, 9, 26, 5, 31]);
  const characters = code.replace(/^RQ-|-/g, '');

  it('catches every single wrong character', () => {
    for (let position = 0; position < 8; position += 1)
      for (const replacement of RECOVERY_CODE_ALPHABET) {
        if (replacement === characters[position]) continue;
        const typo = characters.slice(0, position) + replacement + characters.slice(position + 1);
        expect(readRecoveryCode(formatRecoveryCode(typo))).toEqual({ ok: false, problem: 'check' });
      }
  });

  it('catches swapped neighbours of different characters (almost always)', () => {
    let missed = 0;
    let swaps = 0;
    for (let seed = 0; seed < 300; seed += 1) {
      const chars = recoveryCodeFrom(random(seed)).replace(/^RQ-|-/g, '');
      for (let i = 0; i < 7; i += 1) {
        if (chars[i] === chars[i + 1]) continue;
        swaps += 1;
        const swapped = chars.slice(0, i) + chars[i + 1] + chars[i] + chars.slice(i + 2);
        if (readRecoveryCode(swapped).ok) missed += 1;
      }
    }
    expect(missed / swaps).toBeLessThan(0.05);
  });

  it('refuses a character outside the alphabet', () => {
    expect(() => recoveryCheckCharacter('ABCDEFU')).toThrow(RangeError);
  });
});

describe('readRecoveryCode', () => {
  const code = recoveryCodeFrom([1, 0, 18, 21, 0, 2, 3]); // contains 1, 0 and the letter after L
  it('reads lower case, spaces, missing dashes or prefix and look-alike letters', () => {
    const plain = code.slice(3).replace('-', '');
    expect(readRecoveryCode(code.toLowerCase())).toEqual({ ok: true, code });
    expect(readRecoveryCode(` ${plain.slice(0, 4)} ${plain.slice(4)} `)).toEqual({
      ok: true,
      code,
    });
    expect(readRecoveryCode(`rq${plain}`)).toEqual({ ok: true, code });
    expect(readRecoveryCode(plain.replace(/1/g, 'l').replace(/0/g, 'O'))).toEqual({
      ok: true,
      code,
    });
  });

  it.each(['', 'RQ-1234', 'RQ-1234-56789', 'RQ-UUUU-UUUU', 'hello world', 'x'.repeat(41)])(
    'refuses %j as format',
    (input) => {
      expect(readRecoveryCode(input)).toEqual({ ok: false, problem: 'format' });
    },
  );
});

it('recoveryCodeHint shows only the last group', () => {
  expect(recoveryCodeHint('RQ-ABCD-EFGH')).toBe('RQ-····-EFGH');
});

describe('recoveryReferenceProblem (the identity check reference: never personal data)', () => {
  it.each([
    ['DESK-2026-0042', null],
    ['HR file 17/B', null],
    ['ab', 'length'],
    ['x'.repeat(49), 'length'],
    ['someone@example.lk', 'email'],
    ['199912345678', 'number'],
    ['NIC 912345678V', 'number'],
    ['077 123 4567', 'number'],
    ['-ticket', 'characters'],
    ['ticket (urgent)', 'characters'],
  ] as const)('%s → %s', (reference, problem) => {
    expect(recoveryReferenceProblem(reference)).toBe(problem);
  });
});
