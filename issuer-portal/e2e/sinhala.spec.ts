/**
 * The issuer portal in Sinhala against the real backend (Decision 094; the English specs' steps are unchanged):
 * the login page is switched to Sinhala, an admin signs in (and chooses Sinhala in Settings, as the profile may say
 * English), registers an employee with a Sinhala name and designation (the name rule accepts Sinhala, the ID fields
 * stay ASCII), issues a credential, finds it in the credentials list by that name, revokes it, and a reload keeps
 * Sinhala (this browser AND the staff profile).
 *
 * Every text comes from the locale files (import-free), so a reworded Sinhala string does not break the test.
 * The staff profile keeps the language: afterAll sets it back to English for the specs that follow.
 */
import { expect, test, type Page } from '@playwright/test';
import { sharedSi } from '../../portal-core/src/i18n/locales/si.js';
import { si } from '../src/i18n/locales/si.js';

const PASSWORD = process.env.UNIVAULT_E2E_PASSWORD ?? '';
const API = process.env.E2E_API_BASE_URL ?? 'http://localhost:4100/api/v1';
const ADMIN = 'admin@serendib-trading.example';
const NAME = 'කසුන් ජයසූරිය';
const DESIGNATION = 'ජ්‍යෙෂ්ඨ මෘදුකාංග ඉංජිනේරු';
const REFERENCE = 'STC-SI001';

const fill = (template: string, values: Record<string, string>) =>
  template.replace(/\{\{(\w+)\}\}/g, (_m, key: string) => values[key] ?? '');
const startsWith = (text: string) => new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`);
const field = (page: Page, name: string) => page.getByRole('textbox', { name, exact: true });

test.afterAll(async ({ request }) => {
  // The profile's language is shared with the other specs' sessions: back to English
  const login = await request.post(`${API}/auth/login`, {
    data: { email: ADMIN, password: PASSWORD, portal: 'issuer' },
  });
  const { accessToken } = (await login.json()) as { accessToken: string };
  const reset = await request.patch(`${API}/auth/me`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    data: { preferredLanguage: 'en' },
  });
  expect(reset.status()).toBe(200);
});

test('in Sinhala: sign in, register and issue with a Sinhala name, find it, revoke it, reload keeps Sinhala', async ({
  page,
  browser,
}) => {
  expect(PASSWORD, 'playwright.config.ts sets UNIVAULT_E2E_PASSWORD').not.toBe('');

  // The login page: switch to Sinhala before signing in
  await page.goto('/login');
  await page.getByLabel('Language').selectOption('si');
  await expect(page.locator('html')).toHaveAttribute('lang', 'si');
  await page.getByLabel(sharedSi.login.email).fill(ADMIN);
  await page.getByLabel(sharedSi.login.password, { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: sharedSi.login.submit }).click();
  await expect(page).not.toHaveURL(/\/login/);
  // The profile's language, if it has one, is applied at sign-in: choose Sinhala in Settings (saved to the profile)
  await page.goto('/settings');
  await page.getByRole('radio', { name: sharedSi.language.si }).check();
  await expect(page.getByRole('navigation', { name: sharedSi.nav.label })).toBeVisible();

  // Register an employee: Sinhala name and designation; the reference stays ASCII
  await page.goto('/holders/new');
  await expect(
    page.getByRole('heading', { level: 1, name: si.holders.register.titleEmployee }),
  ).toBeVisible();
  await field(page, si.holders.fields.full_name.label).fill(NAME);
  await field(page, si.holders.fields.employee_id.label).fill(REFERENCE);
  await field(page, si.holders.fields.designation.label).fill(DESIGNATION);
  await field(page, si.holders.fields.department.label).fill('තොරතුරු තාක්ෂණ');
  await page
    .getByRole('combobox', { name: si.holders.fields.employment_type.label })
    .selectOption('permanent');
  await page.getByLabel(startsWith(si.holders.fields.date_of_joining.label)).fill('2024-02-01');
  await page.getByRole('button', { name: si.holders.register.submit }).click();
  await expect(page.getByRole('heading', { level: 1, name: NAME })).toBeVisible();
  await expect(page.getByText(fill(si.holders.register.success, { name: NAME }))).toBeVisible();

  // Issue: the holder page's link starts the four steps with this holder
  await page.getByRole('link', { name: si.holders.detail.issueCredential }).click();
  for (let step = 0; step < 3; step += 1) {
    await page.getByRole('button', { name: si.issuance.next }).click();
  }
  await page.getByRole('checkbox', { name: si.issuance.confirm.checkbox }).check();
  await page.getByRole('button', { name: si.issuance.confirm.issue }).click();
  await expect(
    page.getByRole('heading', { level: 1, name: si.issuance.result.issued }),
  ).toBeVisible();

  // The credentials list finds it by the Sinhala name and shows it exactly
  await page.goto(`/credentials?effectiveStatus=pending&q=${encodeURIComponent(NAME)}`);
  const table = page.getByRole('table', { name: si.credentials.list.tableCaption });
  const row = table.getByRole('row').filter({ hasText: NAME });
  await expect(row).toHaveCount(1);
  await expect(row.getByText(si.credentials.statuses.pending, { exact: true })).toBeVisible();

  // Revoke it (admin)
  await row
    .getByRole('button', { name: fill(si.credentials.list.actionsFor, { name: NAME }) })
    .click();
  await page.getByRole('button', { name: si.credentials.actions.revoke, exact: true }).click();
  const dialog = page.getByRole('dialog', { name: si.credentials.revoke.title });
  await dialog
    .getByRole('combobox', { name: startsWith(si.credentials.revoke.reasonLabel) })
    .selectOption('issued_in_error');
  await dialog
    .getByRole('button', { name: fill(si.credentials.revoke.confirm, { name: NAME }) })
    .click();
  await expect(dialog).toHaveCount(0);
  await page.goto(`/credentials?effectiveStatus=revoked&q=${encodeURIComponent(NAME)}`);
  const revoked = page
    .getByRole('table', { name: si.credentials.list.tableCaption })
    .getByRole('row')
    .filter({ hasText: NAME });
  await expect(revoked.getByText(si.credentials.statuses.revoked, { exact: true })).toBeVisible();

  // A reload keeps Sinhala (this browser's choice)
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'si');
  await expect(page.getByRole('navigation', { name: sharedSi.nav.label })).toBeVisible();

  // Kept in the profile from Settings, a fresh browser (nothing saved there) signs in in Sinhala
  await page.goto('/settings');
  await page.getByRole('radio', { name: sharedSi.language.en }).check();
  await page.getByRole('radio', { name: sharedSi.language.si }).check();
  await expect(
    page.getByRole('status').filter({ hasText: sharedSi.settings.preferences.saved }),
  ).toBeVisible();
  const other = await browser.newContext({ locale: 'en-GB' });
  const fresh = await other.newPage();
  await fresh.goto('/login');
  await expect(fresh.locator('html')).toHaveAttribute('lang', 'en');
  await fresh.getByLabel('Email address').fill(ADMIN);
  await fresh.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await fresh.getByRole('button', { name: 'Sign in' }).click();
  await expect(fresh.getByRole('navigation', { name: sharedSi.nav.label })).toBeVisible();
  await expect(fresh.locator('html')).toHaveAttribute('lang', 'si');
  await other.close();
});
