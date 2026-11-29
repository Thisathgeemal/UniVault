import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { base64UrlToBytes, bytesToBase64Url } from '../src/index.js';

describe('base64url of bytes', () => {
  it('agrees with Node.js for every length from 0 to 66, both ways', () => {
    for (let n = 0; n <= 66; n++) {
      const bytes = new Uint8Array(randomBytes(n));
      const encoded = Buffer.from(bytes).toString('base64url');
      expect(bytesToBase64Url(bytes)).toBe(encoded);
      expect([...base64UrlToBytes(encoded)]).toEqual([...bytes]);
    }
  });

  it.each(['a+b/', 'YWI=', 'a b', 'abcde', 'ä'])(
    'refuses %j without repeating it in the error',
    (value) => {
      expect(() => base64UrlToBytes(value)).toThrow(/^Not a Base64URL value$/);
    },
  );

  it('refuses a value that is not a string', () => {
    expect(() => base64UrlToBytes(null as unknown as string)).toThrow('Not a Base64URL value');
  });
});
