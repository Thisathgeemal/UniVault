/**
 * The administrators' pages against the real backend: an admin rotates the bank's signing key and the public key set then
 * has both keys; the staff list; an officer can open neither page.
 */
import { expect, test, type Page } from '@playwright/test';

const PASSWORD = process.env.UNIVAULT_E2E_PASSWORD ?? '';
const API = process.env.E2E_API_BASE_URL ?? 'http://localhost:4100/api/v1';

// Choosing Sinhala in Settings saves it to the staff profile (Decision 094): the specs that follow sign in as this admin in
// English, so the profile is set back even if a test fails
test.afterAll(async ({ request }) => {
  const login = await request.post(`${API}/auth/login`, {
    data: { email: 'admin@serendib-trading.example', password: PASSWORD, portal: 'issuer' },
  });
  const { accessToken } = (await login.json()) as { accessToken: string };
  const reset = await request.patch(`${API}/auth/me`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    data: { preferredLanguage: 'en' },
  });
  expect(reset.status()).toBe(200);
});

async function signInTo(page: Page, path: string, email: string) {
  await page.goto(path);
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

test('admin rotates the key: the list and the public key set have both keys; staff list', async ({
  page,
}) => {
  expect(PASSWORD, 'playwright.config.ts sets UNIVAULT_E2E_PASSWORD').not.toBe('');
  await signInTo(page, '/issuer-keys', 'admin@bank-a.example');
  await expect(page.getByRole('heading', { level: 1, name: 'Issuer keys' })).toBeVisible();
  const rows = page.getByRole('table', { name: 'Signing keys' }).getByRole('row');
  await expect(rows).toHaveCount(2); // heading + the first key
  const jwksUri = (await page.getByRole('link', { name: /Public key set/ }).getAttribute('href'))!;
  const kids = async () => {
    const body = (await (await page.request.get(jwksUri)).json()) as {
      keys: Record<string, string>[];
    };
    for (const key of body.keys) {
      expect(Object.keys(key).sort()).toEqual(['alg', 'e', 'kid', 'kty', 'n', 'use']); // public only
    }
    return body.keys.map((key) => key.kid!);
  };
  const [first] = await kids();

  await page.getByRole('button', { name: 'Generate new key' }).click();
  const dialog = page.getByRole('alertdialog', { name: 'Generate a new signing key?' });
  await expect(dialog).toContainText('credentials that were already issued stay valid');
  await dialog.getByRole('button', { name: 'Generate new key' }).click();
  await expect(page.getByText('A new signing key is active.')).toBeVisible();
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(1)).toContainText('Active');
  await expect(rows.nth(2)).toContainText('Retired');
  await expect(rows.nth(2)).toContainText(first!.slice(0, 8));

  const after = await kids();
  expect(after).toHaveLength(2);
  expect(after[1]).toBe(first);
  await expect(rows.nth(1)).toContainText(after[0]!.slice(0, 8));
  const metadataUri = (await page
    .getByRole('link', { name: /jwt-vc-issuer/ })
    .getAttribute('href'))!;
  const metadata = (await (await page.request.get(metadataUri)).json()) as { jwks_uri: string };
  expect(metadata.jwks_uri).toBe(jwksUri);

  await page
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('link', { name: 'Staff' })
    .click();
  const staff = page.getByRole('table', { name: 'Staff' });
  await expect(staff.getByRole('row')).toHaveCount(3);
  await expect(staff.getByRole('row').filter({ hasText: 'admin@bank-a.example' })).toContainText(
    '(you)',
  );
  await expect(page).toHaveTitle('Staff – UniVault Issuer Portal');
});

test('an officer can open neither page', async ({ page }) => {
  await signInTo(page, '/issuer-keys', 'officer@bank-a.example');
  await expect(page.getByRole('heading', { name: 'Not permitted' })).toBeVisible();
  const nav = page.getByRole('navigation', { name: 'Main navigation' });
  await expect(nav.getByRole('link', { name: 'Holders' })).toBeVisible();
  for (const name of ['Issuer keys', 'Staff']) {
    await expect(nav.getByRole('link', { name })).toHaveCount(0);
  }
  await page.goto('/staff');
  await expect(page.getByRole('heading', { name: 'Not permitted' })).toBeVisible();
});

test('Sinhala dates are Sinhala in Chromium', async ({ page }) => {
  await signInTo(page, '/staff', 'admin@serendib-trading.example');
  await expect(page.getByRole('table', { name: 'Staff' })).toBeVisible();
  // the language lives in Settings (menu), then back to the staff list
  await page
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('link', { name: 'Settings' })
    .click();
  await page.getByRole('radio', { name: 'සිංහල' }).check();
  await page.goto('/staff');
  const times = page.locator('main time');
  await expect(times.first()).toHaveText(/^\d{4} [඀-෿‍]+ \d{1,2}, (පෙ|ප)\.ව\. \d{1,2}\.\d{2}$/);
});
