/**
 * Request templates against the real backend: the seeded defaults, an administrator enables and disables one (it is
 * stored), an officer reads the same without a switch.
 */
import { expect, test, type Page } from '@playwright/test';

const PASSWORD = process.env.UNIVAULT_E2E_PASSWORD ?? '';

async function open(page: Page, email: string) {
  await page.goto('/templates');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('list', { name: 'Request templates' })).toBeVisible();
}
const card = (page: Page, name: string) => page.getByRole('region', { name });

test('an administrator sees the defaults, the reasons and the query, and enables and disables', async ({
  page,
}) => {
  await open(page, 'admin@lanka-talent-bridge.example');
  const employment = card(page, 'Employment verification');
  const age = card(page, 'Age verification (18+)');
  await expect(employment.getByText('Enabled', { exact: true })).toBeVisible();
  await expect(card(page, 'KYC verification').getByText('Not enabled')).toBeVisible();
  await expect(age.getByText('Not enabled')).toBeVisible();

  await expect(employment.getByText('Required', { exact: true })).toHaveCount(3);
  const reason = employment.getByText('To compare the position with the one that was stated.');
  await expect(reason).toBeHidden();
  await employment.getByText('Designation', { exact: true }).click();
  await expect(reason).toBeVisible();

  const query = age.locator('pre');
  await expect(query).toBeHidden();
  await age.getByText('Technical details').click();
  await expect(query).toBeVisible();
  expect(JSON.parse(await query.innerText())).toEqual({
    credentials: [
      {
        id: 'age-verification',
        format: 'dc+sd-jwt',
        meta: { vct_values: ['urn:univault:vct:KYCCredential:1'] },
        claims: [{ path: ['age_over_18'] }],
      },
    ],
  });

  await age.getByRole('switch').click();
  await expect(page.getByText('Age verification (18+) is enabled.')).toBeVisible();
  await page.reload();
  await expect(age.getByText('Enabled', { exact: true })).toBeVisible();
  await age.getByRole('switch').click();
  await expect(age.getByText('Not enabled')).toBeVisible();
  const history = age.getByRole('list', { name: /^Latest changes/ }).getByRole('listitem');
  await expect(history).toHaveCount(2);
  await expect(history.nth(0)).toContainText(
    'Disabled · Lanka Talent Bridge Recruitment (Demo) Admin',
  );
  await expect(history.nth(1)).toContainText(
    'Enabled · Lanka Talent Bridge Recruitment (Demo) Admin',
  );
});

test('an officer reads them, in Sinhala too, without a switch', async ({ page }) => {
  await open(page, 'verifier-officer@bank-a.example');
  await expect(
    page.getByText('Only administrators can enable or disable templates.'),
  ).toBeVisible();
  await expect(page.getByRole('switch')).toHaveCount(0);
  const kyc = card(page, 'KYC verification');
  // KYC v2 (Decision 047): five required, the nationality optional
  await expect(kyc.getByText('Required', { exact: true })).toHaveCount(5);
  await expect(kyc.getByText('Optional', { exact: true })).toHaveCount(1);
  await expect(kyc.getByText('Nationality', { exact: true })).toBeVisible();
  await expect(kyc.getByText(/^Enabled · Set up by UniVault/)).toBeVisible();
  await expect(page.getByRole('main').getByText('Enabled', { exact: true })).toHaveCount(3);
  // the language lives in Settings (menu), then back to the templates
  await page
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('link', { name: 'Settings' })
    .click();
  await page.getByRole('radio', { name: 'සිංහල' }).check();
  await page.goto('/templates');
  await expect(card(page, 'රැකියා සත්‍යාපනය').getByText('තනතුර', { exact: true })).toBeVisible();
});
