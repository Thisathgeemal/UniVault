/**
 * Flagged activity (Decision 089) against the real backend (throwaway, port 4101). The e2e backend runs WITHOUT the AI
 * service, so the flags come from the synthetic seed (backend/seed-data/verification-history.json): a late-evening burst
 * of 5 new sessions three days ago (…031–…035, session_created scored 0.71–0.93; …034 the admin's), a refused late
 * submission four days ago (…036, 0.88), two suspicious results (…001 the admin's, …029 the officer's), and reviews: …029
 * legitimate (known busy period), …031 legitimate (staff testing), …033 legitimate then concern (suspected misuse).
 * The history's Score column and sort; the page for the admin (organisation) and the officer (own sessions), filters in
 * the URL, the review flow, the menu count, the empty state and 360 px.
 */
import { expect, test, type Page } from '@playwright/test';

const PASSWORD = process.env.UNIVAULT_E2E_PASSWORD ?? '';
const ADMIN = 'admin@lanka-talent-bridge.example';
const OFFICER = 'officer@lanka-talent-bridge.example';

async function signIn(page: Page, email: string, path: string, heading: string) {
  await page.goto(path);
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
}
const table = (page: Page) => page.getByRole('table', { name: 'Flagged activity' });
const rows = (page: Page) => table(page).locator('tbody tr');
const menuLink = (page: Page) =>
  page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', {
    name: /^Flagged activity( \d+ new flags?)?$/,
  });
const newCount = async (page: Page) => {
  const name = (await menuLink(page).getAttribute('aria-label')) ?? '';
  return Number(/(\d+) new/.exec(name)?.[1] ?? 0);
};

test.beforeAll(() => {
  expect(PASSWORD, 'playwright.config.ts sets UNIVAULT_E2E_PASSWORD').not.toBe('');
});

test('history: the Score column with its threshold, Highest score first in the URL', async ({
  page,
}) => {
  await signIn(page, OFFICER, '/history', 'Verification history');
  const history = page.getByRole('table', { name: 'Finished verifications, newest first' });
  await expect(history.getByRole('columnheader', { name: 'Score' })).toBeVisible();
  await page.getByLabel('Sort by').selectOption('score');
  await expect(page).toHaveURL(/\/history\?sort=score$/);
  // the officer's highest: …029 (0.8123); then …030 (0.3012), …002 (0.2876); the unscored after them
  const scores = history.locator('[data-activity-score-cell]');
  await expect(scores.nth(0)).toHaveText('0.81');
  await expect(scores.nth(1)).toHaveText('0.30');
  await expect(scores.nth(2)).toHaveText('0.29');
  await expect(scores.nth(3)).toHaveText('—No score');
  await scores.nth(0).focus();
  await expect(scores.nth(0)).toHaveAccessibleDescription('Flagged above 0.64');
  await page.reload();
  await expect(page.getByLabel('Sort by')).toHaveValue('score');
  await expect(scores.nth(0)).toHaveText('0.81');
});

test('admin: the organisation’s flags with the burst, the nav count; filters in the URL; a review; the reviewed state', async ({
  page,
}) => {
  await signIn(page, ADMIN, '/flagged', 'Flagged activity');
  await expect(page.getByTestId('flagged-scope')).toHaveText(
    'You see the flagged activity of your whole organisation.',
  );
  await expect(rows(page)).toHaveCount(8);
  const before = await newCount(page);
  expect(before).toBeGreaterThanOrEqual(1);

  // the burst: five "Verification started" flags within minutes, late evening
  await page.getByLabel('Event type').selectOption('session_created');
  await expect(page).toHaveURL(/\/flagged\?type=session_created$/);
  await expect(rows(page)).toHaveCount(5);
  await expect(rows(page).locator('td:nth-child(2)')).toHaveText(
    Array(5).fill('Verification started'),
  );
  await expect(rows(page).first()).toContainText('0.93 (flagged above 0.64)');
  await expect(rows(page).first()).toContainText('(+05:30)');
  await expect(rows(page).first()).toContainText(
    'Your organisation started unusually many verifications in the last hour',
  );

  // a refused late submission
  await page.getByLabel('Event type').selectOption('submission_refused');
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText('Submission refused');
  await expect(rows(page).first()).toContainText('Unusual usage pattern for this credential');

  // review a new one: Concern / Suspected misuse
  await page.getByLabel('Event type').selectOption('');
  await page.getByLabel('Review state').selectOption('new');
  await expect(page).toHaveURL(/\/flagged\?review=new$/);
  await rows(page).first().getByRole('button').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Unusual');
  await dialog.getByRole('radio', { name: 'Concern: needs attention' }).check();
  await dialog.getByLabel('Category').selectOption('suspected_misuse');
  await dialog.getByRole('button', { name: 'Save review' }).click();
  await expect(dialog.getByText('Review saved.')).toBeVisible();
  await expect(dialog.locator('[data-review-state]')).toHaveText('Reviewed: concern');
  await expect(dialog).toContainText(/By Lanka Talent Bridge.* Admin/);
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect.poll(() => newCount(page)).toBe(before - 1);

  // the reviewed ones, with the seeded concern among them
  await page.getByLabel('Review state').selectOption('reviewed_concern');
  await expect.poll(async () => rows(page).count()).toBeGreaterThanOrEqual(2);
  for (const state of await rows(page).locator('[data-review-state]').allTextContents())
    expect(state).toBe('Reviewed: concern');
});

test('officer: own sessions’ flags only, the scope explained; a review; the empty state; 360 px cards', async ({
  page,
}) => {
  await signIn(page, OFFICER, '/flagged', 'Flagged activity');
  await expect(page.getByTestId('flagged-scope')).toContainText(
    'You see flags of the verifications you started.',
  );
  // …029, …031, …032, …033, …035 and the refusal of …036: never the admin's …001 or …034
  await expect(rows(page)).toHaveCount(6);
  await page.getByLabel('Review state').selectOption('new');
  await expect.poll(async () => rows(page).count()).toBeGreaterThanOrEqual(1);
  await rows(page).first().getByRole('button').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('radio', { name: 'Legitimate: nothing wrong' }).check();
  await dialog.getByLabel('Category').selectOption('staff_testing');
  await dialog.getByRole('button', { name: 'Save review' }).click();
  await expect(dialog.locator('[data-review-state]')).toHaveText('Reviewed: legitimate');
  await expect(dialog.getByRole('link', { name: /Open the verification/ })).toBeVisible();
  await dialog.getByRole('button', { name: 'Close' }).click();

  await page.goto('/flagged?type=rejected');
  await expect(page.getByText('No flagged activity for these filters')).toBeVisible();

  await page.goto('/flagged');
  await page.setViewportSize({ width: 360, height: 800 });
  const cards = page.getByRole('list', { name: 'Flagged activity' }).getByRole('button');
  await expect(cards).toHaveCount(6);
  await expect(cards.first()).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    ),
  ).toBe(false);
});
