/**
 * Verifier staff sign-in against the real backend (throwaway database with the synthetic seed data): an
 * admin's way to the dashboard, profile and staff list; an officer without Staff; issuer staff refused like a
 * wrong password; a token of the issuer portal accepted neither by the portal nor by the verifier API.
 */
import { expect, test, type Page } from '@playwright/test';

const PASSWORD = process.env.UNIVAULT_E2E_PASSWORD ?? '';
/** The e2e backend (playwright.config.ts starts it on port 4101). */
const API = 'http://localhost:4101/api/v1';
const ADMIN = 'admin@lanka-talent-bridge.example';
const OFFICER = 'officer@lanka-talent-bridge.example';
/** A role in both portals. */
const DUAL = 'admin@bank-a.example';
const ORG = 'Lanka Talent Bridge Recruitment (Demo)';
const TOKEN_KEY = 'univault.verifier-portal.token';
const REFUSED = 'The email address or password is not correct.';

async function signIn(page: Page, email: string, password = PASSWORD) {
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}
const nav = (page: Page) => page.getByRole('navigation', { name: 'Main navigation' });
const storedToken = (page: Page) => page.evaluate((key) => sessionStorage.getItem(key), TOKEN_KEY);

test.beforeAll(() => {
  expect(PASSWORD, 'playwright.config.ts sets UNIVAULT_E2E_PASSWORD').not.toBe('');
});

test('verifier admin: redirect, wrong password, dashboard, profile, staff, refresh, sign-out', async ({
  page,
}) => {
  await page.goto('/profile');
  await expect(page).toHaveURL(/\/login\?returnTo=%2Fprofile$/);
  await expect(page.getByText('UniVault Verifier Portal')).toBeVisible();
  await signIn(page, ADMIN, 'not-the-password-123');
  await expect(page.getByRole('alert')).toHaveText(REFUSED);

  await signIn(page, ADMIN);
  await expect(page).toHaveURL(/\/profile$/);
  await expect(page.getByRole('heading', { name: 'How holders will see you' })).toBeVisible();
  await expect(page.getByTestId('identity-preview-card')).toContainText('Verified by UniVault');
  await expect(page.getByTestId('role-tag')).toHaveText('Verifier Portal');

  await nav(page).getByRole('link', { name: 'Dashboard' }).click();
  await expect(page.getByRole('heading', { level: 1, name: ORG })).toBeVisible();
  await expect(page.getByText('Coming soon')).toBeVisible();

  await nav(page).getByRole('link', { name: 'Staff' }).click();
  await expect(page.getByRole('cell', { name: OFFICER })).toBeVisible();
  await expect(page.getByRole('row')).toHaveCount(3); // heading, admin, officer: the own organisation only

  await page.reload();
  await expect(page.getByRole('cell', { name: OFFICER })).toBeVisible();
  expect(await page.evaluate(() => Object.keys(localStorage))).not.toContain(TOKEN_KEY);

  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login$/);
  expect(await storedToken(page)).toBeNull();
});

test('verifier officer: no Staff in the menu, and the page is not permitted', async ({ page }) => {
  await page.goto('/login');
  await signIn(page, OFFICER);
  await expect(page.getByRole('heading', { level: 1, name: ORG })).toBeVisible();
  await expect(nav(page).getByRole('link', { name: 'Verification history' })).toBeVisible();
  await expect(nav(page).getByRole('link', { name: 'Staff' })).toHaveCount(0);
  await page.goto('/staff');
  await expect(page.getByRole('heading', { name: 'Not permitted' })).toBeVisible();
});

for (const [who, email] of [
  ['of an employer', 'admin@serendib-trading.example'],
  ['of a bank that verifies too', 'officer@bank-a.example'],
] as const) {
  test(`issuer-only staff ${who} are refused like a wrong password`, async ({ page }) => {
    await page.goto('/login');
    await signIn(page, email);
    await expect(page.getByRole('alert')).toHaveText(REFUSED);
    expect(await storedToken(page)).toBeNull();
  });
}

test('a token of the issuer portal is not accepted, although its owner has a role in both', async ({
  page,
  request,
}) => {
  const login = async (portal: string) => {
    const res = await request.post(`${API}/auth/login`, {
      data: { email: DUAL, password: PASSWORD, portal },
    });
    expect(res.status()).toBe(200);
    return ((await res.json()) as { accessToken: string }).accessToken;
  };
  const issuer = await login('issuer');
  const profile = (token: string) =>
    request.get(`${API}/verifier/profile`, { headers: { Authorization: `Bearer ${token}` } });
  expect((await profile(issuer)).status()).toBe(401);
  expect((await profile(await login('verifier'))).status()).toBe(200);

  await page.goto('/login');
  await page.evaluate(([key, token]) => sessionStorage.setItem(key!, token!), [TOKEN_KEY, issuer]);
  await page.goto('/profile');
  await expect(page).toHaveURL(/\/login\?returnTo=%2Fprofile$/);
  await expect(page.getByText('Your session has expired, please sign in again.')).toBeVisible();
  expect(await storedToken(page)).toBeNull();

  // The same person signs in here with the same password
  await signIn(page, DUAL);
  await expect(page.getByTestId('identity-preview-card')).toBeVisible();
  await expect(page.getByTestId('header-org')).toHaveText('UniVault Demo Bank');
});
