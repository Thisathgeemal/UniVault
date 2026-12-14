/**
 * The activity check (Decision 088) against the real backend (throwaway, port 4101). The e2e backend runs WITHOUT the AI
 * service (a clean environment: scoring is disabled, so the other specs' new verifications are Not Scored `disabled`);
 * the scored states come from the synthetic seed history (backend/seed-data/verification-history.json): the officer's
 * …029 accepted + suspicious (0.8123, an org reason and two holder reasons), …030 accepted + normal, …002 rejected + normal,
 * …027 accepted + Not Scored (timeout); results without one are from "before scoring".
 * The history's Activity filter in the URL and the request, the badge, the compact card on the history detail, the result
 * page's card in each state under an unchanged outcome, the explainer, and 360 px.
 */
import { expect, test, type Page } from '@playwright/test';

const PASSWORD = process.env.UNIVAULT_E2E_PASSWORD ?? '';
const OFFICER = 'officer@lanka-talent-bridge.example';

async function signIn(page: Page, path: string) {
  await page.goto(path);
  await page.getByLabel('Email address').fill(OFFICER);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Verification history' })).toBeVisible();
}
const table = (page: Page) =>
  page.getByRole('table', { name: 'Finished verifications, newest first' });
const rows = (page: Page) => table(page).locator('tbody tr');
const card = (page: Page) => page.getByRole('region', { name: 'Activity check' });
/** The result page of a history row: its detail, then View result. */
async function openResultOf(page: Page, row: ReturnType<typeof rows>) {
  await row.getByRole('link').click();
  await expect(page).toHaveURL(/\/history\/[0-9a-f-]{36}$/);
  await page.getByRole('link', { name: 'View result' }).click();
  await expect(page).toHaveURL(/\/sessions\/[0-9a-f-]{36}\/result$/);
}

test.beforeAll(() => {
  expect(PASSWORD, 'playwright.config.ts sets UNIVAULT_E2E_PASSWORD').not.toBe('');
});

test('Suspicious filter in the URL; Unusual badge; compact card; the result: amber card under an unchanged Accepted, score, reasons, explainer; 360 px', async ({
  page,
}) => {
  await signIn(page, '/history');
  await page.getByLabel('Activity').selectOption('suspicious');
  await expect(page).toHaveURL(/\/history\?activity=suspicious$/);
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first().locator('[data-activity-badge="suspicious"]')).toHaveText(
    'Activity check: Unusual',
  );
  // a reload keeps the filter
  await page.reload();
  await expect(page.getByLabel('Activity')).toHaveValue('suspicious');
  await expect(rows(page)).toHaveCount(1);

  await rows(page).first().getByRole('link').click();
  await expect(card(page)).toContainText('Unusual activity — review recommended');
  await expect(card(page)).toContainText('The score and what was unusual are on the result page.');
  await expect(card(page).locator('[data-activity-score]')).toHaveCount(0);
  await page.getByRole('link', { name: 'View result' }).click();

  // the outcome first, unchanged; the card after the checks, amber
  await expect(page.getByRole('heading', { level: 2, name: 'Accepted' })).toBeFocused();
  await expect(page.locator('[data-result-banner]')).toHaveAttribute('data-status', 'valid');
  await expect(page.locator('[data-check-status="passed"]')).toHaveCount(5);
  await expect(card(page)).toHaveAttribute('data-activity', 'suspicious');
  await expect(card(page)).toHaveAttribute('data-tone', 'warning');
  await expect(card(page)).toContainText('Unusual activity — review recommended');
  await expect(card(page).locator('[data-activity-score]')).toHaveText(
    'Score 0.81 · flagged above 0.64',
  );
  await expect(card(page).locator('[data-activity-model]')).toHaveText('Model iforest-v1');
  const reasons = card(page).locator('[data-activity-reasons] li');
  await expect(reasons).toHaveText([
    'Your organisation started unusually many verifications in the last hour',
    'Unusual usage pattern for this credential',
  ]);
  expect(await card(page).textContent()).not.toMatch(/%|credential_/);
  await card(page).getByText('What is this?').click();
  await expect(card(page)).toContainText('It is not a probability or a percentage.');

  await page.setViewportSize({ width: 360, height: 800 });
  await expect(card(page)).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    ),
  ).toBe(false);
});

test('Normal: a rejected result keeps its red banner, the card is neutral; Not checked filter: Not Scored with its reason', async ({
  page,
}) => {
  await signIn(page, '/history?activity=normal&result=rejected');
  await expect(rows(page)).toHaveCount(1);
  await openResultOf(page, rows(page).first());
  await expect(page.getByRole('heading', { level: 2, name: 'Rejected' })).toBeFocused();
  await expect(page.locator('[data-result-banner]')).toHaveAttribute('data-status', 'revoked');
  await expect(card(page)).toHaveAttribute('data-activity', 'normal');
  await expect(card(page)).toHaveAttribute('data-tone', 'neutral');
  await expect(card(page)).toContainText('Normal activity');
  await expect(card(page).locator('[data-activity-score]')).toHaveText(
    'Score 0.29 · flagged above 0.64',
  );

  // Not checked: the seeded timeout is the oldest (this run's verifications are Not Scored "disabled", newer)
  await page.goto('/history?activity=not_scored');
  await expect(rows(page).first()).toBeVisible();
  const more = page.getByRole('button', { name: 'Load more' });
  if (await more.isVisible()) await more.click();
  await expect(page.getByText('That is all.')).toBeVisible();
  for (const badge of await table(page).locator('[data-activity-badge]').allTextContents())
    expect(badge).toBe('Activity check: Not checked');
  await openResultOf(page, rows(page).last());
  await expect(page.getByRole('heading', { level: 2, name: 'Accepted' })).toBeVisible();
  await expect(card(page)).toHaveAttribute('data-activity', 'not_scored');
  await expect(card(page)).toContainText('Activity check unavailable');
  await expect(card(page)).toContainText('Reason: the activity service did not answer in time');
  await expect(card(page)).toContainText('The verification result above is unaffected.');
});

test('a result from before scoring: "Not checked — activity checks were not enabled at the time."', async ({
  page,
}) => {
  await signIn(page, '/history?result=rejected');
  const before = rows(page).filter({ has: page.locator('[data-activity-badge="none"]') });
  await expect(before.first()).toBeVisible();
  await openResultOf(page, before.first());
  await expect(page.getByRole('heading', { level: 2, name: 'Rejected' })).toBeFocused();
  await expect(card(page)).toHaveAttribute('data-activity', 'not_checked');
  await expect(card(page)).toContainText(
    'Not checked — activity checks were not enabled at the time.',
  );
});
