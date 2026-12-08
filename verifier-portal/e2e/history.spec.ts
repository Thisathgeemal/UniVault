/**
 * Verification history against the real backend (throwaway, port 4101) with the synthetic seed history of Lanka Talent
 * Bridge (backend/seed-data/verification-history.json: 30 finished sessions, 10 by the admin, 20 by the officer):
 * the admin's and the officer's view (Decision 045), a result filter in the URL, Load more, a session's timeline, the
 * result page of a rejected and an accepted verification (§6.6), and 360 px.
 */
import { expect, test, type Page } from '@playwright/test';

const PASSWORD = process.env.UNIVAULT_E2E_PASSWORD ?? '';
const ADMIN = 'admin@lanka-talent-bridge.example';
const OFFICER = 'officer@lanka-talent-bridge.example';

async function signIn(page: Page, email: string) {
  await page.goto('/history');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Verification history' })).toBeVisible();
}
const table = (page: Page) =>
  page.getByRole('table', { name: 'Finished verifications, newest first' });
const dataRows = (page: Page) => table(page).locator('tbody tr');

test.beforeAll(() => {
  expect(PASSWORD, 'playwright.config.ts sets UNIVAULT_E2E_PASSWORD').not.toBe('');
});

test('admin: the organisation’s history with Started by; Load more; a result filter in the URL; a rejection’s timeline', async ({
  page,
}) => {
  await signIn(page, ADMIN);
  await expect(dataRows(page)).toHaveCount(25);
  await expect(table(page).getByRole('columnheader', { name: 'Started by' })).toBeVisible();
  await expect(page.getByText(/^25 verifications shown More are available\.$/)).toBeVisible();
  await page.getByRole('button', { name: 'Load more' }).click();
  // the 30 seeded ones, and any that the other specs ended meanwhile
  await expect.poll(async () => dataRows(page).count()).toBeGreaterThanOrEqual(30);

  // the box follows the URL: click, then wait for it
  await page.getByRole('checkbox', { name: 'Rejected' }).click();
  await expect(page.getByRole('checkbox', { name: 'Rejected' })).toBeChecked();
  await expect(page).toHaveURL(/\/history\?result=rejected$/);
  await expect.poll(async () => dataRows(page).count()).toBeGreaterThanOrEqual(8);
  const results = await table(page).locator('[data-result]').allTextContents();
  expect(new Set(results)).toEqual(new Set(['Rejected']));

  // a reload keeps the filter
  await page.reload();
  await expect(page.getByRole('checkbox', { name: 'Rejected' })).toBeChecked();

  await table(page).locator('tbody tr').first().getByRole('link').click();
  await expect(page).toHaveURL(/\/history\/[0-9a-f-]{36}$/);
  await expect(
    page.getByRole('heading', { level: 1, name: /^Reference [0-9A-F]{8}$/ }),
  ).toBeVisible();
  const timeline = page.getByRole('list', { name: 'What happened' });
  await expect(timeline.getByText('Verification failed')).toBeVisible();
  await expect(timeline.getByText('Verification started; the QR code was shown')).toBeVisible();
  // the result page against the real backend (the seeded result: codes only, no claims)
  await page.getByRole('link', { name: 'View result' }).click();
  await expect(page).toHaveURL(/\/sessions\/[0-9a-f-]{36}\/result$/);
  await expect(page.getByRole('heading', { level: 2, name: 'Rejected' })).toBeFocused();
  await expect(page.getByRole('heading', { level: 2, name: 'What failed' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Checks' }).locator('[data-check]')).toHaveCount(5);
  await expect(
    page.getByText('Details are not shown because the verification was rejected.'),
  ).toBeVisible();
  await page.getByRole('link', { name: 'Back', exact: true }).click();
  await expect(page).toHaveURL(/\/history\/[0-9a-f-]{36}$/);
  await page.getByRole('link', { name: 'Back to history' }).click();
  await expect(page).toHaveURL(/\/history\?result=rejected$/);
});

test('an accepted result from the history: Accepted, five checks passed, the details deleted after the retention period', async ({
  page,
}) => {
  await signIn(page, ADMIN);
  await page.getByRole('checkbox', { name: 'Accepted' }).click();
  await expect(page).toHaveURL(/\/history\?result=accepted$/);
  await expect
    .poll(async () => new Set(await table(page).locator('[data-result]').allTextContents()))
    .toEqual(new Set(['Accepted']));
  // the OLDEST on the page: a seeded one (employment-verification.spec.ts adds a fresh accepted one whose claims are kept)
  await table(page).locator('tbody tr').last().getByRole('link').click();
  await page.getByRole('link', { name: 'View result' }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Accepted' })).toBeVisible();
  const checks = page.getByRole('list', { name: 'Checks' }).locator('[data-check]');
  await expect(checks).toHaveCount(5);
  await expect(page.locator('[data-check-status="passed"]')).toHaveCount(5);
  // seeded results are older than 24 hours: their claims are gone
  await expect(
    page.getByText('These details were deleted after the retention period.'),
  ).toBeVisible();
  // 360 px: nothing scrolls sideways
  await page.setViewportSize({ width: 360, height: 800 });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(overflow).toBe(false);
});

test('officer: only their own verifications, no Started by; 360 px shows cards without sideways scrolling', async ({
  page,
}) => {
  await signIn(page, OFFICER);
  await expect(dataRows(page).first()).toBeVisible();
  await expect(table(page).getByRole('columnheader', { name: 'Started by' })).toHaveCount(0);
  await expect(page.getByLabel('Started by')).toHaveCount(0);
  // 20 seeded by the officer (fewer than the organisation's 30), and any of the other specs: maybe one page only
  await expect(page.getByTestId('history-count')).toBeVisible();
  const more = page.getByRole('button', { name: 'Load more' });
  if (await more.isVisible()) await more.click();
  await expect(page.getByText('That is all.')).toBeVisible();
  const count = await dataRows(page).count();
  expect(count).toBeGreaterThanOrEqual(20);
  expect(count).toBeLessThan(30);

  await page.setViewportSize({ width: 360, height: 780 });
  await expect(table(page)).toBeHidden();
  await expect(
    page
      .getByRole('list', { name: 'Finished verifications, newest first' })
      .getByRole('link')
      .first(),
  ).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});
