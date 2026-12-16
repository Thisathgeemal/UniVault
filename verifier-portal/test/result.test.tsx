/**
 * The result page (/sessions/:id/result, verifier-portal.md §6.6): the banner, the five checks in their fixed order
 * with sub-checks and words, the shared details (optional ones not shared), each check failing, an inconsistent
 * payload shown as Rejected without claims (defence in depth), expired and unavailable details, 404 / 409 / an error
 * with retry, Back, the same reason words on the live screen, the history and here, accessibility, Sinhala, and no
 * claim value in the console or browser storage.
 */
import { screen, waitFor, within } from '@testing-library/react';
import { formatColomboDateTime } from '@univault/portal-core';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { en, i18n, si } from '../src/i18n/index.js';
import { isAccepted, orderedChecks } from '../src/verify/result-checks.js';
import { CHECK_IDS, type CheckId } from '../src/verify/reason-texts.js';
import { resultPath, sessionPath } from '../src/verify/session-states.js';
import {
  addSession,
  API,
  errorBody,
  historyEvents,
  historyItem,
  mockCheck,
  moveSession,
  OFFICER,
  rejectedBody,
  RESULT_CLAIMS,
  resultBody,
  results,
  server,
  sessions,
} from './mock-backend.js';
import { renderApp } from './render-app.js';

const text = en.result;
const ID = '0000aaaa-0000-4000-8000-000000000001';
afterEach(() => vi.restoreAllMocks());

const serve = (body: unknown, status = 200) => results.set(ID, { status, body });
async function open(path = resultPath(ID)) {
  const view = renderApp(path, { signedInAs: OFFICER });
  await screen.findByRole('heading', { level: 1 });
  return view;
}
const banner = () => document.querySelector<HTMLElement>('[data-result-banner]')!;
const checkItem = (id: CheckId) => document.querySelector<HTMLElement>(`[data-check="${id}"]`)!;
const checklist = () => screen.getByRole('list', { name: text.checks.heading });

describe('an accepted result', () => {
  it('banner: Accepted, template, issuer with the verified badge, credential type, local time, reference; focus on it', async () => {
    serve(resultBody(ID));
    await open();
    const heading = await screen.findByRole('heading', { level: 2, name: text.accepted });
    expect(banner()).toHaveAttribute('data-result-banner', 'accepted');
    expect(banner()).toHaveAttribute('data-status', 'valid');
    expect(banner().querySelector('svg')).not.toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(heading));
    const facts = within(banner());
    expect(facts.getByText('Employment verification (version 1)')).toBeInTheDocument();
    expect(facts.getByText('Serendib Trading (Demo)')).toBeInTheDocument();
    expect(facts.getByText(text.issuerVerified)).toBeInTheDocument();
    expect(await facts.findByText('Employment credential')).toBeInTheDocument();
    const time = formatColomboDateTime('2026-12-03T04:30:00.000Z', 'en');
    expect(facts.getByText(`${time} (+05:30)`)).toBeInTheDocument();
    expect(facts.getByText(ID.slice(0, 8).toUpperCase())).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: text.whatFailed })).toBeNull();
  });

  it('the five checks in the fixed order, each Passed with its words, sub-checks behind a disclosure', async () => {
    // the payload's order does not matter
    serve(resultBody(ID, { checks: [...resultBody(ID).checks].reverse() }));
    await open();
    await screen.findByRole('heading', { level: 2, name: text.accepted });
    const items = within(checklist())
      .getAllByRole('listitem')
      .filter((li) => li.hasAttribute('data-check'));
    expect(items.map((li) => li.getAttribute('data-check'))).toEqual([...CHECK_IDS]);
    for (const id of CHECK_IDS) {
      expect(checkItem(id)).toHaveTextContent(
        `${text.checks.names[id]}: ${text.checks.status.passed}`,
      );
      expect(checkItem(id)).toHaveTextContent(text.checks.passed[id]);
    }
    const details = within(checkItem('holder_binding')).getByText(
      text.checks.details.replace('{{check}}', text.checks.names.holder_binding),
    );
    expect(details.tagName).toBe('SUMMARY');
    expect(checkItem('holder_binding').querySelectorAll('[data-sub-check]')).toHaveLength(10);
    expect(
      within(checkItem('holder_binding')).getByText(
        `${text.checks.sub.nonce}: ${text.checks.status.passed}`,
      ),
    ).toBeInTheDocument();
  });

  it('a Sinhala name and designation issued by the issuer portal are shown exactly, in both languages (Decision 094)', async () => {
    const claims = {
      ...RESULT_CLAIMS,
      full_name: 'කසුන් ජයසූරිය',
      designation: 'ජ\u0dca\u200dයෙෂ්ඨ මෘදුකාංග ඉංජිනේරු',
    };
    serve(resultBody(ID, { disclosedClaims: claims }));
    await open();
    const table = await screen.findByRole('table', { name: text.attributes.caption });
    expect(within(table).getByText(claims.full_name)).toBeInTheDocument();
    expect(within(table).getByText(claims.designation)).toBeInTheDocument();
    await i18n.changeLanguage('si');
    expect(
      await screen.findByRole('table', { name: si.result.attributes.caption }),
    ).toHaveTextContent(claims.full_name);
  });

  it('the shared details with their labels; an optional one not shared says so; the retention notice', async () => {
    serve(resultBody(ID));
    await open();
    const table = await screen.findByRole('table', { name: text.attributes.caption });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows.map((r) => [...r.children].map((c) => c.textContent))).toEqual([
      ['Full name', RESULT_CLAIMS.full_name],
      ['Employee ID', RESULT_CLAIMS.employee_id],
      ['Designation', RESULT_CLAIMS.designation],
      ['Nationality', text.attributes.notShared],
    ]);
    const until = formatColomboDateTime('2026-12-04T04:30:00.000Z', 'en');
    expect(
      screen.getByText(text.attributes.retention.replace('{{date}}', `${until} (+05:30)`)),
    ).toBeInTheDocument();
  });

  it('a yes/no value is a word; an unverified issuer has no badge; an unknown type is said plainly', async () => {
    serve(
      resultBody(ID, {
        disclosedClaims: { ...RESULT_CLAIMS, designation: true },
        issuer: { id: null, name: null, verified: false },
        credentialType: null,
      }),
    );
    await open();
    await screen.findByRole('heading', { level: 2, name: text.accepted });
    expect(
      screen.getByRole('row', { name: `Designation ${text.attributes.yes}` }),
    ).toBeInTheDocument();
    expect(within(banner()).getByText(text.issuerUnknown)).toBeInTheDocument();
    expect(within(banner()).queryByText(text.issuerVerified)).toBeNull();
    expect(within(banner()).getByText(text.credentialTypeUnknown)).toBeInTheDocument();
  });
});

describe('a rejected result', () => {
  const FAILURES: [CheckId, string, string][] = [
    ['issuer_signature', 'invalid_signature', en.reasons.issuer_signature.invalid_signature],
    [
      'credential_integrity',
      'invalid_disclosure',
      en.reasons.credential_integrity.invalid_disclosure,
    ],
    ['holder_binding', 'wrong_nonce', en.reasons.holder_binding.wrong_nonce],
    ['revocation_status', 'credential_revoked', en.reasons.revocation_status.credential_revoked],
    ['policy', 'extra_claim', en.reasons.policy.extra_claim],
  ];
  it.each(FAILURES)(
    '%s failed (%s): Rejected, "What failed" first, the later checks not checked, no details',
    async (check, code, words) => {
      serve(rejectedBody(ID, check, code));
      await open();
      await screen.findByRole('heading', { level: 2, name: text.rejected });
      expect(banner()).toHaveAttribute('data-status', 'revoked');
      const summary = screen.getByTestId('what-failed');
      expect(summary).toHaveTextContent(`${text.checks.names[check]}: ${words}`);
      // "What failed" comes before the checklist
      const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
      expect(headings.indexOf(text.whatFailed)).toBeLessThan(headings.indexOf(text.checks.heading));
      expect(checkItem(check)).toHaveAttribute('data-check-status', 'failed');
      expect(checkItem(check)).toHaveTextContent(`${text.checks.status.failed}`);
      expect(checkItem(check)).toHaveTextContent(words);
      for (const later of CHECK_IDS.slice(CHECK_IDS.indexOf(check) + 1)) {
        expect(checkItem(later)).toHaveAttribute('data-check-status', 'not_checked');
        expect(checkItem(later)).toHaveTextContent(text.checks.notChecked);
      }
      expect(screen.getByText(text.attributes.rejected)).toBeInTheDocument();
      expect(screen.queryByRole('table')).toBeNull();
    },
  );

  it('a code the portal does not know: the generic words', async () => {
    serve(rejectedBody(ID, 'policy', 'a_code_from_a_newer_backend'));
    await open();
    await screen.findByRole('heading', { level: 2, name: text.rejected });
    expect(screen.getByTestId('what-failed')).toHaveTextContent(en.reasons.generic);
  });

  it('the failed sub-check shows its reason; the others say Passed or Not checked', async () => {
    serve(rejectedBody(ID, 'holder_binding', 'key_binding_stale'));
    await open();
    await screen.findByRole('heading', { level: 2, name: text.rejected });
    const subs = [...checkItem('holder_binding').querySelectorAll('[data-sub-check]')].map(
      (li) => li.textContent,
    );
    expect(subs[0]).toBe(
      `${text.checks.sub.key_binding}: ${text.checks.status.failed} – ${en.reasons.holder_binding.key_binding_stale}`,
    );
    expect(subs[1]).toBe(`${text.checks.sub.holder_key}: ${text.checks.status.not_checked}`);
  });
});

describe('defence in depth: Accepted only when the outcome AND every check say so', () => {
  it.each<[string, Record<string, unknown>]>([
    [
      'accepted with a failed check',
      {
        checks: resultBody(ID).checks.map((c, i) =>
          i === 3 ? mockCheck('revocation_status', 'failed', 'credential_revoked') : c,
        ),
      },
    ],
    [
      'accepted with a check not checked',
      {
        checks: resultBody(ID).checks.map((c, i) =>
          i === 4 ? mockCheck('policy', 'not_checked') : c,
        ),
      },
    ],
    ['accepted with a check missing', { checks: resultBody(ID).checks.slice(0, 4) }],
    [
      'accepted with a check twice',
      { checks: [...resultBody(ID).checks.slice(0, 4), mockCheck('issuer_signature')] },
    ],
  ])('%s: shown as Rejected, no claim anywhere on the page', async (_label, changes) => {
    serve(resultBody(ID, changes));
    await open();
    await screen.findByRole('heading', { level: 2, name: text.rejected });
    expect(banner()).toHaveAttribute('data-result-banner', 'rejected');
    expect(screen.getByText(text.attributes.rejected)).toBeInTheDocument();
    for (const value of Object.values(RESULT_CLAIMS))
      expect(document.body).not.toHaveTextContent(value);
  });

  it('the rule itself, and the order of checks with one missing', () => {
    const passed = CHECK_IDS.map((id) => mockCheck(id));
    expect(isAccepted({ outcome: 'accepted', checks: passed as never })).toBe(true);
    expect(isAccepted({ outcome: 'rejected', checks: passed as never })).toBe(false);
    expect(orderedChecks(passed.slice(1) as never).map((c) => [c.id, c.status])[0]).toEqual([
      'issuer_signature',
      'not_checked',
    ]);
  });
});

describe('details that are gone', () => {
  it.each<[string, Record<string, unknown>, string]>([
    ['expired', { disclosedClaims: null, disclosuresExpired: true }, text.attributes.expired],
    [
      'unavailable (not decryptable)',
      { disclosedClaims: null, disclosuresUnavailable: true },
      text.attributes.unavailable,
    ],
    ['no claims without a flag', { disclosedClaims: null }, text.attributes.unavailable],
  ])('%s: the words, no table, still Accepted', async (_label, changes, words) => {
    serve(resultBody(ID, changes));
    await open();
    await screen.findByRole('heading', { level: 2, name: text.accepted });
    expect(screen.getByText(words)).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
  });
});

describe('loading problems', () => {
  it('404: not found, with Back to the live screen', async () => {
    serve({ error: { code: 'VERIFICATION_SESSION_NOT_FOUND', message: 'x', requestId: 'r' } }, 404);
    const { user, location } = await open();
    expect(
      await screen.findByRole('heading', { level: 1, name: text.notFound.title }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: text.back }));
    await waitFor(() => expect(location()).toBe(sessionPath(ID)));
  });

  it('409: no result yet, with a link to the live screen', async () => {
    serve(
      {
        error: {
          code: 'VERIFICATION_RESULT_NOT_AVAILABLE',
          message: 'x',
          requestId: 'r',
          details: { status: 'pending' },
        },
      },
      409,
    );
    await open();
    expect(
      await screen.findByRole('heading', { level: 1, name: text.notFinished.title }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: text.notFinished.live })).toHaveAttribute(
      'href',
      sessionPath(ID),
    );
  });

  it('another error: a problem with Try again, which loads the result', async () => {
    serve({ error: { code: 'INTERNAL', message: 'x', requestId: 'r' } }, 500);
    const { user } = await open();
    expect(await screen.findByText(text.loadFailed)).toBeInTheDocument();
    serve(resultBody(ID));
    await user.click(screen.getByRole('button', { name: /try again/i }));
    expect(
      await screen.findByRole('heading', { level: 2, name: text.accepted }),
    ).toBeInTheDocument();
  });
});

describe('the same reason words on the live screen, the history and the result page', () => {
  it('wrong_audience reads the same on all three', async () => {
    const words = en.reasons.holder_binding.wrong_audience;
    // the history and the result page
    const item = historyItem({ state: 'rejected', result: 'rejected' });
    historyEvents.set(item.id, [
      { fromState: null, toState: 'pending', reasonCode: null, at: item.createdAt },
      {
        fromState: 'pending',
        toState: 'rejected',
        reasonCode: 'wrong_audience',
        at: item.completedAt,
      },
    ]);
    results.set(item.id, {
      status: 200,
      body: rejectedBody(item.id, 'holder_binding', 'wrong_audience'),
    });
    const history = renderApp(`/history/${item.id}`, { signedInAs: OFFICER });
    expect(await screen.findByText(words)).toBeInTheDocument();
    await history.user.click(screen.getByRole('link', { name: en.verify.actions.viewResult }));
    expect(await screen.findByTestId('what-failed')).toHaveTextContent(words);
    history.unmount();
    // the live screen of a session the server rejected
    addSession({ state: 'response_received' });
    moveSession(sessions.length - 1, 'rejected', 'wrong_audience');
    renderApp(sessionPath(sessions.at(-1)!.sessionId), { signedInAs: OFFICER });
    expect(await screen.findByText(words)).toBeInTheDocument();
  });
});

describe('Back', () => {
  it('opened directly: Back goes to the live screen', async () => {
    serve(resultBody(ID));
    const { user, location } = await open();
    await user.click(await screen.findByRole('link', { name: text.back }));
    await waitFor(() => expect(location()).toBe(sessionPath(ID)));
  });
});

describe('accessibility and Sinhala', () => {
  it('headings, the checklist as a list with words for every status, the table with headers, narrow screens', async () => {
    serve(rejectedBody(ID, 'revocation_status', 'credential_revoked'));
    await open();
    await screen.findByRole('heading', { level: 2, name: text.rejected });
    expect(screen.getByRole('heading', { level: 1, name: text.title })).toBeInTheDocument();
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual([
      text.rejected,
      text.whatFailed,
      text.checks.heading,
      en.activity.heading, // the activity check (Decision 088): after the checks
      text.attributes.heading,
    ]);
    for (const id of CHECK_IDS) {
      const item = checkItem(id);
      // the status is in words, the icon is decorative
      expect(item.textContent).toMatch(
        new RegExp(
          `(${text.checks.status.passed}|${text.checks.status.failed}|${text.checks.status.not_checked})`,
        ),
      );
      for (const svg of item.querySelectorAll('svg'))
        expect(svg).toHaveAttribute('aria-hidden', 'true');
    }
    // the facts stack on narrow screens (one column below sm)
    expect(banner().querySelector('dl')).toHaveClass('grid', 'sm:grid-cols-[auto_1fr]');
  });

  it('the table scrolls on its own on a narrow screen and has column and row headers', async () => {
    serve(resultBody(ID));
    await open();
    const table = await screen.findByRole('table');
    expect(table.parentElement).toHaveClass('overflow-x-auto');
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((h) => h.textContent),
    ).toEqual([text.attributes.detail, text.attributes.value]);
    expect(within(table).getAllByRole('rowheader')).toHaveLength(4);
  });

  it('in Sinhala: the banner, the checks, the reasons and the labels', async () => {
    await i18n.changeLanguage('si');
    serve(rejectedBody(ID, 'policy', 'missing_claim'));
    renderApp(resultPath(ID), { signedInAs: OFFICER });
    expect(
      await screen.findByRole('heading', { level: 2, name: si.result.rejected }),
    ).toBeInTheDocument();
    expect(screen.getByTestId('what-failed')).toHaveTextContent(si.reasons.policy.missing_claim);
    expect(checkItem('policy')).toHaveTextContent(si.result.checks.names.policy);
    expect(within(banner()).getByText(`${si.result.template}`)).toBeInTheDocument();
  });
});

describe('status at the time of verification (Decision 061)', () => {
  const evidence = () => document.querySelector<HTMLElement>('[data-status-evidence]');
  const statusText = text.statusEvidence;
  const at = '2026-12-03T04:29:58.000Z';
  const localTime = () => `${formatColomboDateTime(at, 'en')} (+05:30)`;
  const revoked = (status: unknown, reason = 'credential_revoked') => ({
    ...rejectedBody(ID, 'revocation_status', reason),
    status,
  });

  it('live, active: the label, "Status checked at <local time, +05:30> (live)", the limit; no age', async () => {
    serve(
      resultBody(ID, {
        status: {
          result: 'active',
          source: 'live',
          checkedAt: at,
          ageSeconds: 0,
          maxAgeSeconds: 60,
        },
      }),
    );
    await open();
    await screen.findByRole('heading', { level: 2, name: text.accepted });
    const row = within(checkItem('revocation_status'));
    expect(evidence()).toHaveAttribute('data-status-evidence', 'active');
    expect(row.getByText(statusText.heading)).toBeInTheDocument();
    expect(row.getByText('Status: Active')).toBeInTheDocument();
    expect(row.getByText(`Status checked at ${localTime()} (live)`)).toBeInTheDocument();
    expect(row.getByText('Status checked at', { exact: false }).closest('time')).toHaveAttribute(
      'datetime',
      at,
    );
    expect(row.getByText('Must be no older than 60 seconds.')).toBeInTheDocument();
    expect(row.getByText(statusText.unchanged)).toBeInTheDocument();
    expect(document.querySelector('[data-status-age]')).toBeNull();
    // only in the revocation row
    expect(checkItem('issuer_signature').querySelector('[data-status-evidence]')).toBeNull();
  });

  it('stale: the age and the limit (cached)', async () => {
    serve(
      revoked(
        { result: 'stale', source: 'cached', checkedAt: at, ageSeconds: 301, maxAgeSeconds: 300 },
        'status_stale',
      ),
    );
    await open();
    await screen.findByRole('heading', { level: 2, name: text.rejected });
    const row = within(checkItem('revocation_status'));
    expect(row.getByText('Status: Too old to rely on')).toBeInTheDocument();
    expect(row.getByText(`Status checked at ${localTime()} (cached)`)).toBeInTheDocument();
    expect(row.getByText('It was 301 seconds old when it was checked.')).toBeInTheDocument();
    expect(row.getByText('Must be no older than 300 seconds.')).toBeInTheDocument();
    expect(row.getByText(en.reasons.revocation_status.status_stale)).toBeInTheDocument();
  });

  it('revoked (signed list): the result, the time, the limit', async () => {
    serve(
      revoked({
        result: 'revoked',
        source: 'signed_list',
        checkedAt: at,
        ageSeconds: 2,
        maxAgeSeconds: 300,
      }),
    );
    await open();
    await screen.findByRole('heading', { level: 2, name: text.rejected });
    const row = within(checkItem('revocation_status'));
    expect(row.getByText('Status: Revoked')).toBeInTheDocument();
    expect(
      row.getByText(`Status checked at ${localTime()} (signed status list)`),
    ).toBeInTheDocument();
    expect(document.querySelector('[data-status-age]')).toBeNull();
  });

  it.each<[string, string, string]>([
    ['unknown', 'credential_status_unknown', 'Status: No status on record'],
    ['unavailable', 'status_unavailable', 'Status: Could not be checked'],
  ])(
    '%s without a lookup answer: says no answer was received, still the limit',
    async (result, reason, line) => {
      serve(
        revoked(
          { result, source: null, checkedAt: null, ageSeconds: null, maxAgeSeconds: 60 },
          reason,
        ),
      );
      await open();
      await screen.findByRole('heading', { level: 2, name: text.rejected });
      const row = within(checkItem('revocation_status'));
      expect(evidence()).toHaveAttribute('data-status-evidence', result);
      expect(row.getByText(line)).toBeInTheDocument();
      expect(row.getByText(statusText.noLookup)).toBeInTheDocument();
      expect(row.getByText('Must be no older than 60 seconds.')).toBeInTheDocument();
      expect(row.queryByText(/Status checked at/)).toBeNull();
    },
  );

  it.each(['superseded', 'expired'] as const)('%s: its words', async (result) => {
    serve(revoked({ result, source: 'live', checkedAt: at, ageSeconds: 0, maxAgeSeconds: 300 }));
    await open();
    await screen.findByRole('heading', { level: 2, name: text.rejected });
    expect(
      within(checkItem('revocation_status')).getByText(`Status: ${statusText.results[result]}`),
    ).toBeInTheDocument();
  });

  it('a result recorded before the evidence existed: "no status details were recorded"', async () => {
    serve(resultBody(ID, { status: null }));
    await open();
    await screen.findByRole('heading', { level: 2, name: text.accepted });
    expect(evidence()).toHaveAttribute('data-status-evidence', 'none');
    expect(screen.getByText(statusText.notRecorded)).toBeInTheDocument();
  });

  it('an older backend without the field: the same', async () => {
    const { status: _status, ...older } = resultBody(ID);
    serve(older);
    await open();
    await screen.findByRole('heading', { level: 2, name: text.accepted });
    expect(screen.getByText(statusText.notRecorded)).toBeInTheDocument();
  });

  it('not checked (no issuer to ask): nothing about the status', async () => {
    serve({ ...rejectedBody(ID, 'issuer_signature', 'unknown_issuer'), status: null });
    await open();
    await screen.findByRole('heading', { level: 2, name: text.rejected });
    expect(evidence()).toBeNull();
    expect(screen.queryByText(statusText.notRecorded)).toBeNull();
  });

  it('in Sinhala: the label, the line, the source and the limit', async () => {
    await i18n.changeLanguage('si');
    serve(
      revoked(
        { result: 'stale', source: 'live', checkedAt: at, ageSeconds: 90, maxAgeSeconds: 60 },
        'status_stale',
      ),
    );
    renderApp(resultPath(ID), { signedInAs: OFFICER });
    await screen.findByRole('heading', { level: 2, name: si.result.rejected });
    const row = checkItem('revocation_status');
    const ss = si.result.statusEvidence;
    expect(row).toHaveTextContent(ss.heading);
    expect(row).toHaveTextContent(ss.result.replace('{{result}}', ss.results.stale));
    expect(row).toHaveTextContent(ss.sources.live);
    expect(row).toHaveTextContent(ss.limit.replace('{{seconds}}', '60'));
    expect(row).toHaveTextContent(ss.age.replace('{{seconds}}', '90'));
    expect(row).toHaveTextContent(ss.unchanged);
    expect(row.textContent).toMatch(/[\u0D80-\u0DFF]/);
  });
});

describe('claims never leave the page', () => {
  it('no claim value in the console, localStorage or sessionStorage', async () => {
    const consoleCalls: unknown[][] = [];
    for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const)
      vi.spyOn(console, method).mockImplementation(
        (...args: unknown[]) => void consoleCalls.push(args),
      );
    const local = vi.spyOn(Storage.prototype, 'setItem');
    serve(resultBody(ID));
    await open();
    await screen.findByText(RESULT_CLAIMS.full_name);
    const values = Object.values(RESULT_CLAIMS);
    const written = JSON.stringify([consoleCalls, local.mock.calls]);
    for (const value of values) expect(written).not.toContain(value);
    for (const store of [window.localStorage, window.sessionStorage])
      for (let i = 0; i < store.length; i += 1)
        for (const value of values) expect(store.getItem(store.key(i)!)).not.toContain(value);
  });

  it('the result is not kept after the page (gcTime 0)', async () => {
    serve(resultBody(ID));
    const { queryClient, router } = await open();
    await screen.findByText(RESULT_CLAIMS.full_name);
    await router.navigate(sessionPath(ID));
    await waitFor(() =>
      expect(
        queryClient.getQueryCache().find({ queryKey: ['verifier', 'sessions', 'result', ID] }),
      ).toBeUndefined(),
    );
  });
});

describe('values and facts the backend may send in other shapes', () => {
  it('Yes / No, numbers and other values as text; a required claim missing = unavailable; no retention date', async () => {
    serve(
      resultBody(ID, {
        template: {
          ...resultBody(ID).template,
          claims: [
            { name: 'over_18', label: { en: 'Over 18', si: 'වයස 18ට වැඩි' }, required: true },
            { name: 'years', label: { en: 'Years', si: 'වසර' }, required: true },
            { name: 'extra', label: { en: 'Extra', si: 'අමතර' }, required: true },
            { name: 'missing', label: { en: 'Missing', si: 'නැත' }, required: true },
          ],
        },
        disclosedClaims: { over_18: false, years: 7, extra: { a: 1 } },
        retentionExpiresAt: null,
      }),
    );
    await open();
    const table = await screen.findByRole('table', { name: text.attributes.caption });
    const row = (name: string) => within(table).getByRole('rowheader', { name }).closest('tr')!;
    expect(row('Over 18')).toHaveTextContent(text.attributes.no);
    expect(row('Years')).toHaveTextContent('7');
    expect(row('Extra')).toHaveTextContent('{"a":1}');
    expect(row('Missing')).toHaveTextContent(text.attributes.unavailable);
    expect(screen.queryByText(/deleted automatically/)).toBeNull();
  });

  it('templates not loaded or the type unknown: the credential type as sent', async () => {
    server.use(
      http.get(`${API}/verifier/templates`, () =>
        HttpResponse.json(errorBody('INTERNAL', 'x'), { status: 500 }),
      ),
    );
    serve(resultBody(ID, { credentialType: 'urn:example:vct:Unknown:1' }));
    await open();
    await screen.findByRole('heading', { level: 2, name: text.accepted });
    expect(within(banner()).getByText('urn:example:vct:Unknown:1')).toBeInTheDocument();
  });
});
