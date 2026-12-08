/**
 * End-to-end Employment verification WITHOUT A PHONE (docs/testing/e2e/employment-e2e-test-plan.md, the automated companion of the manual cases
 * E2E-EMP-01, -03 and -06). Real backend (throwaway, port 4101), real portal, and a PROGRAMMATIC WALLET:
 *
 *   - scripts/evidence/wallet-client.mjs receives a NEW Employment credential of Serendib Trading through the real OpenID4VCI endpoints
 *     (synthetic seed employee, own generated holder key);
 *   - scripts/evidence/verifier-wallet.mjs reads the request named by the QR code ON SCREEN (a screenshot, decoded with jsQR), checks the
 *     signed request object as the wallet does (platform attestation, verifier signature, client_id, response_uri, nonce, exp), then
 *     answers with ONE crypto-core createPresentation() (Decision 065) or declines.
 *
 * Staff: the officer of Lanka Talent Bridge (verified; Employment verification is its only template). No camera, no real data.
 * Requests live 30 s in this suite (playwright.config.ts), so E2E-EMP-06 can watch one expire.
 */
import { fileURLToPath } from 'node:url';
import { expect, test, type Page, type Response } from '@playwright/test';
import jsQR from 'jsqr';
import { PNG } from 'pngjs';
import { createTestClient } from '../../scripts/evidence/wallet-client.mjs';
import { decline, loadRequest, present } from '../../scripts/evidence/verifier-wallet.mjs';

const PASSWORD = process.env.UNIVAULT_E2E_PASSWORD ?? '';
const ORIGIN = 'http://localhost:4101';
const API = `${ORIGIN}/api/v1`;
const OFFICER = 'officer@lanka-talent-bridge.example';
const QR_ALT = 'QR code to scan with the UniVault wallet';
/** As playwright.config.ts (SESSION_TTL_SECONDS). */
const SESSION_TTL_MS = 30_000;
/** employment-verification v1: all three required, none optional (docs/verification/templates.md §2.1). */
const REQUIRED = ['full_name', 'employee_id', 'designation'];
const LABELS = ['Full name', 'Employee ID', 'Designation'];
/** Claims of the credential that must NOT reach the verifier (their labels must not appear on the result page). */
const NOT_ASKED = [
  'Department',
  'NIC number',
  'Employment type',
  'Date of joining',
  'Work location',
  'Work phone',
];

const client = createTestClient({
  origin: ORIGIN,
  password: PASSWORD,
  seedFile: fileURLToPath(new URL('../../backend/seed-data/employees.json', import.meta.url)),
  prefix: 'E2E',
});

test.beforeAll(() => {
  expect(PASSWORD, 'playwright.config.ts sets UNIVAULT_E2E_PASSWORD').not.toBe('');
});

/** A new Employment credential in the programmatic wallet (Serendib Trading's officer issues, the wallet collects). */
async function freshCredential() {
  const officer = await client.loginAs('officer');
  return client.collect(await client.pending(officer), officer);
}

/** Signs in as the agency's officer and starts an Employment verification; returns the session id and the QR's request_uri. */
async function startVerification(page: Page) {
  await page.goto('/verify');
  await page.getByLabel('Email address').fill(OFFICER);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('radio')).toHaveCount(1);
  await page.locator('label[for="template-employment-verification"]').click();
  await expect(page.getByRole('radio')).toBeChecked();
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
  expect(body.templateId).toBe('employment-verification');
  await expect(page.getByText('Waiting for the holder…').first()).toBeVisible();

  // The wallet's camera: the QR code as drawn on screen
  const png = PNG.sync.read(await page.getByRole('img', { name: QR_ALT }).screenshot());
  const scanned = jsQR(new Uint8ClampedArray(png.data), png.width, png.height);
  expect(scanned, 'the QR code on screen decodes').not.toBeNull();
  expect(scanned!.data, 'the QR code is the one the backend created').toBe(body.qrContent);
  const qr = new URL(scanned!.data);
  expect(qr.protocol).toBe('openid4vp:');
  expect(qr.searchParams.get('client_id')).toBe(`verifier_attestation:${API}/verifiers/agency-a`);
  test
    .info()
    .annotations.push({ type: 'session reference', description: body.sessionId.slice(0, 8) });
  return { sessionId: body.sessionId, requestUri: qr.searchParams.get('request_uri')! };
}

test('E2E-EMP-01 happy path: portal → QR → wallet checks the request → presentation (required claims only) → "Verification successful" → result page and API', async ({
  page,
}) => {
  const held = await freshCredential();
  const { sessionId, requestUri } = await startVerification(page);

  // Wallet: identity and purpose come from the SIGNED request object (verified before anything is used)
  const loaded = await loadRequest(requestUri, ORIGIN);
  expect(loaded.status).toBe(200);
  const request = loaded.request!;
  expect(request.client_id).toBe(`verifier_attestation:${API}/verifiers/agency-a`);
  expect(request.univault_purpose).toEqual({ template_id: 'employment-verification', version: 1 });
  const query = request.dcql_query.credentials[0]!;
  expect(query.id).toBe('employment-verification');
  // Point 1 of 4 ("only approved attributes"): what the wallet is asked for = what the consent lists
  expect(query.claims?.map((c) => c.path[0])).toEqual(REQUIRED);
  await expect(page.getByText("Opened on the holder's phone").first()).toBeVisible();

  // Wallet: presentation with exactly the required claims, nothing more
  const answer = await present(request, held, REQUIRED);
  expect(answer.status).toBe(200);
  expect(answer.body).toEqual({ univault_outcome: 'accepted' });
  expect(answer.disclosed.sort()).toEqual([...REQUIRED].sort());

  // Portal live screen
  const heading = page.getByRole('heading', { level: 3, name: 'Verification successful' });
  await expect(heading).toBeVisible();
  await expect(page.getByRole('img', { name: QR_ALT })).toHaveCount(0);

  // Result page, and the result API the page calls
  const resultApi = page.waitForResponse(
    (res: Response) =>
      res.request().method() === 'GET' &&
      res.url() === `${API}/verifier/sessions/${sessionId}/result`,
  );
  await page.getByRole('link', { name: 'View result' }).click();
  await expect(page).toHaveURL(new RegExp(`/sessions/${sessionId}/result$`));
  await expect(page.getByRole('heading', { level: 2, name: 'Accepted' })).toBeVisible();
  const checks = page.getByRole('list', { name: 'Checks' }).locator('[data-check]');
  await expect(checks).toHaveCount(5);
  await expect(page.locator('[data-check-status="passed"]')).toHaveCount(5);
  await expect(page.getByRole('heading', { level: 2, name: 'What failed' })).toHaveCount(0);

  // Point 3 of 4: the portal's attributes table has exactly the three, with the issued values
  const table = page.getByRole('table', { name: 'Details shared by the holder' });
  await expect(table.locator('tbody tr')).toHaveCount(3);
  await expect(table.locator('tbody th')).toHaveText(LABELS);
  const value = (label: string) =>
    table.getByRole('row', { name: new RegExp(`^${label}`) }).getByRole('cell');
  await expect(value('Full name')).toHaveText(client.claims.full_name!);
  await expect(value('Employee ID')).toHaveText(/^E2E-\d+$/);
  await expect(value('Designation')).toHaveText(client.claims.designation!);
  await expect(page.getByText('Not shared (optional)')).toHaveCount(0);
  for (const label of NOT_ASKED)
    await expect(page.getByText(label, { exact: true })).toHaveCount(0);

  // Point 4 of 4: the result API response has no other claim
  const api = (await (await resultApi).json()) as {
    outcome: string;
    checks: { id: string; status: string }[];
    disclosedClaims: Record<string, unknown> | null;
    template: { id: string; version: number };
    status: { result: string } | null;
  };
  expect(api.outcome).toBe('accepted');
  expect(api.template).toMatchObject({ id: 'employment-verification', version: 1 });
  expect(api.checks.map((c) => [c.id, c.status])).toEqual([
    ['issuer_signature', 'passed'],
    ['credential_integrity', 'passed'],
    ['holder_binding', 'passed'],
    ['revocation_status', 'passed'],
    ['policy', 'passed'],
  ]);
  expect(Object.keys(api.disclosedClaims ?? {}).sort()).toEqual([...REQUIRED].sort());
  expect(api.status?.result).toBe('active');
});

test('E2E-EMP-03 the holder declines: nothing is shared, the portal shows "The holder declined to share", no result', async ({
  page,
  request: http,
}) => {
  const { sessionId, requestUri } = await startVerification(page);
  const loaded = await loadRequest(requestUri, ORIGIN);
  expect(loaded.status).toBe(200);
  await expect(page.getByText("Opened on the holder's phone").first()).toBeVisible();

  const answer = await decline(loaded.request!);
  expect(answer.status).toBe(200);
  expect(answer.body).toEqual({});

  const heading = page.getByRole('heading', { level: 3, name: 'The holder declined to share' });
  await expect(heading).toBeVisible();
  await expect(heading).toBeFocused();
  await expect(page.getByRole('link', { name: 'View result' })).toHaveCount(0);

  // No result exists for a declined session (409), and the request cannot be answered again
  const login = await http.post(`${API}/auth/login`, {
    data: { email: OFFICER, password: PASSWORD, portal: 'verifier' },
  });
  const { accessToken } = (await login.json()) as { accessToken: string };
  const result = await http.get(`${API}/verifier/sessions/${sessionId}/result`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  expect(result.status()).toBe(409);
  expect((await loadRequest(requestUri, ORIGIN)).status).toBe(404);
});

test('E2E-EMP-06 the request expires before it is scanned: the wallet gets nothing, the portal shows "This request expired"', async ({
  page,
}) => {
  test.setTimeout(SESSION_TTL_MS + 60_000);
  const { requestUri } = await startVerification(page);

  // Nobody scans; the portal's live screen turns to expired by itself (lazy expiry through its status polling)
  const heading = page.getByRole('heading', { level: 3, name: 'This request expired' });
  await expect(heading).toBeVisible({ timeout: SESSION_TTL_MS + 20_000 });
  await expect(page.getByRole('img', { name: QR_ALT })).toHaveCount(0);

  // A wallet that scans now: the request_uri is refused (the same 404 as unknown, cancelled or used)
  expect((await loadRequest(requestUri, ORIGIN)).status).toBe(404);
});
