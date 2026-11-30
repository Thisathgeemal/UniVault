/**
 * Invisible characters: controls, soft hyphen, zero-width space, direction marks, separators, BOM. Not the
 * joiners U+200C / U+200D: Sinhala needs them.
 */
const isInvisible = (code: number): boolean =>
  code < 0x20 ||
  (code >= 0x7f && code <= 0x9f) ||
  code === 0xad ||
  code === 0x61c ||
  code === 0x200b ||
  code === 0x200e ||
  code === 0x200f ||
  (code >= 0x2028 && code <= 0x202e) ||
  (code >= 0x2060 && code <= 0x206f) ||
  code === 0xfeff;

/** Text from an offer for display: without characters that could hide or reorder it. */
export const displayText = (value: string): string =>
  [...value].filter((char) => !isInvisible(char.codePointAt(0)!)).join('');
