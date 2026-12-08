/**
 * End-to-end KYC and age verification WITHOUT A PHONE (docs/testing/e2e/kyc-age-e2e-test-plan.md §7, the automated companion of the
 * manual cases E2E-KYC-02, -03, -05, -06 and E2E-AGE-01, -02, -03). Real backend (throwaway, port 4101), real portal, and the same
 * PROGRAMMATIC WALLET as the Employment spec:
 *
 *   - scripts/evidence/wallet-client.mjs receives NEW KYC credentials of UniVault Demo Bank through the real OpenID4VCI endpoints:
 *     synthetic seed customers' claims with a date of birth RELATIVE TO TODAY (an adult of 30, a minor of 16; never a fixed date,
 *     so the test does not age), a matching generated NIC number and customer number, and an own generated holder key. The server
 *     derives age_over_18 (Decision 005): the minor's credential carries false because the issuer computed it, not the test;
 *   - scripts/evidence/verifier-wallet.mjs reads the request named by the QR code ON SCREEN, checks the signed request object as the
 *     wallet does, then answers with ONE crypto-core createPresentation() (Decision 065) or declines.
 *
 * Staff: UniVault Demo Bank's verifier officer (KYC verification v2: five required, nationality optional, status at most 60 s old)
 * and Ceylon Mobile House's officer (Age verification v1: age_over_18 only, expected true). No camera, no real data.
 * E2E-AGE-03 ("no matching credential") is a wallet-side screen; here the matching rule's server-side twin is asserted instead: a
 * presentation of another credential type is rejected with wrong_vct.
 */
import { fileURLToPath } from 'node:url';
import { expect, test, type Page, type Response } from '@playwright/test';
import jsQR from 'jsqr';
import { PNG } from 'pngjs';
import { createTestClient } from '../../scripts/evidence/wallet-client.mjs';
import {
  decline,
  loadRequest,
  present,
  type CheckedRequest,
} from '../../scripts/evidence/verifier-wallet.mjs';
import type { HeldCredential } from '../../scripts/evidence/wallet-client.mjs';

const PASSWORD = process.env.UNIVAULT_E2E_PASSWORD ?? '';
const ORIGIN = 'http://localhost:4101';
const API = `${ORIGIN}/api/v1`;
const QR_ALT = 'QR code to scan with the UniVault wallet';
const BANK_VERIFIER = 'verifier-officer@bank-a.example';
const SHOP_VERIFIER = 'officer@ceylon-mobile.example';
const KYC_VCT = 'urn:univault:vct:KYCCredential:1';
const EMPLOYMENT_VCT = 'urn:univault:vct:EmploymentCredential:1';
const CHECK_IDS = [
  'issuer_signature',
  'credential_integrity',
  'holder_binding',
  'revocation_status',
  'policy',
];

/** kyc-verification v2 (docs/verification/templates.md §2.2.1): in the template's order. */
const KYC_REQUIRED = [
  'full_name',
  'id_document_type',
  'id_document_number',
  'date_of_birth',
  'permanent_address',
];
const KYC_ASKED = [
  'full_name',
  'id_document_type',
  'id_document_number',
  'date_of_birth',
  'nationality',
  'permanent_address',
];
const KYC_LABELS = [
  'Full name',
  'ID document type',
  'ID document number',
  'Date of birth',
  'Nationality',
  'Permanent address',
];
/** Claims of the KYC credential that no KYC v2 request asks for: their labels must not appear on the result page. */
const KYC_NOT_ASKED = [
  'Over 18',
  'Mobile number',
  'Email',
  'Occupation',
  'Employer',
  'Residential address',
  'Proof of residential address',
  'ID document expiry date',
  'Public position held',
];
/** Every KYC claim except age_over_18: none may reach an age verifier (labels on the page, names in the API). */
const AGE_NOT_ASKED_LABELS = ['Date of birth', 'Full name', 'ID document number', 'Nationality'];
const AGE_NOT_ASKED_NAMES = [
  'date_of_birth',
  'full_name',
  'id_document_type',
  'id_document_number',
  'nationality',
  'permanent_address',
  'mobile_number',
];

// --- Synthetic holders, relative to today ---------------------------------------------------------

const pad = (n: number, width = 2) => String(n).padStart(width, '0');
const isoDate = (d: Date) => d.toISOString().slice(0, 10);
/**
 * A date of birth `years` (+ 100 days) before today, in UTC: far from any birthday, so the age the issuer computes is
 * exactly `years` whatever the day of the run.
 */
function bornYearsAgo(years: number): string {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCFullYear(d.getUTCFullYear() - years);
  d.setUTCDate(d.getUTCDate() - 100);
  return isoDate(d);
}
/** A format-valid new-style NIC (YYYY + day of the year + 5 digits) for a date of birth; synthetic, not authentic. */
function nicFor(dateOfBirth: string): string {
  const born = new Date(`${dateOfBirth}T00:00:00Z`);
  const day = Math.floor((born.getTime() - Date.UTC(born.getUTCFullYear(), 0, 1)) / 86_400_000) + 1;
  return `${born.getUTCFullYear()}${pad(day, 3)}${pad(Math.floor(Math.random() * 100_000), 5)}`;
}
const ADULT_DOB = bornYearsAgo(30);
const MINOR_DOB = bornYearsAgo(16);

const customersFile = fileURLToPath(
  new URL('../../backend/seed-data/customers.json', import.meta.url),
);
const bankClient = (seedRecordId: string, prefix: string) =>
  createTestClient({
    origin: ORIGIN,
    password: PASSWORD,
    seedFile: customersFile,
    issuerId: 'bank-a',
    domain: 'bank-a.example',
    credentialType: 'KYCCredential',
    seedRecordId,
    prefix,
  });
/** The adult: seed customer KYC-REC-0004's other claims. */
const adult = bankClient('KYC-REC-0004', 'E2EKA');
/** The minor: seed customer KYC-REC-0011's other claims (a seeded under-18 customer). */
const minor = bankClient('KYC-REC-0011', 'E2EKM');
/** For E2E-AGE-03: an Employment credential of Serendib Trading (not a KYC credential). */
const employer = createTestClient({
  origin: ORIGIN,
  password: PASSWORD,
  seedFile: fileURLToPath(new URL('../../backend/seed-data/employees.json', import.meta.url)),
  prefix: 'E2EKE',
});

test.beforeAll(() => {
  expect(PASSWORD, 'playwright.config.ts sets UNIVAULT_E2E_PASSWORD').not.toBe('');
});

/** Bank A's officer issues a KYC credential, the programmatic wallet collects it. */
async function kycCredential(client: typeof adult, dateOfBirth: string) {
  const officer = await client.loginAs('officer');
  const overrides = { date_of_birth: dateOfBirth, id_document_number: nicFor(dateOfBirth) };
  const held = await client.collect(await client.pending(officer, overrides), officer);
  return { held, ...overrides };
}

const decodePart = (part: string) =>
  JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as unknown;
/** What the ISSUER signed (the test reads its own credential, as a wallet's detail screen does): payload and disclosures. */
function issued(held: HeldCredential) {
  const [jwt, ...disclosures] = held.credential.split('~').filter(Boolean);
  const payload = decodePart(jwt!.split('.')[1]!) as { exp: number; vct: string };
  const claims = Object.fromEntries(
    disclosures.map((d) => {
      const [, name, value] = decodePart(d) as [string, string, unknown];
      return [name, value];
    }),
  );
  return { payload, claims };
}

// --- Portal ----------------------------------------------------------------------------------------

/** Signs in, starts a verification with `templateId`, reads the QR code on screen; returns the session id and the request_uri. */
async function startVerification(
  page: Page,
  { email, templateId, templates }: { email: string; templateId: string; templates: number },
) {
  await page.goto('/verify');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('radio')).toHaveCount(templates);
  await page.locator(`label[for="template-${templateId}"]`).click();
  await expect(page.locator(`#template-${templateId}`)).toBeChecked();
  const created = page.waitForResponse(
    (res: Response) =>
      res.request().method() === 'POST' && res.url() === `${API}/verifier/sessions`,
  );
  await page.getByRole('button', { name: 'Start verification' }).click();
  const body = (await (await created).json()) as {
    sessionId: string;
    qrContent: string;
    templateId: string;
  };
  expect(body.templateId).toBe(templateId);
  await expect(page.getByText('Waiting for the holder…').first()).toBeVisible();

  const png = PNG.sync.read(await page.getByRole('img', { name: QR_ALT }).screenshot());
  const scanned = jsQR(new Uint8ClampedArray(png.data), png.width, png.height);
  expect(scanned, 'the QR code on screen decodes').not.toBeNull();
  expect(scanned!.data, 'the QR code is the one the backend created').toBe(body.qrContent);
  test
    .info()
    .annotations.push({ type: 'session reference', description: body.sessionId.slice(0, 8) });
  return {
    sessionId: body.sessionId,
    requestUri: new URL(scanned!.data).searchParams.get('request_uri')!,
  };
}

/** The wallet opens the request: checked, then the portal shows it was opened. */
async function openRequest(page: Page, requestUri: string): Promise<CheckedRequest> {
  const loaded = await loadRequest(requestUri, ORIGIN);
  expect(loaded.status).toBe(200);
  await expect(page.getByText("Opened on the holder's phone").first()).toBeVisible();
  return loaded.request!;
}

interface ResultApi {
  outcome: string;
  reasonCode: string | null;
  credentialType: string | null;
  checks: {
    id: string;
    status: string;
    reasonCode: string | null;
    subChecks: { id: string; status: string; reasonCode: string | null }[];
  }[];
  disclosedClaims: Record<string, unknown> | null;
  template: { id: string; version: number };
  status: {
    result: string;
    source: string | null;
    ageSeconds: number | null;
    maxAgeSeconds: number;
  } | null;
}

/** View result from the live screen; returns the result API's response (as text and parsed) that the page called. */
async function openResult(page: Page, sessionId: string, liveHeading: string) {
  await expect(page.getByRole('heading', { level: 3, name: liveHeading })).toBeVisible();
  await expect(page.getByRole('img', { name: QR_ALT })).toHaveCount(0);
  const resultApi = page.waitForResponse(
    (res: Response) =>
      res.request().method() === 'GET' &&
      res.url() === `${API}/verifier/sessions/${sessionId}/result`,
  );
  await page.getByRole('link', { name: 'View result' }).click();
  await expect(page).toHaveURL(new RegExp(`/sessions/${sessionId}/result$`));
  const text = await (await resultApi).text();
  return { text, api: JSON.parse(text) as ResultApi };
}

const attributes = (page: Page) =>
  page.getByRole('table', { name: 'Details shared by the holder' });
const valueOf = (page: Page, label: string) =>
  attributes(page)
    .getByRole('row', { name: new RegExp(`^${label}`) })
    .getByRole('cell');

/** Accepted, five passed (page and API), and the status evidence with this limit. */
async function expectAccepted(page: Page, api: ResultApi, maxAgeSeconds: number) {
  await expect(page.getByRole('heading', { level: 2, name: 'Accepted' })).toBeVisible();
  await expect(page.locator('[data-check]')).toHaveCount(5);
  await expect(page.locator('[data-check-status="passed"]')).toHaveCount(5);
  await expect(page.getByRole('heading', { level: 2, name: 'What failed' })).toHaveCount(0);
  await expect(page.locator(`[data-status-limit="${maxAgeSeconds}"]`)).toHaveText(
    `Must be no older than ${maxAgeSeconds} seconds.`,
  );
  expect(api.outcome).toBe('accepted');
  expect(api.reasonCode).toBeNull();
  expect(api.checks.map((c) => [c.id, c.status])).toEqual(CHECK_IDS.map((id) => [id, 'passed']));
  expect(api.status).toMatchObject({ result: 'active', maxAgeSeconds });
  expect(api.status!.ageSeconds!).toBeLessThanOrEqual(maxAgeSeconds);
}

/** Rejected by the policy check with `reason` (sub-check `subCheck`); the other four passed; no claim on the page or in the API. */
async function expectPolicyRejection(
  page: Page,
  api: ResultApi,
  reason: string,
  subCheck: string,
  words: string,
) {
  await expect(page.getByRole('heading', { level: 2, name: 'Rejected' })).toBeVisible();
  await expect(page.getByTestId('what-failed')).toHaveText(`Request policy: ${words}`);
  await expect(page.locator('[data-check="policy"]')).toHaveAttribute(
    'data-check-status',
    'failed',
  );
  await expect(page.locator('[data-check-status="passed"]')).toHaveCount(4);
  await expect(
    page.getByText('Details are not shown because the verification was rejected.'),
  ).toBeVisible();
  await expect(attributes(page)).toHaveCount(0);
  expect(api.outcome).toBe('rejected');
  expect(api.reasonCode).toBe(reason);
  expect(api.checks.map((c) => [c.id, c.status])).toEqual([
    ...CHECK_IDS.slice(0, 4).map((id) => [id, 'passed']),
    ['policy', 'failed'],
  ]);
  const policy = api.checks.find((c) => c.id === 'policy')!;
  expect(policy.reasonCode).toBe(reason);
  expect(policy.subChecks.find((s) => s.status === 'failed')).toEqual({
    id: subCheck,
    status: 'failed',
    reasonCode: reason,
  });
  expect(api.disclosedClaims).toBeNull();
}

// --- KYC verification v2 (UniVault Demo Bank) ------------------------------------------------------

/** The KYC v2 request as the wallet sees it: purpose, the six claims, the two claim sets (nationality on / off). */
function expectKycRequest(request: CheckedRequest) {
  expect(request.client_id).toBe(`verifier_attestation:${API}/verifiers/bank-a`);
  expect(request.univault_purpose).toEqual({ template_id: 'kyc-verification', version: 2 });
  const query = request.dcql_query.credentials[0]!;
  expect(query.id).toBe('kyc-verification');
  // Point 1 of 4 ("only approved attributes"): what the wallet is asked for = what the consent lists
  expect(query.claims?.map((c) => c.path[0])).toEqual(KYC_ASKED);
  expect(query.claim_sets).toHaveLength(2);
}

const startKyc = (page: Page) =>
  startVerification(page, { email: BANK_VERIFIER, templateId: 'kyc-verification', templates: 3 });

test('E2E-KYC-02 KYC v2 with the nationality left OFF: accepted, "Not shared (optional)", only the five required claims; E2E-KYC-06 status checked against the 60 s KYC limit', async ({
  page,
}) => {
  const { held, date_of_birth, id_document_number } = await kycCredential(adult, ADULT_DOB);
  const { sessionId, requestUri } = await startKyc(page);
  const request = await openRequest(page, requestUri);
  expectKycRequest(request);

  // The wallet's default: optional claims OFF (Decision 047). Exactly the five required ones leave the phone
  const answer = await present(request, held, KYC_REQUIRED);
  expect(answer.status).toBe(200);
  expect(answer.body).toEqual({ univault_outcome: 'accepted' });
  expect(answer.disclosed.sort()).toEqual([...KYC_REQUIRED].sort());

  const { api } = await openResult(page, sessionId, 'Verification successful');
  // E2E-KYC-06: the revocation check's evidence names the template's own limit (Decision 060), not the platform's 300 s
  await expectAccepted(page, api, 60);
  expect(api.template).toMatchObject({ id: 'kyc-verification', version: 2 });
  expect(api.credentialType).toBe(KYC_VCT);

  // Point 3 of 4: six rows (the template's), nationality "Not shared (optional)", the issued values in the others
  await expect(attributes(page).locator('tbody tr')).toHaveCount(6);
  await expect(attributes(page).locator('tbody th')).toHaveText(KYC_LABELS);
  await expect(valueOf(page, 'Nationality')).toHaveText('Not shared (optional)');
  await expect(valueOf(page, 'Full name')).toHaveText(adult.claims.full_name!);
  await expect(valueOf(page, 'Date of birth')).toHaveText(date_of_birth);
  await expect(valueOf(page, 'ID document number')).toHaveText(id_document_number);
  for (const label of KYC_NOT_ASKED)
    await expect(page.getByText(label, { exact: true })).toHaveCount(0);

  // Point 4 of 4: the result API has the five, no nationality, nothing else
  expect(Object.keys(api.disclosedClaims ?? {}).sort()).toEqual([...KYC_REQUIRED].sort());
});

test('E2E-KYC-03 KYC v2 with the nationality ON: accepted with the nationality, exactly the six asked-for claims', async ({
  page,
}) => {
  const { held } = await kycCredential(adult, ADULT_DOB);
  const { sessionId, requestUri } = await startKyc(page);
  const request = await openRequest(page, requestUri);
  expectKycRequest(request);

  const answer = await present(request, held, KYC_ASKED);
  expect(answer.status).toBe(200);
  expect(answer.body).toEqual({ univault_outcome: 'accepted' });
  expect(answer.disclosed.sort()).toEqual([...KYC_ASKED].sort());

  const { api } = await openResult(page, sessionId, 'Verification successful');
  await expectAccepted(page, api, 60);
  await expect(attributes(page).locator('tbody tr')).toHaveCount(6);
  await expect(attributes(page).locator('tbody th')).toHaveText(KYC_LABELS);
  await expect(valueOf(page, 'Nationality')).toHaveText(adult.claims.nationality!);
  await expect(page.getByText('Not shared (optional)')).toHaveCount(0);
  for (const label of KYC_NOT_ASKED)
    await expect(page.getByText(label, { exact: true })).toHaveCount(0);
  expect(Object.keys(api.disclosedClaims ?? {}).sort()).toEqual([...KYC_ASKED].sort());
  expect(api.disclosedClaims!.nationality).toBe(adult.claims.nationality);
});

test('E2E-KYC-05 the holder declines a KYC request: declined on both sides, nothing shared, no result', async ({
  page,
  request: http,
}) => {
  const { sessionId, requestUri } = await startKyc(page);
  const request = await openRequest(page, requestUri);
  expectKycRequest(request);

  const answer = await decline(request);
  expect(answer.status).toBe(200);
  expect(answer.body).toEqual({});

  const heading = page.getByRole('heading', { level: 3, name: 'The holder declined to share' });
  await expect(heading).toBeVisible();
  await expect(heading).toBeFocused();
  await expect(page.getByRole('link', { name: 'View result' })).toHaveCount(0);

  const login = await http.post(`${API}/auth/login`, {
    data: { email: BANK_VERIFIER, password: PASSWORD, portal: 'verifier' },
  });
  const { accessToken } = (await login.json()) as { accessToken: string };
  const result = await http.get(`${API}/verifier/sessions/${sessionId}/result`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  expect(result.status()).toBe(409);
  expect((await loadRequest(requestUri, ORIGIN)).status).toBe(404);
});

// --- Age verification v1 (Ceylon Mobile House) -----------------------------------------------------

const startAge = (page: Page) =>
  startVerification(page, { email: SHOP_VERIFIER, templateId: 'age-verification', templates: 1 });

/** The age request as the wallet sees it: purpose, and age_over_18 alone (no date of birth, no claim sets). */
function expectAgeRequest(request: CheckedRequest) {
  expect(request.client_id).toBe(`verifier_attestation:${API}/verifiers/phone-shop-a`);
  expect(request.univault_purpose).toEqual({ template_id: 'age-verification', version: 1 });
  const query = request.dcql_query.credentials[0]!;
  expect(query.id).toBe('age-verification');
  expect(query.claims?.map((c) => c.path)).toEqual([['age_over_18']]);
  expect(query.claim_sets).toBeUndefined();
}

test('E2E-AGE-01 age verification with the adult credential: ONLY age_over_18 (true) leaves the phone; accepted; no date of birth anywhere', async ({
  page,
}) => {
  const { held, date_of_birth, id_document_number } = await kycCredential(adult, ADULT_DOB);
  expect(issued(held).claims.age_over_18, 'the issuer computed true for an adult').toBe(true);
  const { sessionId, requestUri } = await startAge(page);
  const request = await openRequest(page, requestUri);
  expectAgeRequest(request);

  const answer = await present(request, held, ['age_over_18']);
  expect(answer.status).toBe(200);
  expect(answer.body).toEqual({ univault_outcome: 'accepted' });
  // Point 1 (what left the phone): one disclosure, age_over_18; the date of birth stays in the wallet
  expect(answer.disclosed).toEqual(['age_over_18']);

  const { api, text } = await openResult(page, sessionId, 'Verification successful');
  await expectAccepted(page, api, 300); // no template limit: the platform's STATUS_MAX_AGE_SECONDS
  expect(api.template).toMatchObject({ id: 'age-verification', version: 1 });

  // Point 3: one row, Over 18 = Yes; no other KYC label
  await expect(attributes(page).locator('tbody tr')).toHaveCount(1);
  await expect(attributes(page).locator('tbody th')).toHaveText(['Over 18']);
  await expect(valueOf(page, 'Over 18')).toHaveText('Yes');
  for (const label of AGE_NOT_ASKED_LABELS)
    await expect(page.getByText(label, { exact: true })).toHaveCount(0);
  await expect(page.getByText(date_of_birth)).toHaveCount(0);

  // Point 4: the API's claims are exactly { age_over_18: true }; no other claim name or value in the whole response
  expect(api.disclosedClaims).toEqual({ age_over_18: true });
  for (const name of AGE_NOT_ASKED_NAMES) expect(text).not.toContain(`"${name}"`);
  expect(text).not.toContain(date_of_birth);
  expect(text).not.toContain(id_document_number);
});

test('E2E-AGE-02 age verification with the under-18 credential: age_over_18 = false is shared; rejected claim_value_not_accepted; the holder is told "rejected"', async ({
  page,
}) => {
  // The minor's credential is issued through the API (the portal also allows it, with an 18th-birthday warning)
  const { held, date_of_birth } = await kycCredential(minor, MINOR_DOB);
  const signed = issued(held);
  expect(signed.claims.age_over_18, 'the issuer computed false for a minor').toBe(false);
  // Decision 005: a minor's credential ends on the 18th birthday (midnight UTC), so false never outlives the birthday
  const [y, m, d] = date_of_birth.split('-').map(Number) as [number, number, number];
  expect(signed.payload.exp * 1000).toBe(Date.UTC(y + 18, m - 1, d));

  const { sessionId, requestUri } = await startAge(page);
  const request = await openRequest(page, requestUri);
  expectAgeRequest(request);

  const answer = await present(request, held, ['age_over_18']);
  expect(answer.status).toBe(200);
  // The holder's wallet shows "Not accepted by Ceylon Mobile House (Demo)": the outcome only, never why (Decision 049)
  expect(answer.body).toEqual({ univault_outcome: 'rejected' });
  expect(answer.disclosed).toEqual(['age_over_18']);

  const { api, text } = await openResult(page, sessionId, 'Verification failed');
  await expectPolicyRejection(
    page,
    api,
    'claim_value_not_accepted',
    'claim_values',
    'A shared detail does not have the value this check requires.',
  );
  expect(api.credentialType).toBe(KYC_VCT);
  // The value is not kept for a rejected result (Decision 043), and no other claim is there
  for (const name of AGE_NOT_ASKED_NAMES) expect(text).not.toContain(`"${name}"`);
  expect(text).not.toContain(date_of_birth);
});

test('E2E-AGE-03 a credential of the wrong type (Employment) answers an age request: rejected wrong_vct (the server twin of the wallet\'s "no matching credential")', async ({
  page,
}) => {
  const officer = await employer.loginAs('officer');
  const held = await employer.collect(await employer.pending(officer), officer);
  expect(issued(held).payload.vct).toBe(EMPLOYMENT_VCT);

  const { sessionId, requestUri } = await startAge(page);
  const request = await openRequest(page, requestUri);
  expectAgeRequest(request);

  // The UniVault wallet would not offer it (no match: Decline only); a wallet that sends it anyway is refused
  const answer = await present(request, held, ['full_name']);
  expect(answer.status).toBe(200);
  expect(answer.body).toEqual({ univault_outcome: 'rejected' });

  const { api } = await openResult(page, sessionId, 'Verification failed');
  await expectPolicyRejection(
    page,
    api,
    'wrong_vct',
    'credential_type',
    'This is not the type of credential this check asks for.',
  );
  expect(api.credentialType).toBe(EMPLOYMENT_VCT);
});
