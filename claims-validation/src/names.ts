/**
 * The organisation name rule (docs/security/verifier-identity.md §1.1): a display or legal name must not mix
 * alphabets (Unicode scripts) that can stand in for each other, such as Latin with Cyrillic or Greek
 * ("Сeylon Bank" with a Cyrillic "С"). Holders read these names when they decide whether to share data.
 *
 * THE RULE: take the script of every character, ignoring Common (digits, spaces, punctuation, symbols) and
 * Inherited (combining marks, ZWJ, ZWNJ). A name passes when
 *   - at most one script is left, or
 *   - every script left is Latin, Sinhala or Tamil (Sri Lankan names: "ලංකා Bank", "இலங்கை Bank", all three).
 * Anything else (two or more scripts, one of them outside those three) is a mixed name.
 *
 * Browser-safe (no imports). The wallet has a copy (wallet/src/lib/scripts.ts; a wallet test compares the two).
 */

/** Scripts that may be combined with each other in one name. */
export const NAME_SCRIPTS_ALLOWED_TOGETHER = ['Latin', 'Sinhala', 'Tamil'] as const;

/**
 * Scripts told apart by name. A letter of a script not listed is 'Other': on its own it passes, together with any
 * other script it fails (so the rule never lets an unknown script through as part of a mix).
 */
const KNOWN_SCRIPTS = [
  'Latin',
  'Sinhala',
  'Tamil',
  'Cyrillic',
  'Greek',
  'Armenian',
  'Georgian',
  'Cherokee',
  'Coptic',
  'Arabic',
  'Hebrew',
  'Devanagari',
  'Han',
  'Hiragana',
  'Katakana',
  'Hangul',
  'Thai',
] as const;
export type NameScript = (typeof KNOWN_SCRIPTS)[number] | 'Other';

const SCRIPT_PATTERNS = KNOWN_SCRIPTS.map(
  (script) => [script, new RegExp(`^\\p{Script=${script}}$`, 'u')] as const,
);
const NEUTRAL = /^[\p{Script=Common}\p{Script=Inherited}]$/u;

/** The scripts of a name's letters, in the order they first appear (Common and Inherited left out). */
export function nameScripts(name: string): NameScript[] {
  const scripts: NameScript[] = [];
  for (const char of name) {
    if (NEUTRAL.test(char)) continue;
    const script = SCRIPT_PATTERNS.find(([, pattern]) => pattern.test(char))?.[0] ?? 'Other';
    if (!scripts.includes(script)) scripts.push(script);
  }
  return scripts;
}

/** True when a name breaks the rule above. */
export function mixesScripts(name: string): boolean {
  const scripts = nameScripts(name);
  return (
    scripts.length > 1 &&
    !scripts.every((script) =>
      (NAME_SCRIPTS_ALLOWED_TOGETHER as readonly string[]).includes(script),
    )
  );
}

/** The validation message of the API (English, like the others of the profile). */
export const MIXED_SCRIPTS_MESSAGE =
  'must not mix alphabets (for example Latin with Cyrillic or Greek); Sinhala and Tamil may be used with Latin';
