/**
 * Property test (Decision 065): crypto-core's createPresentation() against the backend's verifyPresentationForSession().
 *
 * For random credentials (the template's claims plus random extra claims, all selectively disclosable) and random
 * subsets of their claims, the presentation createPresentation() makes:
 *   (a) contains exactly the chosen disclosures (in the credential's order, encoding kept), and
 *   (b) is ACCEPTED by verifyPresentationForSession() when the subset satisfies the template (every required claim, nothing
 *       beyond the template; any combination of optional claims), and otherwise REJECTED by the policy alone, with
 *       missing_claim (a required claim not chosen) or extra_claim (a claim the template does not ask for).
 *
 * Templates: employment-verification (3 required) and kyc-verification v2 (5 required + nationality optional).
 * Bounded: RUNS cases per template with a fixed seed; fast-check prints the seed and the counterexample path when a
 * case fails (re-run with FC_SEED=<seed>). Throwaway keys, synthetic values, injected lookups: no database.
 */
import { generateKeyPairSync, sign } from 'node:crypto';
import { findTemplate, type VerificationTemplate } from '@univault/claims-validation/templates';
import { createSdJwt, generateIssuerKeys, type IssuerKeyPair } from '@univault/crypto-core/node';
import fc from 'fast-check';
import { beforeAll, describe, expect, it } from 'vitest';
import { hashBase64Url } from '../src/services/dpop-proof.js';
import {
  verifyPresentationForSession,
  type PresentationDeps,
} from '../src/services/presentation-verification.js';
import { presentClaims, type TestHolderKey } from './presentations.js';

const BASE = 'https://univault.example';
const ISSUER_ID = 'employer-a';
const ISS = `${BASE}/api/v1/issuers/${ISSUER_ID}`;
const CLIENT_ID = `verifier_attestation:${BASE}/api/v1/verifiers/agency-a`;
const NONCE = 'property-nonce-0123456789abcdefghijklmnop';
const NOW = new Date('2026-12-06T08:00:00.000Z');
const NOW_S = NOW.getTime() / 1000;

const PROPERTY_SEED = Number(process.env.FC_SEED ?? 20261206);
const PROPERTY_RUNS = 200;

const holder: TestHolderKey = (() => {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const { x, y } = publicKey.export({ format: 'jwk' }) as { x: string; y: string };
  return {
    jwk: { kty: 'EC', crv: 'P-256', x, y },
    sign: (data) =>
      new Uint8Array(sign('sha256', data, { key: privateKey, dsaEncoding: 'ieee-p1363' })),
  };
})();

let issuer: IssuerKeyPair;
beforeAll(async () => {
  issuer = await generateIssuerKeys();
});

const deps = (): PresentationDeps => ({
  publicBaseUrl: BASE,
  findIssuer: async (id) => (id === ISSUER_ID ? { id } : null),
  findIssuerKey: async (_i, kid) =>
    kid === issuer.kid ? { jwk: issuer.publicJwk, activeUntil: null, compromised: false } : null,
  lookupStatus: async (_i, _c, at) => ({ status: 'valid', source: 'live', checkedAt: at }),
});

/** Extra claim names: never a template claim, an envelope claim or a reserved name. */
const extraName = fc.stringMatching(/^x_[a-z0-9_]{1,12}$/);
const value = fc.oneof(
  fc.string({ minLength: 1, maxLength: 24 }),
  fc.integer(),
  fc.boolean(),
  fc.array(fc.string({ maxLength: 6 }), { maxLength: 3 }),
);

describe.each(['employment-verification', 'kyc-verification'])('property: %s', (templateId) => {
  const template = findTemplate(templateId) as VerificationTemplate;
  const asked = template.attributes.map(({ path }) => path[0]!);
  const required = template.attributes.filter((a) => a.required).map(({ path }) => path[0]!);

  /** A credential: every template claim (random values) + 0–5 random extra claims; and a random subset of them. */
  const world = fc
    .record({
      values: fc.tuple(...asked.map(() => fc.string({ minLength: 1, maxLength: 24 }))),
      extras: fc.uniqueArray(fc.tuple(extraName, value), { maxLength: 5, selector: ([n]) => n }),
    })
    .chain(({ values, extras }) => {
      const claims: [string, unknown][] = [
        ...asked.map((n, i) => [n, values[i]] as [string, unknown]),
        ...extras,
      ];
      return fc.record({
        claims: fc.constant(claims),
        // biased towards the interesting cases: exactly the template (± optional) half of the time
        chosen: fc.oneof(
          fc.subarray(claims.map(([n]) => n)),
          fc
            .subarray(asked.filter((n) => !required.includes(n)))
            .map((optional) => [...required, ...optional]),
        ),
      });
    });

  it(`${PROPERTY_RUNS} random credentials and subsets (seed ${PROPERTY_SEED}): accepted exactly when the template is satisfied`, async () => {
    const tally = { accepted: 0, missing_claim: 0, extra_claim: 0 };
    await fc.assert(
      fc.asyncProperty(world, async ({ claims, chosen }) => {
        const sdJwt = await createSdJwt(
          {
            iss: ISS,
            vct: template.credentialTypes[0]!,
            iat: NOW_S - 86_400,
            exp: NOW_S + 86_400,
            jti: '6f1c1c55-2c4a-4f57-9a43-0f0d9a4f0099',
            ...Object.fromEntries(claims),
          },
          claims.map(([name]) => name),
          { kid: issuer.kid, privateKey: issuer.privateKeyPem },
          { holderJwk: holder.jwk },
        );
        const presentation = await presentClaims(sdJwt, chosen, holder, {
          audience: CLIENT_ID,
          nonce: NONCE,
          issuedAt: NOW_S - 5,
        });

        // (a) exactly the chosen disclosures, in the credential's order, byte for byte
        const issued = sdJwt.split('~').slice(1, -1);
        const shown = presentation.split('~').slice(1, -1);
        const nameOf = (d: string) =>
          (JSON.parse(Buffer.from(d, 'base64url').toString()) as string[])[1]!;
        expect(shown).toEqual(issued.filter((d) => chosen.includes(nameOf(d))));

        // (b) the backend's verdict
        const result = await verifyPresentationForSession(
          JSON.stringify({ [template.id]: [presentation] }),
          { template, clientId: CLIENT_ID, nonceHash: hashBase64Url(NONCE), now: NOW },
          deps(),
        );
        const expected = !required.every((n) => chosen.includes(n))
          ? 'missing_claim'
          : !chosen.every((n) => asked.includes(n))
            ? 'extra_claim'
            : 'accepted';
        // the first four checks pass whatever was chosen: only the policy decides
        expect(result.checks.slice(0, 4).map((c) => c.status)).toEqual([
          'passed',
          'passed',
          'passed',
          'passed',
        ]);
        if (expected === 'accepted') {
          expect(result.outcome).toBe('accepted');
          expect(Object.keys(result.disclosedClaims!).sort()).toEqual([...chosen].sort());
        } else {
          expect(result.outcome).toBe('rejected');
          expect(result.firstFailureCode).toBe(expected);
          expect(result.checks[4]).toMatchObject({
            id: 'policy',
            status: 'failed',
            reasonCode: expected,
          });
        }
        tally[expected] += 1;
      }),
      { seed: PROPERTY_SEED, numRuns: PROPERTY_RUNS, endOnFailure: true },
    );
    // every outcome was really exercised
    expect(tally.accepted).toBeGreaterThan(0);
    expect(tally.missing_claim).toBeGreaterThan(0);
    expect(tally.extra_claim).toBeGreaterThan(0);
  }, 120_000);
});
