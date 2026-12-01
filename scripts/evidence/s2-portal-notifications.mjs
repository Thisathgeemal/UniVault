/**
 * The staff's and the wallet's side of the portal notification evidence (started by s2-portal-notifications.ps1, not on
 * its own). Staff act in the real issuer portal in a headless Chromium; a test wallet (wallet-client.mjs) receives
 * synthetic credentials over OpenID4VCI and listens with their holder keys.
 * Codes, tokens, proofs and SD-JWTs are never printed.
 */
import { appendFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createTestClient, printable } from './wallet-client.mjs';

const part = process.argv[2];
const ORIGIN = process.env.UNIVAULT_EVIDENCE_ORIGIN;
const PORTAL = process.env.UNIVAULT_EVIDENCE_PORTAL;
const PASSWORD = process.env.SEED_STAFF_PASSWORD;
const { chromium } = createRequire(new URL('../../issuer-portal/package.json', import.meta.url))(
  '@playwright/test',
);

let unexpected = 0;
const secrets = [];
const keep = (value) => {
  secrets.push(value);
  return value;
};
const section = (title) => console.log(`\n${'='.repeat(78)}\n  ${title}\n${'='.repeat(78)}`);
const field = (name, value) => console.log(`  ${name.padEnd(28)} ${value}`);
const says = (text) => console.log(`  > ${text}`);
const check = (ok, what) => {
  if (!ok) unexpected += 1;
  console.log(`  [${ok ? 'OK' : 'UNEXPECTED'}] ${what}`);
};
/** The statuses' words are allowed: staff made the change. Whether a wallet was there is not. */
const PRESENCE = /online|offline|deliver|notif|subscri|connect|push|presence|last_?seen/i;

const client = createTestClient({
  origin: ORIGIN,
  password: PASSWORD,
  seedFile: process.env.UNIVAULT_EVIDENCE_SEED,
  keep,
  prefix: part === 'failure' ? 'PNF' : 'PNT',
});
const officer = await client.loginAs('officer');
const admin = await client.loginAs('admin');
const held = async () => client.collect(await client.pending(officer), officer);
const statusOf = async (id) => (await client.pull([id]))[0].status;
const numbers = async (token) => {
  const path = '/issuers/employer-a/notifications/stats';
  return client.http('GET', path, { token });
};

const browser = await chromium.launch();

/** Signs in to the portal in a window of its own and opens the page. */
async function portal(path, who) {
  const page = await (await browser.newContext({ locale: 'en-GB' })).newPage();
  await page.goto(`${PORTAL}${path}`);
  await page.getByLabel('Email address').fill(`${who}@serendib-trading.example`);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  return page;
}
/** Clicks the button that sends the request; the answer as the browser got it, and when it was clicked. */
async function send(page, path, button) {
  const answered = page.waitForResponse(
    (res) => res.request().method() === 'POST' && res.url().endsWith(path),
  );
  const at = Date.now();
  await button.click();
  const res = await answered;
  return { at, status: res.status(), text: await res.text() };
}
async function revokeInPortal(id) {
  const page = await portal(`/credentials/${id}`, 'admin');
  await page.getByRole('button', { name: 'Revoke', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Revoke credential' });
  await dialog.getByRole('combobox', { name: /Reason/ }).selectOption('employment_ended');
  says(`click "Revoke …'s credential" in the dialog of /credentials/${id}`);
  const button = dialog.getByRole('button', { name: /^Revoke .+'s credential$/ });
  const answer = await send(page, `/credentials/${id}/revoke`, button);
  const toast = page.getByTestId('toast-region').locator('p');
  await toast.waitFor();
  return { ...answer, message: await toast.innerText(), page };
}
const SUCCESS =
  "Credential revoked. The holder's wallet will show this immediately if it's open, or the next time it's opened.";
const event = (id) => JSON.stringify({ type: 'status-changed', credentialId: id });

try {
  if (part === 'portal') {
    section('PORTAL REVOKE -> EVENT');
    const first = await held();
    const wallet = await client.listenTo([first]);
    says(`a wallet holds ${first.id} and listens: ${wallet.messages.map(printable).join(' ')}`);
    field('signed status before', await statusOf(first.id));
    const beforeConnected = (await numbers(admin)).body;
    const revoked = await revokeInPortal(first.id);
    const afterConnected = (await numbers(admin)).body;
    const message = await wallet.message(3);
    field('HTTP status', revoked.status);
    field('event', message);
    check(message === event(first.id), 'status-changed for that id, nothing else in it');
    check(Date.now() - revoked.at < 5000, 'within 5 seconds of the click');
    field('signed status after', await statusOf(first.id));
    check((await statusOf(first.id)) === 'revoked', 'the wallet pulls "revoked", signed');
    field('portal says', revoked.message);
    check(revoked.message === SUCCESS, 'the neutral message');
    wallet.ws.close();

    section('PORTAL REISSUE -> EVENT');
    const second = await held();
    const other = await client.listenTo([second]);
    const page = await portal(`/credentials/${second.id}/reissue`, 'officer');
    await page.getByRole('combobox', { name: /Reason/ }).selectOption('details_changed');
    await page.getByRole('checkbox').check();
    says(`click "Reissue credential" on /credentials/${second.id}/reissue`);
    const reissued = await send(
      page,
      `/credentials/${second.id}/reissue`,
      page.getByRole('button', { name: 'Reissue credential' }),
    );
    const reissueEvent = await other.message(3);
    field('HTTP status', reissued.status);
    field('event', reissueEvent);
    check(reissueEvent === event(second.id), 'the id of the superseded credential');
    check(Date.now() - reissued.at < 5000, 'within 5 seconds of the click');
    field('signed status after', await statusOf(second.id));
    check((await statusOf(second.id)) === 'superseded', 'the wallet pulls "superseded", signed');
    const note = page.getByRole('note');
    await note.waitFor();
    field('portal says', await note.innerText());
    check(
      (await note.innerText()).startsWith('The previous credential will show as replaced'),
      'the note on the new offer screen',
    );
    await new Promise((resolve) => setTimeout(resolve, 300));
    check(other.messages.length === 3, 'nothing about the replacement');
    other.ws.close();

    section('STAFF RESPONSE HAS NO PRESENCE INFO (response bodies printed)');
    const third = await held();
    says('the same action on a credential whose wallet is not connected');
    const beforeAlone = (await numbers(admin)).body;
    const alone = await revokeInPortal(third.id);
    const afterAlone = (await numbers(admin)).body;
    for (const [what, text] of [
      ['a wallet was connected', revoked.text],
      ['no wallet was connected', alone.text],
      ['reissue, wallet connected', reissued.text],
    ]) {
      console.log(`\n  ${what}:`);
      console.log(
        JSON.stringify(JSON.parse(text), null, 2)
          .split('\n')
          .map((line) => `    ${line}`)
          .join('\n'),
      );
      check(!PRESENCE.test(text), 'nothing about a wallet, a delivery or a connection');
    }
    const members = (text) => Object.keys(JSON.parse(text)).join();
    check(members(revoked.text) === members(alone.text), 'the same members in both revoke answers');
    check(alone.message === revoked.message, 'the portal says the same to the staff member');

    section('STAFF COUNTERS ARE INDEPENDENT OF WALLET PRESENCE (administrators only)');
    const seen = await numbers(admin);
    says('GET /issuers/employer-a/notifications/stats');
    field('administrator', `HTTP ${seen.status} ${seen.text}`);
    check(
      Object.keys(seen.body).join() === 'eventsPublished,publishFailures' &&
        seen.body.eventsPublished === 3 &&
        seen.body.publishFailures === 0,
      'two totals; no deliveries, no connections, no ids',
    );
    const change = (before, after) =>
      JSON.stringify(
        Object.fromEntries(Object.keys(after).map((name) => [name, after[name] - before[name]])),
      );
    const connected = change(beforeConnected, afterConnected);
    const without = change(beforeAlone, afterAlone);
    field('one revoke, wallet connected', connected);
    field('one revoke, no wallet', without);
    check(
      connected === without && connected === '{"eventsPublished":1,"publishFailures":0}',
      'reading them before and after one action tells nothing about the wallet',
    );
    const refused = await numbers(officer);
    field('officer', `HTTP ${refused.status}`);
    check(refused.status === 403, 'refused for an officer');
  } else {
    section('PUBLISHER FAILURE (the action still succeeds; a pull shows revoked)');
    says('the backend was started again with a publisher that always throws');
    const credential = await held();
    const wallet = await client.listenTo([credential]);
    const revoked = await revokeInPortal(credential.id);
    field('HTTP status', revoked.status);
    field('portal says', revoked.message);
    check(
      revoked.status === 200 && revoked.message === SUCCESS,
      'the action succeeds, the message is the same',
    );
    await new Promise((resolve) => setTimeout(resolve, 1000));
    check(wallet.messages.length === 2, 'the connected wallet got no event');
    field('signed status', await statusOf(credential.id));
    check((await statusOf(credential.id)) === 'revoked', 'the wallet pulls "revoked", signed');
    const { body, text } = await numbers(admin);
    field('counters', text);
    check(body.publishFailures === 1 && body.eventsPublished === 0, 'counted as a failure');
    wallet.ws.close();
  }
} catch (err) {
  check(false, `stopped: ${err instanceof Error ? err.message.split('\n')[0] : 'unknown error'}`);
} finally {
  await browser.close();
  appendFileSync(process.env.UNIVAULT_EVIDENCE_SECRETS, `${secrets.join('\n')}\n`);
}
process.exitCode = unexpected === 0 ? 0 : 1;
