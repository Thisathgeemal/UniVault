/**
 * Conformance of the presentation the wallet builds (RFC 9901 §4–§4.3, OpenID4VP 1.0 §8.1–§8.2), checked with
 * node:crypto only (not with crypto-core, which built it): the wallet's real code (keys.ts with a test key, share.ts
 * buildPresentation(), vpTokenOf(), sendPresentation()) on a synthetic credential.
 */
import { createHash, createPublicKey, verify, type JsonWebKey } from 'node:crypto';
import { mintAuthProof } from '../src/security/auth-proof';
import { createKey, getPublicJwk } from '../src/security/keys';
import { buildPresentation, sendPresentation, vpTokenOf } from '../src/verifier/share';
import { issueSdJwt } from './receive-helpers';
import { CLIENT_ID, NONCE, RESPONSE_URI, STATE } from './request-helpers';

const CLAIMS = {
  full_name: 'Zyx Conformance Person',
  employee_id: 'ZX-31415',
  designation: 'Clerk',
  department: 'Zyx Hidden Department',
};
const SELECTED = ['full_name', 'designation'];
const QUERY_ID = 'employment-verification';

const decode = (part: string) =>
  JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as Record<string, unknown>;

async function build() {
  const { kid } = await createKey('credential');
  const holderJwk = await getPublicJwk(kid);
  const sdJwt = issueSdJwt(holderJwk, { claims: CLAIMS });
  const before = Date.now();
  const presentation = await buildPresentation({
    sdJwt,
    holderKid: kid,
    claimNames: SELECTED,
    clientId: CLIENT_ID,
    nonce: NONCE,
    proof: mintAuthProof({ nonce: NONCE, signatures: 1, now: Date.now() }),
  });
  return { sdJwt, presentation, holderJwk, before, after: Date.now() };
}

describe('the presentation (SD-JWT+KB)', () => {
  it('only the selected disclosures, each in its ORIGINAL encoding (byte for byte as issued)', async () => {
    const { sdJwt, presentation } = await build();
    const issued = sdJwt.split('~').slice(1, -1);
    const parts = presentation.split('~');
    expect(parts[0]).toBe(sdJwt.split('~')[0]); // the issuer-signed JWT unchanged
    const presented = parts.slice(1, -1);
    expect(presented).toHaveLength(SELECTED.length);
    for (const disclosure of presented) expect(issued).toContain(disclosure);
    const names = presented.map(
      (d) => (JSON.parse(Buffer.from(d, 'base64url').toString()) as unknown[])[1],
    );
    expect(names.sort()).toEqual([...SELECTED].sort());
    expect(presentation).not.toContain(Buffer.from(CLAIMS.department).toString('base64url'));
    for (const omitted of issued.filter((d) => !presented.includes(d)))
      expect(presentation).not.toContain(omitted);
  });

  it('compact form: <issuer JWT>~<disclosure>~…~<KB-JWT>: a "~" right before the KB-JWT, none in it', async () => {
    const { presentation } = await build();
    const last = presentation.lastIndexOf('~');
    expect(last).toBeGreaterThan(0);
    const kbJwt = presentation.slice(last + 1);
    expect(kbJwt.split('.')).toHaveLength(3);
    expect(kbJwt).not.toContain('~');
    expect(presentation.slice(0, last + 1).endsWith('~')).toBe(true);
  });

  it('KB-JWT: header exactly { typ: "kb+jwt", alg: "ES256" }; iat now, aud = the whole client_id, nonce = the request’s, sd_hash over everything up to the last "~"', async () => {
    const { presentation, before, after } = await build();
    const last = presentation.lastIndexOf('~');
    const [header, payload] = presentation.slice(last + 1).split('.');
    expect(decode(header!)).toEqual({ typ: 'kb+jwt', alg: 'ES256' });
    const claims = decode(payload!);
    expect(Object.keys(claims).sort()).toEqual(['aud', 'iat', 'nonce', 'sd_hash']);
    expect(claims.iat).toBeGreaterThanOrEqual(Math.floor(before / 1000) - 2);
    expect(claims.iat).toBeLessThanOrEqual(Math.ceil(after / 1000) + 2);
    expect(claims.aud).toBe(CLIENT_ID);
    expect(String(claims.aud).startsWith('verifier_attestation:')).toBe(true);
    expect(claims.nonce).toBe(NONCE);
    const expected = createHash('sha256')
      .update(Buffer.from(presentation.slice(0, last + 1), 'ascii'))
      .digest('base64url');
    expect(claims.sd_hash).toBe(expected);
  });

  it('the KB-JWT signature verifies with the credential’s cnf.jwk (and not with another key)', async () => {
    const { presentation, holderJwk } = await build();
    const issuerPayload = decode(presentation.split('~')[0]!.split('.')[1]!);
    const cnf = (issuerPayload.cnf as { jwk: JsonWebKey }).jwk;
    expect(cnf).toMatchObject({ kty: 'EC', crv: 'P-256', x: holderJwk.x, y: holderJwk.y });
    const kbJwt = presentation.slice(presentation.lastIndexOf('~') + 1);
    const [h, p, s] = kbJwt.split('.');
    const check = (jwk: JsonWebKey) =>
      verify(
        'sha256',
        Buffer.from(`${h}.${p}`),
        { key: createPublicKey({ key: jwk, format: 'jwk' }), dsaEncoding: 'ieee-p1363' },
        Buffer.from(s!, 'base64url'),
      );
    expect(Buffer.from(s!, 'base64url')).toHaveLength(64); // JOSE r || s
    expect(check(cnf)).toBe(true);
    const other = await getPublicJwk((await createKey('credential')).kid);
    expect(check({ kty: 'EC', crv: 'P-256', x: other.x, y: other.y })).toBe(false);
  });
});

describe('the answer (OpenID4VP 1.0 §8.1–§8.2)', () => {
  it('vp_token = { <query id>: [presentation] }; the form body has exactly vp_token and state', async () => {
    const { presentation } = await build();
    const vpToken = vpTokenOf(new Map([[QUERY_ID, presentation]]));
    expect(JSON.parse(vpToken)).toEqual({ [QUERY_ID]: [presentation] });
    const bodies: { body: string; type: string | null; method: string | undefined }[] = [];
    const fetchImpl = jest.fn(async (_url: string, init: RequestInit = {}) => {
      bodies.push({
        body: String(init.body),
        type: new Headers(init.headers).get('content-type'),
        method: init.method,
      });
      return new Response('{"univault_outcome":"accepted"}', {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as unknown as typeof fetch;
    expect(
      await sendPresentation({ responseUri: RESPONSE_URI, state: STATE }, vpToken, { fetchImpl }),
    ).toBe('accepted');
    expect(bodies).toHaveLength(1);
    expect(bodies[0]!.method).toBe('POST');
    expect(bodies[0]!.type).toBe('application/x-www-form-urlencoded');
    const form = new URLSearchParams(bodies[0]!.body);
    expect([...form.keys()].sort()).toEqual(['state', 'vp_token']);
    expect(form.get('vp_token')).toBe(vpToken);
    expect(form.get('state')).toBe(STATE);
  });
});
