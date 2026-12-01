/**
 * New verification against the real backend: the QR code ON SCREEN (a screenshot, decoded with jsQR) names a request
 * that a wallet can fetch; the portal sees it; a new QR code and a cancellation end the old request.
 */
import { expect, test, type Page } from '@playwright/test';
import jsQR from 'jsqr';
import { PNG } from 'pngjs';

const PASSWORD = process.env.UNIVAULT_E2E_PASSWORD ?? '';
const BACKEND = 'http://localhost:4101';
const QR_ALT = 'QR code to scan with the UniVault wallet';

async function scan(page: Page): Promise<URL> {
  const png = PNG.sync.read(await page.getByRole('img', { name: QR_ALT }).screenshot());
  const result = jsQR(new Uint8ClampedArray(png.data), png.width, png.height);
  expect(result, 'the QR code on screen decodes').not.toBeNull();
  return new URL(result!.data);
}

test('an officer starts a verification; the wallet side fetches the request; new QR code; cancel', async ({
  page,
  request,
}) => {
  await page.goto('/verify');
  await page.getByLabel('Email address').fill('officer@ceylon-mobile.example');
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  // the phone shop has the age template only
  await expect(page.getByRole('radio')).toHaveCount(1);
  await page.getByText('Age verification (18+)').click();
  await page.getByRole('button', { name: 'Start verification' }).click();
  await expect(page.getByText('Waiting for the holder…').first()).toBeVisible();

  const first = await scan(page);
  expect(first.protocol).toBe('openid4vp:');
  expect([...first.searchParams.keys()]).toEqual(['client_id', 'request_uri']);
  expect(first.searchParams.get('client_id')).toBe(
    `verifier_attestation:${BACKEND}/api/v1/verifiers/phone-shop-a`,
  );
  const firstUri = first.searchParams.get('request_uri')!;
  expect(firstUri).toMatch(
    new RegExp(`^${BACKEND}/api/v1/verifications/[A-Za-z0-9_-]{43}/request$`),
  );

  const fetched = await request.get(firstUri);
  expect(fetched.status()).toBe(200);
  expect(fetched.headers()['content-type']).toBe('application/oauth-authz-req+jwt');
  const payload = JSON.parse(
    Buffer.from((await fetched.text()).split('.')[1]!, 'base64url').toString(),
  ) as { client_id: string; dcql_query: { credentials: { claims: unknown }[] } };
  expect(payload.client_id).toBe(first.searchParams.get('client_id'));
  expect(payload.dcql_query.credentials[0]!.claims).toEqual([{ path: ['age_over_18'] }]);
  await expect(page.getByText("Opened on the holder's phone").first()).toBeVisible();

  await page.getByRole('button', { name: 'New QR code' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'New QR code' }).click();
  await expect(page.getByText('Waiting for the holder…').first()).toBeVisible();
  const secondUri = (await scan(page)).searchParams.get('request_uri')!;
  expect(secondUri).not.toBe(firstUri);
  expect((await request.get(firstUri)).status()).toBe(404);

  await page.getByRole('button', { name: 'Show full screen' }).click();
  await expect(page.getByRole('dialog').getByRole('img', { name: QR_ALT })).toBeVisible();
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Cancel verification' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel verification' }).click();
  await expect(page.getByText('Verification cancelled').first()).toBeVisible();
  await expect(page.getByRole('img', { name: QR_ALT })).toHaveCount(0);
  expect((await request.get(secondUri)).status()).toBe(404);
});
