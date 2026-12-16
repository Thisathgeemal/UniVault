/**
 * Verifier organisations, portal logins and the verifier API (Decision 037).
 */
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { MIXED_SCRIPTS_MESSAGE, mixesScripts } from '@univault/claims-validation';
import { eq } from 'drizzle-orm';
import express, { type RequestHandler } from 'express';
import { pino } from 'pino';
import { decodeJwt, SignJWT } from 'jose';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import type { VerifierSession } from '../src/auth/auth-service.js';
import { createAuthMiddleware, type VerifierAuthMiddleware } from '../src/auth/middleware.js';
import {
  createTokenService,
  TOKEN_AUDIENCES,
  TOKEN_ISSUER,
  type Portal,
} from '../src/auth/tokens.js';
import { organisations, organisationStaff, verifierProfiles } from '../src/db/schema.js';
import { hashPassword } from '../src/lib/passwords.js';
import { createErrorHandler } from '../src/middleware/error-handler.js';
import { verifierProfileBody, verifierRouter } from '../src/routes/verifier.routes.js';
import { authedTestApp, PASSWORD, STAFF, type AuthedTestApp } from './auth-helpers.js';
import { testConfig } from './helpers.js';

const SECRET = 'test-jwt-secret-that-is-long-enough-123456';
const AGENCY = 'agency-a';
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

let t: AuthedTestApp;
const logged: string[] = [];
beforeAll(async () => {
  const logger = pino({ level: 'info' }, { write: (line: string) => void logged.push(line) });
  t = await authedTestApp({}, logger);
});
afterAll(() => t.database.close());

const verifierLogin = (email: string, password = PASSWORD) => t.login(email, password, 'verifier');
const verifierToken = (email: string) => t.tokenFor(email, 'verifier');
const get = (path: string, token: string) =>
  request(t.app).get(`/api/v1${path}`).set(bearer(token));
const patch = (token: string, body: object) =>
  request(t.app).patch('/api/v1/verifier/profile').set(bearer(token)).send(body);
const staffRow = async (email: string) =>
  (
    await t.database.db.select().from(organisationStaff).where(eq(organisationStaff.email, email))
  )[0]!;
const updateStaff = (email: string, values: Partial<typeof organisationStaff.$inferInsert>) =>
  t.database.db.update(organisationStaff).set(values).where(eq(organisationStaff.email, email));
const updateOrganisation = (id: string, values: Partial<typeof organisations.$inferInsert>) =>
  t.database.db.update(organisations).set(values).where(eq(organisations.id, id));

/** Signs a token by hand, with the server's secret. */
const craftToken = (sub: string, organisationId: string, aud: string | string[]) =>
  new SignJWT({ organisation_id: organisationId, role: 'verifier_admin' })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(sub)
    .setIssuer(TOKEN_ISSUER)
    .setAudience(aud)
    .setIssuedAt()
    .setExpirationTime('1h')
    .sign(new TextEncoder().encode(SECRET));

// ---------------------------------------------------------------------------
describe('login to the verifier portal', () => {
  it.each([
    [STAFF.agencyAdmin, 'verifier_admin', AGENCY, ['verifies']],
    [STAFF.agencyOfficer, 'verifier_officer', AGENCY, ['verifies']],
    [STAFF.shopAdmin, 'verifier_admin', 'phone-shop-a', ['verifies']],
    [STAFF.shopOfficer, 'verifier_officer', 'phone-shop-a', ['verifies']],
    [STAFF.bankAdmin, 'verifier_admin', 'bank-a', ['issues', 'verifies']],
    [STAFF.bankVerifierOfficer, 'verifier_officer', 'bank-a', ['issues', 'verifies']],
  ])('%s signs in as %s', async (email, role, organisationId, capabilities) => {
    const res = await verifierLogin(email);
    expect(res.status).toBe(200);
    expect(res.body.staff).toEqual({
      id: expect.any(String),
      email,
      displayName: expect.any(String),
      portal: 'verifier',
      role,
      organisation: { id: organisationId, name: expect.any(String), capabilities },
      preferredLanguage: null, // none chosen yet (Decision 094)
    });
    expect(JSON.stringify(res.body)).not.toMatch(/scrypt|password/i);
    // The token is for this portal, and /auth/me says the same as the login
    const claims = decodeJwt(res.body.accessToken as string);
    expect(claims).toMatchObject({
      aud: 'univault-verifier-portal',
      organisation_id: organisationId,
      role,
    });
    const me = await get('/auth/me', res.body.accessToken as string);
    expect(me.status).toBe(200);
    expect(me.body.staff).toEqual(res.body.staff);
  });

  it('the issuer portal session names the organisation, its capabilities, the portal and the role', async () => {
    const token = await t.tokenFor(STAFF.employerOfficer);
    expect(decodeJwt(token).aud).toBe('univault-issuer-portal');
    expect((await get('/auth/me', token)).body.staff).toMatchObject({
      portal: 'issuer',
      role: 'issuer_officer',
      organisation: {
        id: 'employer-a',
        name: 'Serendib Trading Company (Demo)',
        capabilities: ['issues'],
      },
    });
  });

  it.each([
    ['missing', {}],
    ['unknown', { portal: 'wallet' }],
    ['an empty text', { portal: '' }],
    ['a list', { portal: ['issuer', 'verifier'] }],
  ])('refuses a login whose portal is %s (400): no portal is assumed', async (_label, portal) => {
    const res = await request(t.app)
      .post('/api/v1/auth/login')
      .send({ email: STAFF.bankAdmin, password: PASSWORD, ...portal });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('dual-role staff can sign in to both portals, with one account and two tokens', async () => {
    const issuer = await t.login(STAFF.bankAdmin);
    const verifier = await verifierLogin(STAFF.bankAdmin);
    expect([issuer.status, verifier.status]).toEqual([200, 200]);
    expect(issuer.body.staff.id).toBe(verifier.body.staff.id);
    expect([issuer.body.staff.role, verifier.body.staff.role]).toEqual([
      'issuer_admin',
      'verifier_admin',
    ]);
    expect((await get('/holders', issuer.body.accessToken as string)).status).toBe(200);
    expect((await get('/verifier/profile', verifier.body.accessToken as string)).status).toBe(200);
  });

  it('signing out works in both portals', async () => {
    for (const portal of ['issuer', 'verifier'] as Portal[]) {
      const res = await request(t.app)
        .post('/api/v1/auth/logout')
        .set(bearer(await t.tokenFor(STAFF.bankAdmin, portal)));
      expect(res.status).toBe(204);
    }
  });
});

// ---------------------------------------------------------------------------
describe('staff without a role for the portal', () => {
  const generic = { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' };
  afterEach(async () => {
    for (const email of Object.values(STAFF)) {
      await updateStaff(email, { failedLoginAttempts: 0, lockedUntil: null });
    }
  });

  it.each([
    ['issuer-only staff at the verifier portal', STAFF.employerAdmin, 'verifier'],
    [
      'issuer-only staff of a bank that verifies, at the verifier portal',
      STAFF.bankOfficer,
      'verifier',
    ],
    ['verifier-only staff at the issuer portal', STAFF.agencyAdmin, 'issuer'],
    [
      'verifier-only staff of a bank that issues, at the issuer portal',
      STAFF.bankVerifierOfficer,
      'issuer',
    ],
  ] as const)('%s: the error of a wrong password, exactly', async (_label, email, portal) => {
    const refused = await t.login(email, PASSWORD, portal);
    const wrong = await t.login(email, 'not-the-password', portal);
    const unknown = await t.login('nobody@nowhere.example', PASSWORD, portal);
    for (const res of [refused, wrong, unknown]) {
      expect(res.status).toBe(401);
      const { requestId: _requestId, ...error } = res.body.error as Record<string, unknown>;
      expect(error).toEqual(generic);
    }
    // Nothing tells them apart: no token, no session, no last login
    expect(Object.keys(refused.body as object)).toEqual(Object.keys(unknown.body as object));
  });

  it('counts like a wrong password, so the lockout does not tell whether the password was right', async () => {
    for (let i = 0; i < 5; i += 1) {
      expect((await t.login(STAFF.agencyOfficer, PASSWORD, 'issuer')).status).toBe(401);
    }
    // The lockout is the account's: the portal it may use is closed too
    expect((await verifierLogin(STAFF.agencyOfficer)).status).toBe(423);
  });

  it('failures in either portal add up, and a sign-in to either clears them', async () => {
    for (const portal of ['issuer', 'verifier', 'issuer', 'verifier'] as Portal[]) {
      await t.login(STAFF.bankAdmin, 'wrong-password', portal);
    }
    expect((await staffRow(STAFF.bankAdmin)).failedLoginAttempts).toBe(4);
    expect((await verifierLogin(STAFF.bankAdmin)).status).toBe(200);
    expect((await staffRow(STAFF.bankAdmin)).failedLoginAttempts).toBe(0);
    for (let i = 0; i < 5; i += 1) await verifierLogin(STAFF.bankAdmin, 'wrong-password');
    expect((await t.login(STAFF.bankAdmin)).status).toBe(423);
    expect((await verifierLogin(STAFF.bankAdmin)).status).toBe(423);
  });

  it('the rate limit per address is shared by both portals', async () => {
    const limited = await authedTestApp({ LOGIN_RATE_LIMIT_MAX: '2' });
    await limited.login(STAFF.bankAdmin, 'x', 'issuer');
    await limited.login(STAFF.bankAdmin, 'x', 'verifier');
    expect((await limited.login(STAFF.agencyAdmin, PASSWORD, 'verifier')).status).toBe(429);
    await limited.database.close();
  });
});

// ---------------------------------------------------------------------------
describe('a token works in its own portal only', () => {
  const ISSUER_ROUTES = [
    ['get', '/holders'],
    ['get', '/credentials'],
    ['get', '/dashboard/summary'],
    ['get', '/credential-schemas'],
    ['get', '/staff'],
    ['post', '/credentials'],
    ['post', '/credential-offers'],
    ['get', '/issuers/bank-a/signing-keys'],
    ['post', '/issuers/bank-a/keys'],
    ['get', '/issuers/bank-a/notifications/stats'],
  ] as const;
  const VERIFIER_ROUTES = [
    ['get', '/verifier/profile'],
    ['patch', '/verifier/profile'],
    ['get', '/verifier/staff'],
    ['get', '/verifier/templates'],
    ['patch', '/verifier/templates/age-verification'],
    ['post', '/verifier/sessions'],
    ['get', '/verifier/sessions/00000000-0000-4000-8000-000000000000'],
    ['post', '/verifier/sessions/00000000-0000-4000-8000-000000000000/cancel'],
  ] as const;

  // The dual-role admin: the account may use both portals, the token only its own
  it.each(ISSUER_ROUTES)('%s %s refuses a verifier token', async (method, path) => {
    const res = await request(t.app)
      [method](`/api/v1${path}`)
      .set(bearer(await verifierToken(STAFF.bankAdmin)));
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_TOKEN');
  });

  it.each(VERIFIER_ROUTES)('%s %s refuses an issuer token', async (method, path) => {
    const res = await request(t.app)
      [method](`/api/v1${path}`)
      .set(bearer(await t.tokenFor(STAFF.bankAdmin)));
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_TOKEN');
  });

  it.each(VERIFIER_ROUTES)('%s %s needs a token', async (method, path) => {
    const res = await request(t.app)[method](`/api/v1${path}`);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
    expect(res.headers['www-authenticate']).toBe('Bearer realm="univault-verifier-portal"');
  });

  it('refuses a token for both audiences at once, on every route', async () => {
    const { id } = await staffRow(STAFF.bankAdmin);
    const both = await craftToken(id, 'bank-a', Object.values(TOKEN_AUDIENCES));
    for (const path of ['/auth/me', '/holders', '/verifier/profile']) {
      expect((await get(path, both)).status).toBe(401);
    }
  });

  it('refuses a token of another organisation than the database says, and of nobody', async () => {
    const { id } = await staffRow(STAFF.agencyAdmin);
    const lying = await craftToken(id, 'phone-shop-a', TOKEN_AUDIENCES.verifier);
    expect((await get('/verifier/profile', lying)).status).toBe(401);
    const honest = await craftToken(id, AGENCY, TOKEN_AUDIENCES.verifier);
    expect((await get('/verifier/profile', honest)).status).toBe(200);
  });

  it('a guard without a session refuses (requireRole before requireAuth)', async () => {
    const auth = createAuthMiddleware({ tokens: createTokenService(SECRET, 300) });
    const guards = [
      auth.issuer.requireRole('issuer_admin'),
      auth.issuer.requireOwnIssuer,
      auth.verifier.requireRole('verifier_admin'),
    ];
    for (const guard of guards) {
      const error = await new Promise((resolve) => {
        void guard({ params: {} } as never, {} as never, resolve as never);
      });
      expect(error).toMatchObject({ status: 401, code: 'UNAUTHENTICATED' });
    }
  });
});

// ---------------------------------------------------------------------------
describe('capabilities and roles are read again with every request', () => {
  it('without the verifies capability: no login, and the session is over', async () => {
    const token = await verifierToken(STAFF.bankAdmin);
    await updateOrganisation('bank-a', { canVerify: false });
    try {
      expect((await get('/verifier/profile', token)).status).toBe(401);
      expect((await get('/auth/me', token)).status).toBe(401);
      const res = await verifierLogin(STAFF.bankAdmin);
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
      // The issuer side of the bank goes on
      expect((await t.login(STAFF.bankAdmin)).body.staff.organisation.capabilities).toEqual([
        'issues',
      ]);
    } finally {
      await updateOrganisation('bank-a', { canVerify: true });
    }
  });

  it('without the issues capability: no login, the session is over, and it is no issuer for wallets', async () => {
    const token = await t.tokenFor(STAFF.bankAdmin);
    await updateOrganisation('bank-a', { canIssue: false, issuerType: null });
    try {
      expect((await get('/holders', token)).status).toBe(401);
      expect((await t.login(STAFF.bankAdmin)).status).toBe(401);
      expect((await verifierLogin(STAFF.bankAdmin)).status).toBe(200);
      const list = await request(t.app).get('/api/v1/issuers');
      expect((list.body.issuers as { id: string }[]).map((i) => i.id)).not.toContain('bank-a');
    } finally {
      await updateOrganisation('bank-a', { canIssue: true, issuerType: 'bank' });
    }
    expect((await get('/holders', token)).status).toBe(200);
  });

  it('a withdrawn verifier role ends the verifier session, not the issuer one', async () => {
    const [issuer, verifier] = [
      await t.tokenFor(STAFF.bankAdmin),
      await verifierToken(STAFF.bankAdmin),
    ];
    await updateStaff(STAFF.bankAdmin, { verifierRole: null });
    expect((await get('/verifier/profile', verifier)).status).toBe(401);
    expect((await get('/auth/me', issuer)).status).toBe(200);
    await updateStaff(STAFF.bankAdmin, { verifierRole: 'verifier_admin' });
  });

  it('a disabled account: the same, at once', async () => {
    const token = await verifierToken(STAFF.shopOfficer);
    await updateStaff(STAFF.shopOfficer, { isActive: false });
    expect((await get('/verifier/profile', token)).status).toBe(401);
    expect((await verifierLogin(STAFF.shopOfficer)).status).toBe(401);
    await updateStaff(STAFF.shopOfficer, { isActive: true, failedLoginAttempts: 0 });
  });
});

// ---------------------------------------------------------------------------
describe('an organisation that only verifies is no issuer', () => {
  const id = AGENCY;
  it.each([
    ['get', `/api/v1/issuers/${id}/keys`],
    ['get', `/.well-known/openid-credential-issuer/api/v1/issuers/${id}`],
    ['get', `/.well-known/oauth-authorization-server/api/v1/issuers/${id}`],
    ['get', `/.well-known/jwt-vc-issuer/api/v1/issuers/${id}`],
    ['post', `/api/v1/issuers/${id}/nonce`],
  ] as const)('%s %s answers as for an unknown issuer', async (method, path) => {
    const known = await request(t.app)[method](path);
    const unknown = await request(t.app)[method](path.replace(id, 'nobody-x'));
    expect(known.status).toBe(404);
    const body = (res: request.Response) =>
      JSON.stringify({ ...(res.body as object), requestId: 0 })
        .replace(/"requestId":"[^"]*"/g, '')
        .replaceAll('nobody-x', id);
    expect(body(known)).toBe(body(unknown));
  });

  it('is not listed, and the batch status endpoint does not know it', async () => {
    const list = await request(t.app).get('/api/v1/issuers');
    expect((list.body.issuers as { id: string }[]).map((i) => i.id)).toEqual([
      'bank-a',
      'employer-a',
      'employer-b',
    ]);
    const status = await request(t.app)
      .post(`/api/v1/issuers/${id}/status`)
      .send({
        nonce: 'A'.repeat(32),
        credentialIds: ['6f1c2b1e-1b7a-4a43-9a51-0d0f0d1c0e11'],
      });
    expect(status.status).toBe(404);
  });
});

// ---------------------------------------------------------------------------
describe('GET and PATCH /verifier/profile', () => {
  const profileOf = async (email: string) =>
    (await get('/verifier/profile', await verifierToken(email))).body.profile;

  it('every verifier role reads the profile of its own organisation', async () => {
    for (const email of [STAFF.agencyAdmin, STAFF.agencyOfficer]) {
      const res = await get('/verifier/profile', await verifierToken(email));
      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body.profile).toEqual({
        organisation: { id: AGENCY, name: 'Lanka Talent Bridge Recruitment (Demo)' },
        displayName: 'Lanka Talent Bridge (Demo)',
        verifierId: 'http://localhost:4000/api/v1/verifiers/agency-a',
        displayNameSi: expect.stringMatching(/[\u0D80-\u0DFF]/),
        legalName: 'Lanka Talent Bridge Recruitment (Private) Limited (Demo)',
        businessRegistrationNo: 'PV DEMO-0101',
        website: 'https://lanka-talent-bridge.example/',
        host: 'lanka-talent-bridge.example',
        privacyPolicyUrl: 'https://lanka-talent-bridge.example/privacy',
        purpose: expect.stringContaining('job interview'),
        contactEmail: 'verify@lanka-talent-bridge.example',
        verificationStatus: 'verified',
        verifiedAt: expect.any(String),
        updatedAt: expect.any(String),
      });
    }
  });

  it('an admin changes only the fields given; null removes a website and a purpose', async () => {
    const token = await verifierToken(STAFF.agencyAdmin);
    const before = await profileOf(STAFF.agencyAdmin);
    const renamed = await patch(token, { displayName: '  Talent Bridge ප්‍රදර්ශන  ' });
    expect(renamed.status).toBe(200);
    expect(renamed.headers['cache-control']).toBe('no-store');
    expect(renamed.body.profile).toEqual({
      ...before,
      displayName: 'Talent Bridge ප්‍රදර්ශන', // trimmed; the ZWJ of Sinhala text is kept
      verificationStatus: 'unverified',
      verifiedAt: null,
      updatedAt: expect.any(String),
    });
    const site = await patch(token, {
      website: ' https://Careers.Talent-Bridge.example/lk ',
      purpose: null,
    });
    expect(site.body.profile).toMatchObject({
      website: 'https://careers.talent-bridge.example/lk',
      host: 'careers.talent-bridge.example',
      purpose: null,
      displayName: 'Talent Bridge ප්‍රදර්ශන',
    });
    expect((await patch(token, { website: null })).body.profile).toMatchObject({
      website: null,
      host: null,
    });
    expect(await profileOf(STAFF.agencyOfficer)).toMatchObject({
      website: null,
      purpose: null,
    });
  });

  it("never touches another organisation's profile, whatever the request says", async () => {
    const shop = await profileOf(STAFF.shopAdmin);
    const bank = await profileOf(STAFF.bankAdmin);
    const token = await verifierToken(STAFF.agencyAdmin);
    const res = await request(t.app)
      .patch('/api/v1/verifier/profile?organisationId=phone-shop-a')
      .set(bearer(token))
      .send({ displayName: 'Renamed agency' });
    expect(res.body.profile.organisation.id).toBe(AGENCY);
    expect((await patch(token, { organisationId: 'bank-a', displayName: 'X corp' })).status).toBe(
      400,
    );
    expect(await profileOf(STAFF.shopAdmin)).toEqual(shop);
    expect(await profileOf(STAFF.bankAdmin)).toEqual(bank);
  });

  it('an officer cannot change it (403), and nothing is written', async () => {
    const before = await profileOf(STAFF.shopAdmin);
    const res = await patch(await verifierToken(STAFF.shopOfficer), { displayName: 'New name' });
    expect(res.status).toBe(403);
    expect(res.body.error).toMatchObject({
      code: 'FORBIDDEN',
      message: 'This action requires the admin role',
    });
    expect(await profileOf(STAFF.shopAdmin)).toEqual(before);
  });

  it.each([
    ['nothing to change', {}],
    ['an unknown field', { displayName: 'Good name', logo: 'x' }],
    ['a display name that is too short', { displayName: ' A ' }],
    ['a display name that is too long', { displayName: 'A'.repeat(121) }],
    ['no display name', { displayName: null }],
    ['a control character', { displayName: 'Bank\u0007' }],
    ['a line break', { purpose: 'One\nTwo' }],
    ['a bidirectional override', { displayName: 'Bank \u202Eknab' }],
    ['a purpose that is too long', { purpose: 'A'.repeat(201) }],
    ['an empty purpose', { purpose: '  ' }],
    ['http', { website: 'http://shop.example/' }],
    ['a script', { website: 'javascript:alert(1)' }],
    ['no URL', { website: 'shop.example' }],
    ['an IP address', { website: 'https://192.168.1.4/' }],
    ['localhost', { website: 'https://localhost/' }],
    ['a user name', { website: 'https://bank.example@evil.example/' }],
    ['a port', { website: 'https://shop.example:8443/' }],
    ['a query', { website: 'https://shop.example/?a=1' }],
    ['a fragment', { website: 'https://shop.example/#a' }],
    ['HTML in a name', { displayName: '<b>Bank</b>' }],
    ['HTML in a purpose', { purpose: 'To check <script>' }],
    ['a Sinhala name without Sinhala', { displayNameSi: 'Bank' }],
    ['no legal name', { legalName: null }],
    ['a legal name that is too long', { legalName: 'A'.repeat(201) }],
    ['an odd registration number', { businessRegistrationNo: 'PV#1' }],
    ['a registration number that is too long', { businessRegistrationNo: '1'.repeat(41) }],
    ['a privacy policy without https', { privacyPolicyUrl: 'http://shop.example/privacy' }],
    ['an address that is no email', { contactEmail: 'shop.example' }],
    ['the verification itself', { verificationStatus: 'verified' }],
    ['the time of it', { verifiedAt: '2026-12-01T00:00:00Z' }],
    ['a website that is too long', { website: `https://shop.example/${'a'.repeat(200)}` }],
    ['a website too long once escaped', { website: `https://shop.example/${'අ'.repeat(40)}` }],
  ])('refuses %s (400)', async (_label, body) => {
    const before = await profileOf(STAFF.shopAdmin);
    const res = await patch(await verifierToken(STAFF.shopAdmin), body);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(await profileOf(STAFF.shopAdmin)).toEqual(before);
  });

  it('without a saved profile: the name of the organisation; the first change saves one', async () => {
    await t.database.db
      .delete(verifierProfiles)
      .where(eq(verifierProfiles.organisationId, 'bank-a'));
    const token = await verifierToken(STAFF.bankAdmin);
    expect((await get('/verifier/profile', token)).body.profile).toEqual({
      organisation: { id: 'bank-a', name: 'UniVault Demo Bank' },
      verifierId: 'http://localhost:4000/api/v1/verifiers/bank-a',
      displayName: 'UniVault Demo Bank',
      displayNameSi: null,
      legalName: 'UniVault Demo Bank',
      businessRegistrationNo: null,
      website: null,
      host: null,
      privacyPolicyUrl: null,
      purpose: null,
      contactEmail: null,
      verificationStatus: 'unverified',
      verifiedAt: null,
      updatedAt: null,
    });
    const saved = await patch(token, { purpose: 'Checks employment for loans.' });
    expect(saved.body.profile).toMatchObject({
      displayName: 'UniVault Demo Bank',
      purpose: 'Checks employment for loans.',
      updatedAt: expect.any(String),
    });
  });

  it('the profile is not the issuer: what wallets read about the bank is unchanged', async () => {
    await patch(await verifierToken(STAFF.bankAdmin), { displayName: 'Another name' });
    const metadata = await request(t.app).get(
      '/.well-known/openid-credential-issuer/api/v1/issuers/bank-a',
    );
    expect(metadata.body.display).toEqual([{ name: 'UniVault Demo Bank', locale: 'en' }]);
  });

  it('logs ids and field names of a change, never the values', async () => {
    logged.length = 0;
    await patch(await verifierToken(STAFF.agencyAdmin), { purpose: 'A-TEXT-NOT-TO-LOG' });
    const line = logged
      .map((l) => JSON.parse(l) as Record<string, unknown>)
      .find((l) => l.msg === 'Verifier profile changed');
    expect(line).toMatchObject({ organisationId: AGENCY, fields: ['purpose'] });
    expect(logged.join('')).not.toContain('A-TEXT-NOT-TO-LOG');
  });
});

describe('the name rule: no mixed alphabets (verifier-identity.md §1.1)', () => {
  it.each([
    ['displayName', 'Latin with Cyrillic', { displayName: 'Сeylon Phone Shop' }],
    ['displayName', 'Latin with Greek', { displayName: 'Phοne Shop' }],
    ['legalName', 'Latin with Cyrillic', { legalName: 'Phone Shop (Private) Limitеd' }],
    ['displayNameSi', 'Sinhala with Cyrillic', { displayNameSi: 'දුරකථන Шop' }],
  ])(
    'refuses %s: %s (400 with the field and a clear message; nothing saved)',
    async (field, _l, body) => {
      const token = await verifierToken(STAFF.shopAdmin);
      const before = (await get('/verifier/profile', token)).body.profile;
      const res = await patch(token, body);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      expect(res.body.error.details).toEqual([
        expect.objectContaining({ path: field, message: MIXED_SCRIPTS_MESSAGE }),
      ]);
      expect((await get('/verifier/profile', token)).body.profile).toEqual(before);
    },
  );

  it.each([
    ['Latin with Sinhala', { displayName: 'ලංකා Phone Shop' }],
    ['Latin with Tamil', { displayName: 'இலங்கை Phone Shop' }],
    ['Sinhala, Tamil and Latin', { legalName: 'ලංකා இலங்கை Phone Shop (Private) Limited' }],
    ['Sinhala with Latin', { displayNameSi: 'ලංකා Phone Shop' }],
  ])('accepts %s', async (_label, body) => {
    const token = await verifierToken(STAFF.shopAdmin);
    const before = (await get('/verifier/profile', token)).body.profile;
    expect((await patch(token, body)).status).toBe(200);
    const restore = Object.fromEntries(Object.keys(body).map((key) => [key, before[key]]));
    expect((await patch(token, restore)).status).toBe(200);
  });

  it('every name of the seed passes: organisations, display, Sinhala and legal names', async () => {
    const dir = fileURLToPath(new URL('../seed-data/', import.meta.url));
    const issuers = JSON.parse(await readFile(`${dir}issuers.json`, 'utf8')) as {
      issuers: { name: string }[];
    };
    const verifiers = JSON.parse(await readFile(`${dir}verifiers.json`, 'utf8')) as {
      verifiers: { name: string; profile: Record<string, string> }[];
    };
    const names = [
      ...issuers.issuers.map((issuer) => issuer.name),
      ...verifiers.verifiers.flatMap(({ name, profile }) => [
        name,
        profile.display_name!,
        profile.display_name_si!,
        profile.legal_name!,
      ]),
    ];
    expect(names.length).toBeGreaterThan(5);
    expect(names.filter(mixesScripts)).toEqual([]);
    // and the API accepts them as they are
    for (const { profile } of verifiers.verifiers) {
      expect(
        verifierProfileBody.safeParse({
          displayName: profile.display_name,
          displayNameSi: profile.display_name_si,
          legalName: profile.legal_name,
        }).success,
      ).toBe(true);
    }
  });
});

// ---------------------------------------------------------------------------
describe('GET /verifier/staff', () => {
  const list = async (email: string) => get('/verifier/staff', await verifierToken(email));
  const emails = (res: request.Response) =>
    (res.body.staff as { email: string }[]).map((s) => s.email);

  it('an admin sees the verifier staff of the own organisation only', async () => {
    const res = await list(STAFF.agencyAdmin);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(emails(res)).toEqual([STAFF.agencyAdmin, STAFF.agencyOfficer]);
    expect(res.body.staff[1]).toEqual({
      id: expect.any(String),
      email: STAFF.agencyOfficer,
      displayName: 'Lanka Talent Bridge Recruitment (Demo) Officer',
      role: 'verifier_officer',
      isActive: true,
      lastLoginAt: expect.any(String),
      lockedUntil: null,
    });
    expect(JSON.stringify(res.body)).not.toMatch(/scrypt|passwordHash|failedLogin/);
  });

  it("each portal of a dual-role organisation lists its own staff, with that portal's role", async () => {
    const verifier = await list(STAFF.bankAdmin);
    expect(emails(verifier)).toEqual([STAFF.bankAdmin, STAFF.bankVerifierOfficer]);
    expect(verifier.body.staff[0].role).toBe('verifier_admin');
    const issuer = await get('/staff', await t.tokenFor(STAFF.bankAdmin));
    expect(emails(issuer)).toEqual([STAFF.bankAdmin, STAFF.bankOfficer]);
    expect(issuer.body.staff[0].role).toBe('issuer_admin');
  });

  it('shows a lockout only while it lasts', async () => {
    const until = new Date(Date.now() + 600_000);
    await updateStaff(STAFF.shopOfficer, { lockedUntil: until });
    expect((await list(STAFF.shopAdmin)).body.staff[1].lockedUntil).toBe(until.toISOString());
    await updateStaff(STAFF.shopOfficer, { lockedUntil: new Date(Date.now() - 1000) });
    expect((await list(STAFF.shopAdmin)).body.staff[1].lockedUntil).toBeNull();
    await updateStaff(STAFF.shopOfficer, { lockedUntil: null });
  });

  it('an officer gets 403, also one who is an admin of the issuer portal', async () => {
    expect((await list(STAFF.agencyOfficer)).status).toBe(403);
    await updateStaff(STAFF.bankAdmin, { verifierRole: 'verifier_officer' });
    expect((await list(STAFF.bankAdmin)).status).toBe(403);
    await updateStaff(STAFF.bankAdmin, { verifierRole: 'verifier_admin' });
  });

  it('is read-only', async () => {
    const token = await verifierToken(STAFF.agencyAdmin);
    for (const method of ['post', 'put', 'patch', 'delete'] as const) {
      const res = await request(t.app)[method]('/api/v1/verifier/staff').set(bearer(token));
      expect(res.status).toBe(404);
    }
  });
});

// ---------------------------------------------------------------------------
describe('without a database', () => {
  it('a valid token is answered with 503, never accepted', async () => {
    const app = createApp(testConfig({ JWT_SECRET: SECRET }), pino({ level: 'silent' }));
    const token = await craftToken('someone', AGENCY, TOKEN_AUDIENCES.verifier);
    const res = await request(app).get('/api/v1/verifier/profile').set(bearer(token));
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('AUTH_UNAVAILABLE');
  });
});

// ---------------------------------------------------------------------------
describe('the database refuses a role or a profile without the capability', () => {
  it('a verifier role in an organisation that only issues, and the reverse', async () => {
    const add = async (organisationId: string, roles: object) =>
      t.database.db.insert(organisationStaff).values({
        organisationId,
        email: `new@${organisationId}.example`,
        displayName: 'New',
        passwordHash: await hashPassword(PASSWORD),
        ...roles,
      });
    const refused = async (promise: Promise<unknown>) => {
      const error = await promise.then(
        () => null,
        (err: Error) => `${err.message} ${String((err.cause as Error | undefined)?.message)}`,
      );
      expect(error).toContain('does not have the capability');
    };
    await refused(add('employer-a', { verifierRole: 'verifier_officer' }));
    await refused(add(AGENCY, { issuerRole: 'issuer_officer' }));
    await refused(updateStaff(STAFF.agencyAdmin, { issuerRole: 'issuer_admin' }));
  });
});

// ---------------------------------------------------------------------------
describe('verifierRouter guards (the router built directly, with stand-ins)', () => {
  const staff = { id: 'staff-1', organisation: { id: 'agency-a' } } as unknown as VerifierSession;
  const profile = { displayName: 'Lanka Talent Bridge (Demo)' };
  const services = {
    profiles: { get: () => Promise.resolve(profile) },
    db: {},
    keys: {},
    templates: {},
    sessions: {},
    results: {},
  } as never;
  /** `setsVerifier`: what the portal's requireAuth does when it lets a request through. */
  function build(options: { setsVerifier: boolean; services: boolean }) {
    const requireAuth: RequestHandler = (req, _res, next) => {
      if (options.setsVerifier) req.verifier = staff;
      next();
    };
    const auth = {
      requireAuth,
      requireRole: () => ((_req, _res, next) => next()) as RequestHandler,
    } as unknown as VerifierAuthMiddleware;
    const app = express();
    app.use(
      verifierRouter({
        auth,
        now: () => new Date(),
        publicBaseUrl: 'https://univault.example',
        statusRateLimit: { max: 100, windowMinutes: 1 },
        ...(options.services ? (services as object) : {}),
      }),
    );
    app.use(createErrorHandler({ exposeInternalErrors: false }));
    return app;
  }

  it('with every service and a verifier session: the handler runs (both guards pass)', async () => {
    const res = await request(build({ setsVerifier: true, services: true })).get('/profile');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ profile });
  });

  it('without its services (no database): 503 SERVICE_UNAVAILABLE, before anything else', async () => {
    for (const setsVerifier of [true, false]) {
      const res = await request(build({ setsVerifier, services: false })).get('/profile');
      expect(res.status).toBe(503);
      expect(res.body.error.code).toBe('SERVICE_UNAVAILABLE');
    }
  });

  it('a session that is not a verifier session never reaches a handler: 401', async () => {
    // the real requireAuth refuses first (401); this guard keeps a handler from running should it ever let one through
    const res = await request(build({ setsVerifier: false, services: true })).get('/profile');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
  });
});
