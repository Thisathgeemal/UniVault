/**
 * Presentation security suite, LAYER 1 (docs/testing/security-test-plan.md): crypto-core verifyPresentation() alone, for
 * every scenario that is purely cryptographic (SEC-TAMPER, SEC-AUD, SEC-SIG, SEC-EXP-01..03 and SEC-REPLAY-02/03 through
 * the expected nonce). Test names start with the scenario id: scripts/evidence/s3-security-report.mjs reads them.
 *
 * Every presentation starts as the wallet makes it (createSdJwt → createPresentation); the attack changes one part
 * (test/security-mutations.ts, shared with the backend's layers 2 and 3). Each test asserts: not valid, the exact
 * check / sub-check / reason, the status of the other two checks, and that no claim is handed out when the credential
 * itself is not trusted. Claims of a trusted credential with a failed holder_binding are returned BY DESIGN (Decision
 * 066: the caller decides); the backend never stores them for a rejected result (layers 2 and 3 assert that).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import {
  createPresentation,
  createSdJwt,
  generateIssuerKeys,
  PRESENTATION_CHECK_IDS,
  UNKNOWN_ISSUER,
  verifyPresentation,
  type IssuerKeyPair,
  type PresentationVerificationResult,
  type VerifyPresentationInput,
} from '../src/node/index.js';
import { HOLDER, newHolder, type TestHolder } from './holder.js';
import {
  hs256With,
  kbPayloadOf,
  NONE_SIGNATURE,
  resignedKb,
  withDisclosureValue,
  withExtraDisclosure,
  withIssuerPayload,
  withKbPayload,
  withKbSignatureFlipped,
  withoutDisclosure,
  withoutKbJwt,
  partsOf,
} from './security-mutations.js';

const NOW = 1_796_000_000;
const ISS = 'https://univault.example/api/v1/issuers/employer-a';
const VCT = 'urn:univault:vct:EmploymentCredential:1';
const AUD = 'verifier_attestation:https://univault.example/api/v1/verifiers/agency-a';
const OTHER_AUD = 'verifier_attestation:https://univault.example/api/v1/verifiers/shop-a';
const NONCE_A = 'session-a-nonce-0123456789abcdefghijklmnop';
const NONCE_B = 'session-b-nonce-0123456789abcdefghijklmnop';
const CLAIMS = { full_name: 'Zyx Synthetic Person', employee_id: 'ZX-66066', designation: 'Clerk' };
const ASKED = Object.keys(CLAIMS);

let issuer: IssuerKeyPair;
let otherIssuer: IssuerKeyPair;
const THIEF: TestHolder = newHolder();
beforeAll(async () => {
  [issuer, otherIssuer] = await Promise.all([generateIssuerKeys(), generateIssuerKeys()]);
});

/** A credential as the issuer signs it (every claim disclosable, bound to HOLDER). */
const issue = (
  over: Record<string, unknown> = {},
  key: IssuerKeyPair = issuer,
  claims: Record<string, unknown> = CLAIMS,
) =>
  createSdJwt(
    {
      iss: ISS,
      vct: VCT,
      iat: NOW - 3600,
      exp: NOW + 365 * 86_400,
      jti: '00000000-0000-4000-8000-0000000000a1',
      ...claims,
      ...over,
    },
    Object.keys(claims),
    { privateKey: key.privateKeyPem, kid: key.kid },
    { holderJwk: HOLDER.jwk },
  );

/** The wallet's presentation of `names` for (nonce, audience) at `issuedAt`. */
const present = async (
  to: { nonce?: string; audience?: string; issuedAt?: number; names?: string[] } = {},
  sdJwt?: string,
) =>
  createPresentation({
    sdJwt: sdJwt ?? (await issue()),
    select: { claims: to.names ?? ASKED },
    signer: { alg: 'ES256', publicJwk: HOLDER.jwk, sign: HOLDER.sign },
    nonce: to.nonce ?? NONCE_A,
    audience: to.audience ?? AUD,
    issuedAt: to.issuedAt ?? NOW,
  });

const input = (presentation: string, over: Partial<VerifyPresentationInput> = {}) => ({
  presentation,
  resolveIssuerKey: (iss: string, kid: string | null) =>
    iss !== ISS
      ? UNKNOWN_ISSUER
      : kid === issuer.kid
        ? { publicJwk: { ...issuer.publicJwk } }
        : null,
  expectedNonce: NONCE_A,
  expectedAudience: AUD,
  now: NOW,
  ...over,
});
const verify = (presentation: string, over: Partial<VerifyPresentationInput> = {}) =>
  verifyPresentation(input(presentation, over));

const S = { passed: 'P', failed: 'F', not_checked: 'N' } as const;
const statuses = (r: PresentationVerificationResult) =>
  PRESENTATION_CHECK_IDS.map((id) => S[r.checks[id].status]).join('');
const failure = (r: PresentationVerificationResult) => {
  const failed = PRESENTATION_CHECK_IDS.map((id) => r.checks[id]).find(
    (c) => c.status === 'failed',
  );
  const sub = failed?.subChecks.find((s) => s.status === 'failed');
  return failed ? `${failed.id}/${sub!.id}/${failed.reasonCode}` : 'none';
};

/**
 * The scenario's verdict: not valid, the first failure exactly, the three statuses (issuer_signature,
 * credential_integrity, holder_binding as P / F / N), and no untrusted claim handed out.
 */
function expectRefused(r: PresentationVerificationResult, first: string, three: string) {
  expect(r.valid).toBe(false);
  expect(failure(r)).toBe(first);
  expect(statuses(r)).toBe(three);
  if (three[0] !== 'P' || three[1] !== 'P') {
    expect(r.disclosedClaims).toBeUndefined();
    expect(r.statusReference).toBeUndefined();
    expect(r.holderKeyThumbprint).toBeUndefined();
  }
}

describe('baseline: the presentation every scenario changes one thing of', () => {
  it('SEC-BASELINE the wallet’s presentation is valid with exactly the asked claims', async () => {
    const r = await verify(await present());
    expect(r.valid).toBe(true);
    expect(statuses(r)).toBe('PPP');
    expect(r.disclosedClaims).toEqual(CLAIMS);
  });
});

describe('REPLAY (through the expected nonce)', () => {
  it('SEC-REPLAY-02 a presentation captured from session A, checked for session B: holder_binding / wrong_nonce', async () => {
    const capturedFromA = await present({ nonce: NONCE_A });
    expectRefused(
      await verify(capturedFromA, { expectedNonce: NONCE_B }),
      'holder_binding/nonce/wrong_nonce',
      'PPF',
    );
  });

  it('SEC-REPLAY-03 signed with the OLD nonce after the request was fetched again (nonce rotated): wrong_nonce', async () => {
    const oldNonce = NONCE_A;
    const rotated = NONCE_B; // the newest fetch's nonce is the only one that counts (Decision 052)
    const answer = await present({ nonce: oldNonce });
    expectRefused(
      await verify(answer, { expectedNonce: rotated }),
      'holder_binding/nonce/wrong_nonce',
      'PPF',
    );
    expect((await verify(answer, { expectedNonce: oldNonce })).valid).toBe(true); // the control
  });
});

describe('TAMPERING', () => {
  it('SEC-TAMPER-01 a disclosed value changed (same salt and name, new value): credential_integrity / invalid_disclosure', async () => {
    const tampered = withDisclosureValue(await present(), 'designation', 'Director');
    // its digest is not in the signed _sd; the KB-JWT's sd_hash no longer matches either
    expectRefused(
      await verify(tampered),
      'credential_integrity/disclosures/invalid_disclosure',
      'PFF',
    );
    expect((await verify(tampered)).checks.holder_binding.reasonCode).toBe('sd_hash_mismatch');
  });

  it('SEC-TAMPER-02 a disclosure from ANOTHER credential inserted (KB-JWT re-signed by the holder): credential_integrity / invalid_disclosure', async () => {
    const other = await issue({ jti: '00000000-0000-4000-8000-0000000000b2' }, issuer, {
      ...CLAIMS,
      department: 'Zyx Other Department',
    });
    const foreign = partsOf(other)
      .disclosures.filter(Boolean)
      .find((d) => Buffer.from(d, 'base64url').toString().includes('department'))!;
    const inserted = withExtraDisclosure(await present(), foreign);
    // the holder signs over what is sent: holder_binding passes, integrity alone refuses it
    const resigned = resignedKb(inserted, HOLDER.sign);
    expectRefused(
      await verify(resigned),
      'credential_integrity/disclosures/invalid_disclosure',
      'PFP',
    );
    // and as a man in the middle sends it (the KB-JWT not re-signed): also sd_hash_mismatch
    expectRefused(
      await verify(inserted),
      'credential_integrity/disclosures/invalid_disclosure',
      'PFF',
    );
  });

  it('SEC-TAMPER-03 a disclosure removed after the KB-JWT was signed: holder_binding / sd_hash_mismatch', async () => {
    const removed = withoutDisclosure(await present(), 'employee_id');
    expectRefused(await verify(removed), 'holder_binding/sd_hash/sd_hash_mismatch', 'PPF');
  });

  it('SEC-TAMPER-04 the issuer JWT payload altered (exp extended, signature kept): issuer_signature / invalid_signature', async () => {
    const altered = withIssuerPayload(await present(), { exp: NOW + 50 * 365 * 86_400 });
    // sd_hash covers the issuer JWT too: holder_binding fails as well; no claim of it is believed
    expectRefused(await verify(altered), 'issuer_signature/signature/invalid_signature', 'FPF');
  });
});

describe('AUDIENCE', () => {
  it("SEC-AUD-01 aud = another verifier's client_id: holder_binding / wrong_audience", async () => {
    expectRefused(
      await verify(await present({ audience: OTHER_AUD })),
      'holder_binding/audience/wrong_audience',
      'PPF',
    );
  });

  it('SEC-AUD-02 aud missing: holder_binding / key_binding_claims / invalid_key_binding; aud empty: holder_binding / audience / wrong_audience', async () => {
    const valid = await present();
    expectRefused(
      await verify(resignedKb(valid, HOLDER.sign, { aud: undefined })),
      'holder_binding/key_binding_claims/invalid_key_binding',
      'PPF',
    );
    expectRefused(
      await verify(resignedKb(valid, HOLDER.sign, { aud: '' })),
      'holder_binding/audience/wrong_audience',
      'PPF',
    );
  });
});

describe('HOLDER SIGNATURE', () => {
  it('SEC-SIG-01 the KB-JWT signed by a different key (stolen credential): invalid_key_binding_signature', async () => {
    expectRefused(
      await verify(resignedKb(await present(), THIEF.sign)),
      'holder_binding/key_binding_signature/invalid_key_binding_signature',
      'PPF',
    );
  });

  it('SEC-SIG-02 the KB-JWT signature bytes altered: invalid_key_binding_signature', async () => {
    const valid = await present();
    for (const byte of [0, 31, 63])
      expectRefused(
        await verify(withKbSignatureFlipped(valid, byte)),
        'holder_binding/key_binding_signature/invalid_key_binding_signature',
        'PPF',
      );
  });

  it('SEC-SIG-03 the KB-JWT payload changed after signing: invalid_key_binding_signature', async () => {
    const valid = await present();
    for (const patch of [{ iat: NOW + 1 }, { nonce: NONCE_B }, { aud: OTHER_AUD }])
      expectRefused(
        await verify(withKbPayload(valid, patch), {
          expectedNonce: (patch as { nonce?: string }).nonce ?? NONCE_A,
          expectedAudience: (patch as { aud?: string }).aud ?? AUD,
        }),
        'holder_binding/key_binding_signature/invalid_key_binding_signature',
        'PPF',
      );
  });

  it('SEC-SIG-04 a KB-JWT with alg none or HS256: holder_binding / key_binding_header / unsupported_algorithm', async () => {
    const valid = await present();
    for (const [alg, sign] of [
      ['none', NONE_SIGNATURE],
      ['HS256', hs256With('a shared secret an attacker knows')],
    ] as const)
      expectRefused(
        await verify(resignedKb(valid, sign, {}, { typ: 'kb+jwt', alg })),
        'holder_binding/key_binding_header/unsupported_algorithm',
        'PPF',
      );
  });

  it('SEC-SIG-05 the KB-JWT missing: holder_binding / key_binding / key_binding_missing', async () => {
    expectRefused(
      await verify(withoutKbJwt(await present())),
      'holder_binding/key_binding/key_binding_missing',
      'PPF',
    );
  });
});

describe('EXPIRY', () => {
  it('SEC-EXP-01 a KB-JWT older than 300 s: key_binding_stale (exactly 300 s passes, 301 s fails)', async () => {
    const sdJwt = await issue();
    expect((await verify(await present({ issuedAt: NOW - 300 }, sdJwt))).valid).toBe(true);
    const stale = await present({ issuedAt: NOW - 301 }, sdJwt);
    expect(kbPayloadOf(stale).iat).toBe(NOW - 301);
    expectRefused(await verify(stale), 'holder_binding/freshness/key_binding_stale', 'PPF');
  });

  it('SEC-EXP-02 a KB-JWT iat in the future beyond the 60 s skew: key_binding_from_future (60 s passes, 61 s fails)', async () => {
    const sdJwt = await issue();
    expect((await verify(await present({ issuedAt: NOW + 60 }, sdJwt))).valid).toBe(true);
    expectRefused(
      await verify(await present({ issuedAt: NOW + 61 }, sdJwt)),
      'holder_binding/freshness/key_binding_from_future',
      'PPF',
    );
  });

  it('SEC-EXP-03 the credential’s exp passed: credential_integrity / validity_period / credential_expired', async () => {
    // exp is checked with the 60 s skew: 59 s past still passes, 60 s past is expired
    expect((await verify(await present({}, await issue({ exp: NOW - 59 })))).valid).toBe(true);
    expectRefused(
      await verify(await present({}, await issue({ exp: NOW - 60 }))),
      'credential_integrity/validity_period/credential_expired',
      'PFP',
    );
  });
});

it('SEC-META a credential of another issuer key under the same kid is not a scenario shortcut: invalid_signature', async () => {
  // guards the fixtures: the scenarios above fail for their own reason, not because the issuer key is unknown
  const forged = await present({}, await issue({}, { ...otherIssuer, kid: issuer.kid }));
  expectRefused(await verify(forged), 'issuer_signature/signature/invalid_signature', 'FPP');
});
