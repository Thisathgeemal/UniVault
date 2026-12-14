/**
 * The public code of a recovery request (Decision 091, docs/security/device-recovery.md §10): `RQ-XXXX-XXXX`, eight
 * Crockford base32 characters (digits and capitals without I, L, O, U), the last one a Luhn mod 32 check character
 * over the first seven. The check catches every single mistyped character and almost every swap of two neighbours, so
 * a typo by staff is refused before anything is looked up. Browser-safe: the backend and the issuer portal use it.
 *
 * The code identifies a request, it is not a secret: offers are only released to the wallet holding the request's
 * key. 35 random bits make a typo that hits another open request negligible.
 */

export const RECOVERY_CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const N = RECOVERY_CODE_ALPHABET.length; // 32
/** Random characters before the check character. */
export const RECOVERY_CODE_DATA_LENGTH = 7;
export const RECOVERY_CODE_PATTERN = /^RQ-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/;

/** Luhn mod N (N = 32) over `data`: the character that makes the whole string valid. */
export function recoveryCheckCharacter(data: string): string {
  let factor = 2;
  let sum = 0;
  for (let i = data.length - 1; i >= 0; i -= 1) {
    const value = RECOVERY_CODE_ALPHABET.indexOf(data[i]!);
    if (value < 0) throw new RangeError('not a recovery code character');
    let addend = factor * value;
    factor = factor === 2 ? 1 : 2;
    addend = Math.floor(addend / N) + (addend % N);
    sum += addend;
  }
  return RECOVERY_CODE_ALPHABET[(N - (sum % N)) % N]!;
}

/** `RQ-` + the eight characters in two groups of four. */
export function formatRecoveryCode(characters: string): string {
  return `RQ-${characters.slice(0, 4)}-${characters.slice(4, 8)}`;
}

/** A new code from 7 random values (0–31 each; the caller's secure random source). */
export function recoveryCodeFrom(values: readonly number[]): string {
  if (
    values.length !== RECOVERY_CODE_DATA_LENGTH ||
    values.some((v) => !Number.isInteger(v) || v < 0 || v >= N)
  )
    throw new RangeError('seven values from 0 to 31 are needed');
  const data = values.map((v) => RECOVERY_CODE_ALPHABET[v]).join('');
  return formatRecoveryCode(data + recoveryCheckCharacter(data));
}

export type RecoveryCodeProblem = 'format' | 'check';

/**
 * Reads a code as staff may type it: any case, with or without `RQ`, spaces or dashes; Crockford's look-alikes
 * (I and L → 1, O → 0). Returns the canonical code, or why it was refused.
 */
export function readRecoveryCode(
  input: string,
): { ok: true; code: string } | { ok: false; problem: RecoveryCodeProblem } {
  if (input.length > 40) return { ok: false, problem: 'format' };
  let text = input.toUpperCase().replace(/[\s-]/g, '');
  if (text.startsWith('RQ')) text = text.slice(2);
  text = text.replace(/[IL]/g, '1').replace(/O/g, '0');
  if (!/^[0-9A-HJKMNP-TV-Z]{8}$/.test(text)) return { ok: false, problem: 'format' };
  const data = text.slice(0, RECOVERY_CODE_DATA_LENGTH);
  if (recoveryCheckCharacter(data) !== text[RECOVERY_CODE_DATA_LENGTH])
    return { ok: false, problem: 'check' };
  return { ok: true, code: formatRecoveryCode(text) };
}

/** The last group only, for a log line or a list (never the whole code in a log). */
export const recoveryCodeHint = (code: string): string => `RQ-····-${code.slice(-4)}`;

// ---------------------------------------------------------------------------------------------------------------------
// The identity check reference of a recovery case (Decisions 085, 091; device-recovery.md §4): the issuer's OWN short
// reference (a desk ticket, a file number), never personal data. ONE rule for the backend (400, migration 0029 repeats
// the last three in CHECKs) and the issuer portal's form.

export const RECOVERY_REFERENCE_MIN_LENGTH = 3;
export const RECOVERY_REFERENCE_MAX_LENGTH = 48;
/** Letters, digits, space and . _ / # - only; it must start with a letter or a digit. */
const REFERENCE_CHARACTERS = /^[A-Za-z0-9][A-Za-z0-9 ._/#-]*$/;
/** 9 or more digits, separators between them ignored: an NIC (9 or 12 digits) or a phone number. */
const LONG_NUMBER = /([0-9][ ./-]?){9,}/;
/** The old NIC format: 9 digits and V or X. */
const OLD_NIC = /[0-9]{9}[vx]/i;

export type RecoveryReferenceProblem = 'length' | 'email' | 'number' | 'characters';

/** Why a (trimmed) reference is refused; null = acceptable. */
export function recoveryReferenceProblem(reference: string): RecoveryReferenceProblem | null {
  if (
    reference.length < RECOVERY_REFERENCE_MIN_LENGTH ||
    reference.length > RECOVERY_REFERENCE_MAX_LENGTH
  )
    return 'length';
  if (reference.includes('@')) return 'email';
  if (OLD_NIC.test(reference) || LONG_NUMBER.test(reference)) return 'number';
  if (!REFERENCE_CHARACTERS.test(reference)) return 'characters';
  return null;
}
