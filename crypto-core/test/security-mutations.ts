/**
 * The attacker's tools of the presentation security suite (docs/testing/security-test-plan.md): changes to ONE part of a
 * valid SD-JWT+KB presentation (`<issuer JWT>~<disclosure>~…~<KB-JWT>`), done the way a man in the middle or a thief
 * would do them. Plain text work with node:crypto only (no crypto-core import), so the backend's security suites use
 * the same functions (backend/test/security-scenarios.ts): one definition of each attack for all three layers.
 * Never used to make a presentation a test expects to be accepted.
 */
import { createHash, createHmac } from 'node:crypto';

export interface PresentationParts {
  jwt: string;
  disclosures: string[];
  /** The KB-JWT ('' when there is none). */
  kb: string;
}

type Json = Record<string, unknown>;

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
const unb64 = <T = Json>(part: string) =>
  JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as T;

export const partsOf = (presentation: string): PresentationParts => {
  const parts = presentation.split('~');
  return { jwt: parts[0]!, disclosures: parts.slice(1, -1), kb: parts.at(-1)! };
};
/** `<issuer JWT>~<disclosures>~`: what sd_hash covers. */
export const shownOf = ({ jwt, disclosures }: Pick<PresentationParts, 'jwt' | 'disclosures'>) =>
  [jwt, ...disclosures, ''].join('~');
export const joinParts = (parts: PresentationParts) => shownOf(parts) + parts.kb;
export const sdHashOf = (shown: string) =>
  createHash('sha256').update(shown, 'ascii').digest('base64url');

/** A disclosure decoded: [salt, name, value]. */
export const decodeDisclosure = (disclosure: string) =>
  unb64<[string, string, unknown]>(disclosure);
export const encodeDisclosure = (parts: [string, string, unknown]) => b64(parts);
const indexOfClaim = (disclosures: string[], name: string) => {
  const i = disclosures.findIndex((d) => decodeDisclosure(d)[1] === name);
  if (i < 0) throw new Error(`no disclosure of ${name}`);
  return i;
};

/** The KB-JWT's payload, as sent. */
export const kbPayloadOf = (presentation: string): Json =>
  unb64(partsOf(presentation).kb.split('.')[1]!);

/** SEC-TAMPER-01: a disclosure's value replaced, its salt and name kept; the KB-JWT left as it was. */
export function withDisclosureValue(presentation: string, name: string, value: unknown): string {
  const parts = partsOf(presentation);
  const i = indexOfClaim(parts.disclosures, name);
  const [salt] = decodeDisclosure(parts.disclosures[i]!);
  parts.disclosures[i] = encodeDisclosure([salt, name, value]);
  return joinParts(parts);
}

/** SEC-TAMPER-03: one disclosure taken out after the KB-JWT was signed. */
export function withoutDisclosure(presentation: string, name: string): string {
  const parts = partsOf(presentation);
  parts.disclosures.splice(indexOfClaim(parts.disclosures, name), 1);
  return joinParts(parts);
}

/** SEC-TAMPER-02: a disclosure added (e.g. one of another credential); the KB-JWT left as it was. */
export function withExtraDisclosure(presentation: string, disclosure: string): string {
  const parts = partsOf(presentation);
  parts.disclosures.push(disclosure);
  return joinParts(parts);
}

/** SEC-TAMPER-04: members of the issuer JWT's payload changed; its signature and the KB-JWT kept. */
export function withIssuerPayload(presentation: string, patch: Json): string {
  const parts = partsOf(presentation);
  const [header, payload, signature] = parts.jwt.split('.') as [string, string, string];
  parts.jwt = `${header}.${b64({ ...unb64<Json>(payload), ...patch })}.${signature}`;
  return joinParts(parts);
}

/** SEC-SIG-02: one byte of the KB-JWT's signature changed (a whole byte: never only base64url padding bits). */
export function withKbSignatureFlipped(presentation: string, byte = 7): string {
  const parts = partsOf(presentation);
  const [header, payload, signature] = parts.kb.split('.') as [string, string, string];
  const bytes = Buffer.from(signature, 'base64url');
  bytes[byte] = bytes[byte]! ^ 0x01;
  parts.kb = `${header}.${payload}.${bytes.toString('base64url')}`;
  return joinParts(parts);
}

/** SEC-SIG-03: members of the KB-JWT's payload changed after it was signed (header and signature kept). */
export function withKbPayload(presentation: string, patch: Json): string {
  const parts = partsOf(presentation);
  const [header, payload, signature] = parts.kb.split('.') as [string, string, string];
  parts.kb = `${header}.${b64({ ...unb64<Json>(payload), ...patch })}.${signature}`;
  return joinParts(parts);
}

/** SEC-SIG-05: the KB-JWT left out (`<issuer JWT>~<disclosures>~`). */
export const withoutKbJwt = (presentation: string): string => shownOf(partsOf(presentation));

/**
 * ATTACKS ONLY: a KB-JWT over the presentation's issuer JWT and disclosures AS THEY ARE NOW, with the claims of the
 * presentation's own KB-JWT changed by `patch` (an `undefined` member is left out) and any header, signed by `sign`
 * (raw r || s for ES256; for alg none / HS256 the signature is whatever `sign` returns). Used to isolate one failure
 * (a holder who re-signs) or to sign with another key.
 */
export function resignedKb(
  presentation: string,
  sign: (data: Uint8Array) => Uint8Array,
  patch: Json = {},
  header: Json = { typ: 'kb+jwt', alg: 'ES256' },
): string {
  const parts = partsOf(presentation);
  const claims: Json = {
    ...kbPayloadOf(presentation),
    sd_hash: sdHashOf(shownOf(parts)),
    ...patch,
  };
  for (const [name, value] of Object.entries(claims)) if (value === undefined) delete claims[name];
  const input = `${b64(header)}.${b64(claims)}`;
  parts.kb = `${input}.${Buffer.from(sign(new TextEncoder().encode(input))).toString('base64url')}`;
  return joinParts(parts);
}

/** SEC-SIG-04: "signatures" of the algorithms a KB-JWT must never be accepted with. */
export const NONE_SIGNATURE = (): Uint8Array => new Uint8Array([0]);
export const hs256With =
  (secret: string) =>
  (data: Uint8Array): Uint8Array =>
    new Uint8Array(createHmac('sha256', secret).update(data).digest());
