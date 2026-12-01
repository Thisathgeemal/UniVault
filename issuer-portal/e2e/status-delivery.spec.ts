/**
 * From a click in the portal to the holder's wallet (Decisions 034 and 036), against the real backend: a test wallet
 * (scripts/evidence/wallet-client.mjs) receives a credential over OpenID4VCI and subscribes with its holder key; staff
 * then revoke or reissue it IN THE PORTAL. The wallet must get `status-changed` for that id within 5 seconds and then a
 * signed status; staff learn nothing about the wallet.
 *
 * Alone: npm run test:e2e:delivery
 */
import { fileURLToPath } from 'node:url';
import { expect, test, type Page, type Response } from '@playwright/test';
import { createTestClient, type TestConnection } from '../../scripts/evidence/wallet-client.mjs';

const PASSWORD = process.env.UNIVAULT_E2E_PASSWORD ?? '';
const API = process.env.E2E_API_BASE_URL ?? 'http://localhost:4100/api/v1';
const DELIVERY_MS = 5000;

const client = createTestClient({
  origin: new URL(API).origin,
  password: PASSWORD,
  seedFile: fileURLToPath(new URL('../../backend/seed-data/employees.json', import.meta.url)),
  prefix: 'DLV',
});
const connections: TestConnection[] = [];
test.afterEach(() => {
  for (const { ws } of connections.splice(0)) ws.close();
});

async function signInTo(page: Page, path: string, email: string) {
  await page.goto(path);
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

/** A credential in a wallet that listens. */
async function heldAndListening() {
  const officer = await client.loginAs('officer');
  const held = await client.collect(await client.pending(officer), officer);
  const wallet = await client.listenTo([held]);
  connections.push(wallet);
  return { held, wallet };
}

const answerTo = (page: Page, path: string) =>
  page.waitForResponse(
    (res: Response) => res.request().method() === 'POST' && res.url() === `${API}${path}`,
  );
const PRESENCE = /online|offline|deliver|notif|subscri|connect|push/i;

test('revoke in the portal → the open wallet is told, and pulls "revoked"', async ({ page }) => {
  expect(PASSWORD, 'playwright.config.ts sets UNIVAULT_E2E_PASSWORD').not.toBe('');
  const { held, wallet } = await heldAndListening();
  expect(await client.pull([held.id])).toMatchObject([{ status: 'valid' }]);

  await signInTo(page, `/credentials/${held.id}`, 'admin@serendib-trading.example');
  await page.getByRole('button', { name: 'Revoke', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Revoke credential' });
  await dialog.getByRole('combobox', { name: /Reason/ }).selectOption('employment_ended');
  expect(wallet.messages).toHaveLength(2); // nothing yet: challenge, subscribed
  const answered = answerTo(page, `/credentials/${held.id}/revoke`);
  const clicked = Date.now();
  await dialog.getByRole('button', { name: /^Revoke .+'s credential$/ }).click();

  expect(JSON.parse(await wallet.message(3))).toEqual({
    type: 'status-changed',
    credentialId: held.id,
  });
  expect(Date.now() - clicked).toBeLessThan(DELIVERY_MS);
  expect(await client.pull([held.id])).toMatchObject([
    { credentialId: held.id, status: 'revoked' },
  ]);

  // what staff see and what the server told their browser
  await expect(page.getByTestId('toast-region')).toContainText(
    "Credential revoked. The holder's wallet will show this immediately if it's open, or the next time it's opened.",
  );
  const answer = await answered;
  expect(answer.status()).toBe(200);
  expect(await answer.text()).not.toMatch(PRESENCE);
  await expect(page.locator('body')).not.toContainText(/online|offline|notified/i);
  expect(wallet.messages).toHaveLength(3);
});

test('reissue in the portal → the event names the old credential, its status is "superseded"', async ({
  page,
}) => {
  const { held, wallet } = await heldAndListening();
  await signInTo(page, `/credentials/${held.id}/reissue`, 'officer@serendib-trading.example');
  await page.getByRole('combobox', { name: /Reason/ }).selectOption('wallet_lost_or_compromised');
  await page
    .getByRole('checkbox', {
      name: 'I confirm these details were checked against the original documents',
    })
    .check();
  expect(wallet.messages).toHaveLength(2);
  const answered = answerTo(page, `/credentials/${held.id}/reissue`);
  const clicked = Date.now();
  await page.getByRole('button', { name: 'Reissue credential' }).click();

  expect(JSON.parse(await wallet.message(3))).toEqual({
    type: 'status-changed',
    credentialId: held.id,
  });
  expect(Date.now() - clicked).toBeLessThan(DELIVERY_MS);
  expect(await client.pull([held.id])).toMatchObject([
    { credentialId: held.id, status: 'superseded' },
  ]);

  await expect(page).toHaveURL(/\/credentials\/[0-9a-f-]{36}\/offer$/);
  await expect(page.getByRole('note')).toHaveText(
    "The previous credential will show as replaced in the holder's wallet. Give the holder this new QR code.",
  );
  const answer = await answered;
  expect(answer.status()).toBe(201);
  expect(await answer.text()).not.toMatch(PRESENCE);
  expect(wallet.messages).toHaveLength(3); // nothing about the replacement
});

test('revoking a credential that no wallet collected: the other message; the numbers on the keys page', async ({
  page,
}) => {
  const id = await client.pending(await client.loginAs('officer'));
  await signInTo(page, `/credentials/${id}`, 'admin@serendib-trading.example');
  await page.getByRole('button', { name: 'Revoke', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Revoke credential' });
  await dialog.getByRole('combobox', { name: /Reason/ }).selectOption('issued_in_error');
  await dialog.getByRole('button', { name: /^Revoke .+'s credential$/ }).click();
  await expect(page.getByTestId('toast-region')).toContainText(
    'Credential revoked. It was never added to a wallet, so its QR code has been cancelled.',
  );

  await page.getByRole('link', { name: 'Issuer keys' }).click();
  await expect(page.getByRole('heading', { name: 'Notifications' })).toBeVisible();
  const numbers = page.locator('dl > div');
  await expect(numbers).toHaveCount(2); // nothing that depends on a wallet
  await expect(numbers.filter({ hasText: 'Status changes not published' })).toContainText('0');
  await expect(page.getByText(/start again at zero when the server restarts/)).toBeVisible();
});
