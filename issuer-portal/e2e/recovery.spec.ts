/**
 * Credential reissuance for device recovery, end to end against the real backend (Decisions 085–087, 093):
 *
 *   1. a test wallet (scripts/evidence/wallet-client.mjs) holds an Employment credential (the OLD phone);
 *   2. an OFFICER opens a recovery case in the portal, holder first (the credential pre-selected, the no-device note);
 *   3. an ADMINISTRATOR (another person: four-eyes) corrects a detail and approves in the portal; the offer is shown once;
 *   4. the programmatic wallet redeems the replacement with a NEW key;
 *   5. the case is completed, the new key's fingerprint (first 8 characters of its RFC 7638 thumbprint) is shown, the
 *      old credential is revoked (device lost) and replaced by the new one;
 *   6. a verifier (scripts/evidence/verifier-wallet.mjs) rejects the old credential (credential_revoked) and accepts
 *      the new one.
 *
 * Screenshots for docs/dev-log/evidence/s4-reissue-guide.md: set REISSUE_SCREENSHOTS to a folder (absolute path) and the run saves
 * the s4-reis-*.png files there; without it nothing is saved.
 */
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Browser, type Locator, type Page } from '@playwright/test';
import { createTestClient, type HeldCredential } from '../../scripts/evidence/wallet-client.mjs';
import { loadRequest, present } from '../../scripts/evidence/verifier-wallet.mjs';

const SHOTS = process.env.REISSUE_SCREENSHOTS ?? '';
/** An evidence screenshot, only when REISSUE_SCREENSHOTS names a folder. */
async function shot(target: Page | Locator, name: string) {
  if (!SHOTS) return;
  const path = join(SHOTS, `${name}.png`);
  if ('goto' in target) await target.screenshot({ path, fullPage: true });
  else await target.screenshot({ path });
}

const PASSWORD = process.env.UNIVAULT_E2E_PASSWORD ?? '';
const API = process.env.E2E_API_BASE_URL ?? 'http://localhost:4100/api/v1';
const ORIGIN = new URL(API).origin;
const DEVICE_NOTE =
  "UniVault cannot show which phone held a credential — each credential has its own key so holders can't be tracked. Select the credentials the holder says were on the lost phone.";

const client = createTestClient({
  origin: ORIGIN,
  password: PASSWORD,
  seedFile: fileURLToPath(new URL('../../backend/seed-data/employees.json', import.meta.url)),
  prefix: 'REIS',
});

type Held = HeldCredential & { jwk: { kty: string; crv: string; x: string; y: string } };

/** As scripts/perf/nfr07-lib.mjs (the device-recovery demo uses the same). */
const VERIFIER_STAFF = 'verifier-officer@bank-a.example';
const TEMPLATE_ID = 'employment-verification';
const TERMINAL = new Set(['verified', 'rejected', 'declined', 'expired', 'cancelled']);
/** Spaces calls under the wallet endpoints' rate limits. */
function pacer(intervalMs: number) {
  let last = -Infinity;
  return async () => {
    const wait = last + intervalMs - performance.now();
    if (wait > 0) await new Promise((done) => setTimeout(done, wait));
    last = performance.now();
  };
}

/** RFC 7638 thumbprint of an EC P-256 public key. */
const thumbprint = (jwk: Held['jwk']) =>
  createHash('sha256')
    .update(JSON.stringify({ crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y }))
    .digest('base64url');

async function signedIn(browser: Browser, email: string, path: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await page.goto(path);
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  return page;
}

const walletPace = pacer(1100);
const statusPace = pacer(550);

/** One verification of `held` with the Employment template: the stored outcome and first reason code. */
async function verification(held: Held) {
  const login = await fetch(`${API}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: VERIFIER_STAFF, password: PASSWORD, portal: 'verifier' }),
  });
  expect(login.status).toBe(200);
  const verifier = {
    Authorization: `Bearer ${((await login.json()) as { accessToken: string }).accessToken}`,
  };
  const created = await fetch(`${API}/verifier/sessions`, {
    method: 'POST',
    headers: { ...verifier, 'Content-Type': 'application/json' },
    body: JSON.stringify({ templateId: TEMPLATE_ID }),
  });
  expect(created.status).toBe(201);
  const session = (await created.json()) as { sessionId: string; qrContent: string };
  await walletPace();
  const { status, request } = await loadRequest(
    new URL(session.qrContent).searchParams.get('request_uri') ?? '',
    ORIGIN,
  );
  expect(status).toBe(200);
  if (!request) throw new Error('no request object');
  await walletPace();
  // the Employment template has no optional claims: every claim the query names
  const claims = (request.dcql_query.credentials[0]?.claims ?? []).map((c) => c.path[0]!);
  await present(request, held, claims);
  for (let poll = 0; poll < 20; poll += 1) {
    await statusPace();
    const res = await fetch(`${API}/verifier/sessions/${session.sessionId}/status`, {
      headers: verifier,
    });
    if (res.status === 200 && TERMINAL.has(((await res.json()) as { state: string }).state)) break;
  }
  const result = await fetch(`${API}/verifier/sessions/${session.sessionId}/result`, {
    headers: verifier,
  });
  const body = (await result.json()) as { outcome: string; reasonCode: string | null };
  return { outcome: body.outcome, reason: body.reasonCode ?? '' };
}

test('officer opens, another admin corrects and approves, a NEW key collects: old rejected, new accepted', async ({
  browser,
}) => {
  test.setTimeout(150_000);
  expect(PASSWORD, 'playwright.config.ts sets UNIVAULT_E2E_PASSWORD').not.toBe('');

  // 1 the old phone
  const officerToken = await client.loginAs('officer');
  const oldPhone = (await client.collect(await client.pending(officerToken), officerToken)) as Held;
  const detail = await client.http('GET', `/credentials/${oldPhone.id}`, { token: officerToken });
  const reference = (detail.body as { holder: { externalRef: string } }).holder.externalRef;
  expect((await verification(oldPhone)).outcome).toBe('accepted');

  // 2 the officer opens the case, holder first
  const officer = await signedIn(
    browser,
    'officer@serendib-trading.example',
    '/recovery-cases/new',
  );
  await officer.getByLabel('Find the holder').fill(reference);
  await officer.getByLabel('Find the holder').press('Enter');
  await officer.getByRole('button', { name: /^Choose / }).click();
  await expect(officer.getByTestId('recovery-no-device-note')).toHaveText(DEVICE_NOTE);
  const box = officer.getByRole('checkbox', { name: new RegExp(oldPhone.id.slice(0, 8)) });
  await expect(box).toBeChecked();
  await shot(officer, 's4-reis-open-case-selection');
  await shot(officer.getByTestId('recovery-no-device-note'), 's4-reis-no-device-note');
  await officer.getByLabel(/How you checked who they are/).selectOption('in_person_id_document');
  await officer.getByLabel(/Your reference/).fill('DESK-E2E-0001');
  await officer.getByRole('button', { name: 'Open case' }).click();
  await officer.waitForURL(/\/recovery-cases\/[0-9a-f-]{36}$/);
  const caseId = officer.url().split('/').pop()!;
  await expect(officer.getByTestId('recovery-case-status')).toHaveText('Waiting for approval');
  await expect(officer.getByRole('button', { name: 'Approve' })).toBeDisabled();

  // 3 another person (an administrator) corrects a detail and approves
  const admin = await signedIn(
    browser,
    'admin@serendib-trading.example',
    `/recovery-cases/${caseId}`,
  );
  await expect(admin.getByTestId('recovery-holder-summary')).toContainText(reference);
  await shot(admin.getByTestId('recovery-holder-summary'), 's4-reis-holder-summary');
  await admin.getByRole('button', { name: /^Update details of the / }).click();
  const form = admin.getByRole('form', { name: 'Update details' });
  await form.getByLabel(/Designation/).fill('Senior Logistics Coordinator');
  await shot(admin, 's4-reis-approve-update-details');
  await form.getByRole('button', { name: 'Save details' }).click();
  await expect(admin.getByTestId('recovery-pending-corrections')).toHaveText(
    'Updated at approval: Designation',
  );
  await admin.getByRole('button', { name: 'Approve', exact: true }).click();
  const approved = admin.waitForResponse(
    (res) =>
      res.request().method() === 'POST' && res.url() === `${API}/recovery-cases/${caseId}/approve`,
  );
  await admin.getByRole('button', { name: 'Approve and switch off' }).click();
  const answer = (await (await approved).json()) as {
    offers: { qrContent: string; replacementCredentialId: string }[];
  };
  await expect(admin.getByRole('img', { name: /Offer QR code of the new/ })).toBeVisible();
  await expect(admin.getByTestId('recovery-offer-state')).toContainText('Waiting for the holder');
  await officer.goto('/recovery-cases?queue=waiting_for_holder');
  await expect(officer.getByRole('table', { name: 'Recovery cases' })).toContainText(reference);
  await shot(officer, 's4-reis-waiting-holder');

  // 4 the NEW phone collects with a NEW key (the e2e offer lives 15 s)
  const offer = answer.offers[0]!;
  const newKey = client.newKey();
  const collected = await client.receive(client.codeOf(offer.qrContent), newKey);
  if (!collected.ok)
    throw new Error(`the replacement was not issued (${collected.status} ${collected.error})`);
  const newPhone = { id: offer.replacementCredentialId, ...collected.held } as Held;
  expect(thumbprint(newPhone.jwk)).not.toBe(thumbprint(oldPhone.jwk));

  // 5 completed: the new key's fingerprint, the old credential revoked and replaced
  await admin.reload();
  await expect(admin.getByTestId('recovery-case-status')).toHaveText('Completed');
  await expect(admin.getByTestId('recovery-key-fingerprint')).toHaveText(
    thumbprint(newPhone.jwk).slice(0, 8),
  );
  await expect(admin.getByTestId('recovery-replaced-by')).toHaveText(
    `${oldPhone.id.slice(0, 8)} is replaced by ${newPhone.id.slice(0, 8)}`,
  );
  await expect(admin.getByTestId('recovery-timeline')).toContainText('Details updated');
  await expect(admin.getByTestId('recovery-timeline')).toContainText('Designation');
  await shot(admin, 's4-reis-completed-new-key');
  await shot(admin.getByTestId('recovery-timeline'), 's4-reis-timeline');
  if (SHOTS) {
    // the case page at 360 px (phone width): one column, nothing cut off
    await admin.setViewportSize({ width: 360, height: 800 });
    const overflow = await admin.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    await shot(admin, 's4-reis-completed-360');
    await admin.setViewportSize({ width: 1280, height: 720 });
  }
  const old = await client.http('GET', `/credentials/${oldPhone.id}`, { token: officerToken });
  expect(old.body).toMatchObject({
    status: 'revoked',
    revocationReason: 'device_lost',
    replacedByCredentialId: newPhone.id,
  });

  // 6 the verifier: old rejected, new accepted
  expect(await verification(oldPhone)).toEqual({
    outcome: 'rejected',
    reason: 'credential_revoked',
  });
  expect((await verification(newPhone)).outcome).toBe('accepted');

  // the queues moved: the case is in Completed
  await officer.goto('/recovery-cases?queue=completed');
  await expect(officer.getByRole('table', { name: 'Recovery cases' })).toContainText(reference);
  await officer.goto('/recovery-cases');
  await expect(officer.getByRole('table', { name: 'Recovery cases' })).toContainText(reference);
  await shot(officer, 's4-reis-queues');
  if (SHOTS) {
    await admin.goto('/recovery-cases');
    await admin.getByRole('button', { name: 'Export' }).click();
    await expect(admin.getByRole('dialog', { name: 'Export recovery cases' })).toBeVisible();
    await shot(admin, 's4-reis-export');
  }
  await officer.context().close();
  await admin.context().close();
});
