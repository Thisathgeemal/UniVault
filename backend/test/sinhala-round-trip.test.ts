/**
 * Sinhala claim values end to end (Decision 094, docs/i18n/portal-i18n.md §6): a holder registered with a Sinhala name
 * and designation → a credential signed by the backend's own issuance path (the SD-JWT carries the exact UTF-8 text,
 * zero-width joiners included) → a presentation made as the wallet makes it (createPresentation()) → the verifier's
 * result shows the same text. And the name rule on the way in: Sinhala, Tamil and Latin pass; Latin mixed with
 * Cyrillic is refused with the code `mixedScripts`; ID numbers stay strictly ASCII.
 */
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MIXED_SCRIPTS_MESSAGE } from '@univault/claims-validation';
import { STAFF } from './auth-helpers.js';
import {
  createVerificationWorld,
  EMPLOYMENT_NAMES,
  vpToken,
  type VerificationWorld,
} from './verification-world.js';

// "Kasun Jayasuriya", "Senior Software Engineer": both contain ZWJ (U+200D) conjuncts (ශ්‍ර / ෂ්‍ඨ)
const NAME = 'කසුන් ජයසූරිය';
const DESIGNATION = 'ජ්‍යෙෂ්ඨ මෘදුකාංග ඉංජිනේරු';

/** The disclosed values of an SD-JWT (issuer part ~ disclosures ~), decoded as a wallet does. */
const disclosedValues = (sdJwt: string): Record<string, unknown> =>
  Object.fromEntries(
    sdJwt
      .split('~')
      .slice(1)
      .filter(Boolean)
      .map((d) => JSON.parse(Buffer.from(d, 'base64url').toString('utf8')) as unknown[])
      .filter((d) => d.length === 3)
      .map(([, name, value]) => [name as string, value]),
  );

let w: VerificationWorld;
beforeAll(async () => {
  w = await createVerificationWorld(
    {},
    { employee: { full_name: NAME, designation: DESIGNATION } },
  );
}, 120_000);
afterAll(() => w.close());

describe('a Sinhala name from registration to the verifier', () => {
  it('the signed credential carries the exact text (UTF-8, joiners kept, nothing normalised)', () => {
    const values = disclosedValues(w.employment.sdJwt);
    expect(values.full_name).toBe(NAME);
    expect(values.designation).toBe(DESIGNATION);
    expect(DESIGNATION).toContain('‍');
    expect([...(values.designation as string)]).toEqual([...DESIGNATION]);
  });

  it('the presentation is accepted and the verifier result shows the same text', async () => {
    const session = await w.fetched();
    const token = await w.presentation(EMPLOYMENT_NAMES, session);
    const answer = await w.answer(session, { vp_token: vpToken(token), state: session.state });
    expect(answer.body).toEqual({ univault_outcome: 'accepted' });

    const result = await w.resultOf(session.sessionId);
    expect(result.status).toBe(200);
    expect(result.body.outcome).toBe('accepted');
    expect(result.body.disclosedClaims).toMatchObject({
      full_name: NAME,
      designation: DESIGNATION,
    });
  });

  it('never writes the Sinhala values to a log line', () => {
    for (const line of w.logged) {
      expect(line).not.toContain(NAME);
      expect(line).not.toContain(DESIGNATION);
    }
  });
});

describe('the name rule on registration (client and server share it)', () => {
  const register = async (claims: Record<string, unknown>) =>
    request(w.t.app)
      .post('/api/v1/holders')
      .set(await w.bearer(STAFF.employerOfficer, 'issuer'))
      .send({
        claims: {
          employee_id: claims.employee_id,
          full_name: 'Nimal Perera',
          nic_number: '199012345678',
          designation: 'Engineer',
          department: 'IT',
          employment_type: 'permanent',
          date_of_joining: '2024-01-15',
          ...claims,
        },
      });

  it.each([
    ['Sinhala', 'RT-00001', 'නිමල් පෙරේරා'],
    ['Tamil', 'RT-00002', 'நிமல் பெரேரா'],
    ['Sinhala with Latin', 'RT-00003', 'නිමල් Perera'],
  ])('accepts a %s name', async (_label, employeeId, fullName) => {
    const res = await register({ employee_id: employeeId, full_name: fullName });
    expect(res.status).toBe(201);
    const stored = await request(w.t.app)
      .get(`/api/v1/holders/${res.body.id as string}`)
      .set(await w.bearer(STAFF.employerOfficer, 'issuer'));
    expect(stored.body.claims.full_name).toBe(fullName);
  });

  it('refuses Latin mixed with Cyrillic in a name or a designation, with the code and the shared message', async () => {
    const res = await register({
      employee_id: 'RT-00004',
      full_name: 'Nimal Pеrera', // Cyrillic "е"
      designation: 'Μanager', // Greek "Μ"
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details).toEqual([
      { path: 'claims.full_name', code: 'mixedScripts', message: MIXED_SCRIPTS_MESSAGE },
      { path: 'claims.designation', code: 'mixedScripts', message: MIXED_SCRIPTS_MESSAGE },
    ]);
  });

  it('keeps ID numbers, codes and emails strictly ASCII', async () => {
    const res = await register({
      employee_id: 'RT-෧෩', // Sinhala digits in an employee number
      nic_number: '෧෩෩෩෩෩෩෩෩V',
      work_email: 'නිමල්@example.com',
    });
    expect(res.status).toBe(400);
    const paths = (res.body.error.details as { path: string; code: string }[]).map(
      (d) => `${d.path}:${d.code}`,
    );
    expect(paths).toEqual(
      expect.arrayContaining([
        'claims.employee_id:pattern',
        'claims.nic_number:pattern',
        'claims.work_email:format',
      ]),
    );
  });
});
