/**
 * Organisation profile against the real backend: an administrator changes the purpose (the badge stays) and the
 * name (the badge goes), rotates the key and sees it all in the history; wallets read the same in the metadata.
 */
import { expect, test, type Page } from '@playwright/test';

const PASSWORD = process.env.UNIVAULT_E2E_PASSWORD ?? '';
const BACKEND = 'http://localhost:4101';
const METADATA = `${BACKEND}/.well-known/univault-verifier/api/v1/verifiers/phone-shop-a`;

async function signIn(page: Page, email: string) {
  await page.goto('/profile');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByTestId('identity-preview-card')).toBeVisible();
}

test('edit, re-verification notice, key rotation, history and metadata', async ({
  page,
  request,
}) => {
  const metadata = async () =>
    (await (await request.get(METADATA)).json()) as {
      display_name: string;
      verification_status: string;
      jwks: { keys: { kid: string }[] };
    };
  await signIn(page, 'admin@ceylon-mobile.example');
  const card = page.getByTestId('identity-preview-card');
  await expect(card).toContainText('Verified by UniVault');

  await page
    .getByLabel('Internal description (not shown to holders)')
    .fill('To check your age for a contract.');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('The profile was saved.')).toBeVisible();
  await expect(card).toContainText('Verified by UniVault');
  expect((await metadata()).verification_status).toBe('verified');

  await page
    .getByRole('textbox', { name: 'Display name', exact: true })
    .or(page.getByRole('textbox', { name: /^Display name\*$/ }))
    .first()
    .fill('Ceylon Mobile (New)');
  await expect(card).toContainText('Pending verification');
  await expect(page.getByText(/Saving this removes the verified badge/)).toBeVisible();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText(/Not verified by UniVault yet/)).toBeVisible();
  expect(await metadata()).toMatchObject({
    display_name: 'Ceylon Mobile (New)',
    verification_status: 'unverified',
  });

  const [before] = (await metadata()).jwks.keys;
  await expect(page.getByText(before!.kid)).toBeVisible();
  await page.getByRole('button', { name: 'Create a new key' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Create a new key' }).click();
  await expect(page.getByText('A new signing key is active.')).toBeVisible();
  const { keys } = (await metadata()).jwks;
  expect(keys).toHaveLength(1);
  expect(keys[0]!.kid).not.toBe(before!.kid);
  await expect(page.getByText(keys[0]!.kid)).toBeVisible();

  const history = page.getByRole('list', { name: 'Change history' });
  await expect(history.getByText('Changed: Display name')).toBeVisible();
  await expect(history.getByText('Verification removed')).toBeVisible();
  await expect(
    history.getByText('Changed: Internal description (not shown to holders)'),
  ).toBeVisible();
});

test('an officer sees the profile read-only', async ({ page }) => {
  await signIn(page, 'verifier-officer@bank-a.example');
  await expect(page.getByText('Only administrators can change the profile.')).toBeVisible();
  await expect(page.getByRole('main').getByRole('textbox')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Create a new key' })).toHaveCount(0);
});
