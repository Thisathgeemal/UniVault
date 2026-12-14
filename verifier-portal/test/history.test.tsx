/**
 * Verification history (/history and /history/:id, Decision 045): every result, the time with its zone, the requested
 * credential type, what administrators and officers see, each filter in the URL and in the request, the URL restoring
 * them, the debounced reference search, Load more, empty / error / not found, the timeline with its reasons, View result,
 * accessibility, Sinhala, and nothing of a claim or in browser storage.
 */
import { screen, waitFor, within } from '@testing-library/react';
import { formatColomboDateTime } from '@univault/portal-core';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { dayBound, zoneOffset, type HistoryItem } from '../src/api/history.js';
import { en, i18n, si } from '../src/i18n/index.js';
import {
  ADMIN,
  API,
  errorBody,
  historyEvents,
  historyItem,
  historyItems,
  OFFICER,
  requests,
  server,
} from './mock-backend.js';
import { renderApp } from './render-app.js';

const text = en.history;
afterEach(() => vi.restoreAllMocks());

const historyRequests = () =>
  requests
    .filter((r) => r.path.startsWith('/verifier/sessions/history'))
    .map((r) => new URL(`https://x${r.path}`).searchParams);
const lastQuery = () => historyRequests().at(-1)!;
async function open(path = '/history', who = OFFICER) {
  const view = renderApp(path, { signedInAs: who });
  await screen.findByRole('heading', { level: 1, name: en.nav.verificationHistory });
  return view;
}
const table = () => screen.getByRole('table', { name: text.caption });
const rows = () => within(table()).getAllByRole('row').slice(1); // without the heading row

// ---------------------------------------------------------------------------
describe('the list', () => {
  it('every result with its word and icon; time with the zone; template and version; reference as a link', async () => {
    const results = [
      ['verified', 'accepted'],
      ['rejected', 'rejected'],
      ['declined', 'declined'],
      ['expired', 'expired'],
      ['cancelled', 'cancelled'],
    ] as const;
    for (const [state, result] of results) historyItem({ state, result });
    await open();
    expect(await screen.findAllByRole('row')).toHaveLength(6);
    const badges = within(table())
      .getAllByText((_, el) => el?.hasAttribute('data-result') ?? false)
      .map((el) => el.textContent);
    expect(badges).toEqual(['Accepted', 'Rejected', 'Declined', 'Expired', 'Cancelled']);
    const first = within(rows()[0]!);
    const time = formatColomboDateTime('2026-12-01T04:30:00.000Z', 'en');
    expect(first.getByText(`${time} (+05:30)`)).toBeInTheDocument();
    expect(first.getByText('Employment verification (version 1)')).toBeInTheDocument();
    expect(first.getByText('Employment credential')).toBeInTheDocument();
    expect(
      first.getByRole('link', { name: historyItems[0]!.reference.toUpperCase() }),
    ).toHaveAttribute('href', `/history/${historyItems[0]!.id}`);
    // status colours for the result only, each with its icon
    const accepted = within(table()).getByText('Accepted').closest('[data-status]')!;
    expect(accepted.getAttribute('data-status')).toBe('valid');
    expect(accepted.querySelector('svg')).not.toBeNull();
  });

  it('a requested credential type says so; an unknown one and a template that is gone are named plainly', async () => {
    historyItem({
      state: 'declined',
      result: 'declined',
      credentialType: 'urn:univault:vct:KYCCredential:1',
      credentialTypeSource: 'requested',
    });
    historyItem({ credentialType: 'urn:other:vct', templateName: null });
    historyItem({ credentialType: null, credentialTypeSource: 'requested' });
    await open();
    await screen.findAllByRole('row');
    expect(within(table()).getByText('KYC credential (requested)')).toBeInTheDocument();
    expect(within(table()).getByText('urn:other:vct')).toBeInTheDocument();
    expect(within(table()).getByText(text.unknownTemplate)).toBeInTheDocument();
    expect(within(table()).getByText('Unknown type (requested)')).toBeInTheDocument();
  });

  it('an officer: no Started by column, no Started by filter; their own sessions only (the backend’s scope)', async () => {
    historyItem();
    historyItem({ by: ADMIN });
    await open('/history', OFFICER);
    await screen.findAllByRole('row');
    expect(
      within(table()).queryByRole('columnheader', { name: text.columns.startedBy }),
    ).toBeNull();
    expect(screen.queryByLabelText(text.filters.startedBy)).toBeNull();
    expect(rows()).toHaveLength(1);
    expect(requests.some((r) => r.path === '/verifier/staff')).toBe(false);
  });

  it('an administrator: the Started by column and filter; choosing a person updates the URL and the request', async () => {
    historyItem();
    historyItem({ by: ADMIN });
    const { user, location } = await open('/history', ADMIN);
    await screen.findAllByRole('row');
    expect(
      within(table()).getByRole('columnheader', { name: text.columns.startedBy }),
    ).toBeInTheDocument();
    expect(rows()).toHaveLength(2);
    expect(within(rows()[1]!).getByText(ADMIN.displayName)).toBeInTheDocument();
    const select = await screen.findByLabelText(text.filters.startedBy);
    await within(select).findByRole('option', { name: OFFICER.displayName });
    await user.selectOptions(select, OFFICER.id);
    await waitFor(() => expect(location()).toBe(`/history?createdBy=${OFFICER.id}`));
    await waitFor(() => expect(lastQuery().get('createdBy')).toBe(OFFICER.id));
    await waitFor(() => expect(rows()).toHaveLength(1));
  });

  it('the count is announced (aria-live); table with a caption and column headers', async () => {
    historyItem();
    historyItem();
    await open();
    const count = await screen.findByTestId('history-count');
    expect(count).toHaveAttribute('aria-live', 'polite');
    expect(count).toHaveTextContent('2 verifications shown');
    expect(
      within(table())
        .getAllByRole('columnheader')
        .map((h) => h.textContent),
    ).toEqual([
      text.columns.date,
      text.columns.reference,
      text.columns.template,
      text.columns.credential,
      text.columns.result,
      en.activity.column, // Decision 088
      en.activity.scoreColumn, // Decision 089
    ]);
  });

  it('small screens: cards with the same facts, each a link', async () => {
    const item = historyItem({ state: 'rejected', result: 'rejected' });
    await open('/history', ADMIN);
    const cards = within(await screen.findByRole('list', { name: text.caption }));
    const card = cards.getByRole('link');
    expect(card).toHaveAttribute('href', `/history/${item.id}`);
    expect(card).toHaveTextContent(item.reference.toUpperCase());
    expect(card).toHaveTextContent('Rejected');
    expect(card).toHaveTextContent(`${text.columns.startedBy}: ${OFFICER.displayName}`);
  });
});

// ---------------------------------------------------------------------------
describe('filters', () => {
  it('result, template and dates: each in the URL and in the request (day bounds with the offset)', async () => {
    historyItem();
    const { user, location } = await open();
    await screen.findAllByRole('row');
    await user.click(screen.getByRole('checkbox', { name: 'Rejected' }));
    await user.click(screen.getByRole('checkbox', { name: 'Declined' }));
    await waitFor(() => expect(location()).toBe('/history?result=rejected%2Cdeclined'));
    await waitFor(() => expect(lastQuery().get('result')).toBe('rejected,declined'));
    await user.click(screen.getByRole('checkbox', { name: 'Declined' }));
    await waitFor(() => expect(location()).toBe('/history?result=rejected'));

    await user.selectOptions(screen.getByLabelText(text.filters.template), 'age-verification');
    await waitFor(() => expect(lastQuery().get('templateId')).toBe('age-verification'));
    expect(location()).toContain('template=age-verification');

    const from = screen.getByLabelText(text.filters.from);
    await user.type(from, '2026-11-20');
    await user.type(screen.getByLabelText(text.filters.to), '2026-11-25');
    await waitFor(() => expect(lastQuery().get('to')).toBe('2026-11-25T23:59:59.999+05:30'));
    expect(lastQuery().get('from')).toBe('2026-11-20T00:00:00.000+05:30');
    expect(location()).toContain('from=2026-11-20');
    expect(location()).toContain('to=2026-11-25');
    // what the page asks the backend never includes createdBy for an officer
    expect(lastQuery().has('createdBy')).toBe(false);
  });

  it('the URL restores them (Back, a reload, a shared link); Clear filters empties it', async () => {
    historyItem({ state: 'declined', result: 'declined', templateId: 'age-verification' });
    const { user, location } = await open(
      '/history?result=declined&template=age-verification&from=2026-11-01&to=2026-11-30&reference=aaaa&createdBy=x',
    );
    await screen.findAllByRole('row');
    expect(screen.getByRole('checkbox', { name: 'Declined' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Accepted' })).not.toBeChecked();
    expect(screen.getByLabelText(text.filters.template)).toHaveValue('age-verification');
    expect(screen.getByLabelText(text.filters.from)).toHaveValue('2026-11-01');
    expect(screen.getByLabelText(text.filters.reference)).toHaveValue('AAAA');
    const query = lastQuery();
    expect(query.get('result')).toBe('declined');
    expect(query.get('reference')).toBe('aaaa');
    expect(query.get('from')).toBe('2026-11-01T00:00:00.000+05:30');
    expect(query.has('createdBy')).toBe(false); // an officer: never sent
    await user.click(screen.getByRole('button', { name: text.filters.clear }));
    await waitFor(() => expect(location()).toBe('/history'));
    await waitFor(() => expect(lastQuery().has('result')).toBe(false));
  });

  it('malformed values in the URL are left out', async () => {
    await open('/history?result=accepted,nonsense&from=yesterday&reference=xyz');
    await waitFor(() => expect(historyRequests().length).toBeGreaterThan(0));
    const query = lastQuery();
    expect(query.get('result')).toBe('accepted');
    expect(query.has('from')).toBe(false);
    expect(query.has('reference')).toBe(false);
  });

  it('reference: searched only from 4 characters, after a pause (debounced)', async () => {
    const wanted = historyItem();
    historyItem();
    const { user, location } = await open();
    await screen.findAllByRole('row');
    const before = historyRequests().length;
    const box = screen.getByLabelText(text.filters.reference);
    await user.type(box, wanted.reference.slice(0, 3));
    await new Promise((resolve) => setTimeout(resolve, 450));
    expect(historyRequests()).toHaveLength(before); // 3 characters: nothing asked
    await user.type(box, wanted.reference.charAt(3));
    await waitFor(() => expect(lastQuery().get('reference')).toBe(wanted.reference.slice(0, 4)));
    expect(historyRequests().length).toBe(before + 1); // one request for the whole word
    expect(location()).toBe(`/history?reference=${wanted.reference.slice(0, 4)}`);
    expect(screen.getByText(text.filters.referenceHint)).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
describe('pages, empty, error', () => {
  it('Load more fetches the next page with the cursor; at the end it says so', async () => {
    for (let i = 0; i < 30; i += 1) historyItem();
    const { user } = await open();
    await waitFor(() => expect(rows()).toHaveLength(25));
    expect(screen.getByTestId('history-count')).toHaveTextContent(
      `25 verifications shown ${text.more}`,
    );
    await user.click(screen.getByRole('button', { name: text.loadMore }));
    await waitFor(() => expect(rows()).toHaveLength(30));
    expect(lastQuery().get('cursor')).toBe('25');
    expect(screen.queryByRole('button', { name: text.loadMore })).toBeNull();
    expect(screen.getByText(text.end)).toBeInTheDocument();
    expect(screen.getByTestId('history-count')).toHaveTextContent('30 verifications shown');
  });

  it('nothing matches the filters: says so, with Clear filters; nothing at all: another message', async () => {
    historyItem();
    const { user, location } = await open('/history?result=expired');
    expect(await screen.findByText(text.empty.title)).toBeInTheDocument();
    const main = within(screen.getByRole('main'));
    const clear = main.getAllByRole('button', { name: text.filters.clear });
    await user.click(clear.at(-1)!);
    await waitFor(() => expect(location()).toBe('/history'));
    expect(await screen.findAllByRole('row')).toHaveLength(2);
  });

  it('no finished verification yet', async () => {
    await open();
    expect(await screen.findByText(text.none.title)).toBeInTheDocument();
  });

  it('cannot be loaded: an error with Try again', async () => {
    historyItem();
    server.use(
      http.get(`${API}/verifier/sessions/history`, () =>
        HttpResponse.json(errorBody('INTERNAL', 'x'), { status: 500 }),
      ),
    );
    const { user } = await open();
    expect(await screen.findByText(text.loadFailed)).toBeInTheDocument();
    server.resetHandlers();
    await user.click(screen.getByRole('button', { name: en.common.tryAgain }));
    expect(await screen.findAllByRole('row')).toHaveLength(2);
  });

  it('loading: a skeleton under the headings, announced', async () => {
    historyItem();
    let release: () => void = () => undefined;
    server.use(
      http.get(`${API}/verifier/sessions/history`, async () => {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        return HttpResponse.json({
          items: [],
          nextCursor: null,
          serverTime: '2026-12-02T08:00:00Z',
        });
      }),
    );
    await open();
    expect(await screen.findByRole('status')).toHaveTextContent(text.loading);
    expect(screen.getByRole('table', { name: text.caption })).toHaveAttribute('aria-busy', 'true');
    release();
    expect(await screen.findByText(text.none.title)).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
describe('a finished verification (/history/:id)', () => {
  function withEvents(item: HistoryItem, reasonCode: string | null) {
    historyEvents.set(item.id, [
      { fromState: null, toState: 'pending', reasonCode: null, at: '2026-12-01T04:29:14.000Z' },
      {
        fromState: 'pending',
        toState: 'request_retrieved',
        reasonCode: null,
        at: '2026-12-01T04:29:30.000Z',
      },
      ...(item.state === 'verified' || item.state === 'rejected'
        ? [
            {
              fromState: 'request_retrieved' as const,
              toState: 'response_received' as const,
              reasonCode: null,
              at: '2026-12-01T04:29:59.000Z',
            },
          ]
        : []),
      {
        fromState:
          item.state === 'declined'
            ? ('request_retrieved' as const)
            : ('response_received' as const),
        toState: item.state,
        reasonCode,
        at: item.completedAt,
      },
    ]);
  }

  it('from the list: header, the timeline with the reason in words, View result for a rejection, Back keeps the filters', async () => {
    const item = historyItem({ state: 'rejected', result: 'rejected' });
    withEvents(item, 'credential_revoked');
    const { user, location } = await open('/history?result=rejected');
    await user.click(await screen.findByRole('link', { name: item.reference.toUpperCase() }));
    await waitFor(() => expect(location()).toBe(`/history/${item.id}`));
    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: `Reference ${item.reference.toUpperCase()}`,
      }),
    ).toBeInTheDocument();
    expect(screen.getByText('Employment verification')).toBeInTheDocument();
    expect(screen.getByText('Rejected').closest('[data-status]')).toHaveAttribute(
      'data-status',
      'revoked',
    );
    const timeline = within(screen.getByRole('list', { name: text.detail.timeline }));
    expect(timeline.getAllByRole('listitem').map((li) => li.firstChild?.textContent)).toEqual([
      text.timeline.pending,
      text.timeline.request_retrieved,
      text.timeline.response_received,
      text.timeline.rejected,
    ]);
    expect(timeline.getByText(en.reasons.revocation_status.credential_revoked)).toBeInTheDocument();
    expect(
      screen.getAllByText(new RegExp(`\\(${zoneOffset().replace('+', '\\+')}\\)`)).length,
    ).toBeGreaterThan(0);
    // View result → the result page; its Back → this page; this page's Back → the list with its filters
    await user.click(screen.getByRole('link', { name: en.verify.actions.viewResult }));
    await waitFor(() => expect(location()).toBe(`/sessions/${item.id}/result`));
    await user.click(await screen.findByRole('link', { name: en.result.back }));
    await waitFor(() => expect(location()).toBe(`/history/${item.id}`));
    await user.click(await screen.findByRole('link', { name: text.detail.back }));
    await waitFor(() => expect(location()).toBe('/history?result=rejected'));
  });

  it('a rejection whose reason has no words of its own: the generic text', async () => {
    const item = historyItem({ state: 'rejected', result: 'rejected' });
    withEvents(item, 'a_code_from_a_newer_backend');
    await open(`/history/${item.id}`).catch(() => undefined);
    expect(await screen.findByText(en.reasons.generic)).toBeInTheDocument();
  });

  // Decision 061: the outcome step says the status at the time of verification, from the history's own data
  it.each<[HistoryItem['state'], HistoryItem['result'], string | null, string | null]>([
    ['verified', 'accepted', null, 'active'],
    ['rejected', 'rejected', 'credential_revoked', 'revoked'],
    ['rejected', 'rejected', 'credential_superseded', 'superseded'],
    ['rejected', 'rejected', 'credential_status_unknown', 'unknown'],
    ['rejected', 'rejected', 'status_unavailable', 'unavailable'],
    ['rejected', 'rejected', 'status_stale', 'stale'],
    ['rejected', 'rejected', 'wrong_nonce', null], // another check failed first: the result page tells
    ['rejected', 'rejected', 'credential_expired', null], // also the integrity check's code
    ['declined', 'declined', 'access_denied', null],
  ])(
    '%s (%s): the outcome step shows the status at the time of verification',
    async (state, result, code, status) => {
      const item = historyItem({ state, result });
      withEvents(item, code);
      await open(`/history/${item.id}`).catch(() => undefined);
      const timeline = within(await screen.findByRole('list', { name: text.detail.timeline }));
      const line = document.querySelector('[data-status-at-outcome]');
      if (status === null) {
        expect(line).toBeNull();
        return;
      }
      expect(line).toHaveAttribute('data-status-at-outcome', status);
      const words =
        en.result.statusEvidence.results[status as keyof typeof en.result.statusEvidence.results];
      expect(
        timeline.getByText(`Status at the time of verification: ${words}`),
      ).toBeInTheDocument();
      // in the step for the outcome, never in an earlier one
      expect(line!.closest('li')).toBe(timeline.getAllByRole('listitem').at(-1));
    },
  );

  it('the status line in Sinhala', async () => {
    await i18n.changeLanguage('si');
    const item = historyItem({ state: 'rejected', result: 'rejected' });
    withEvents(item, 'status_stale');
    renderApp(`/history/${item.id}`, { signedInAs: OFFICER });
    expect(
      await screen.findByText(
        si.history.detail.statusAtVerification.replace(
          '{{result}}',
          si.result.statusEvidence.results.stale,
        ),
      ),
    ).toBeInTheDocument();
  });

  it.each<[HistoryItem['state'], HistoryItem['result'], string | null, string | null, boolean]>([
    ['verified', 'accepted', null, null, true],
    ['declined', 'declined', 'access_denied', text.declinedReasons.access_denied, false],
    ['declined', 'declined', 'wallet_error', text.declinedReasons.other, false],
    ['expired', 'expired', null, null, false],
    ['cancelled', 'cancelled', null, null, false],
  ])(
    '%s: its words, its reason, View result only for a checked presentation',
    async (state, result, code, reason, viewResult) => {
      const item = historyItem({ state, result });
      withEvents(item, code);
      renderApp(`/history/${item.id}`, { signedInAs: OFFICER });
      expect(await screen.findByText(text.timeline[state])).toBeInTheDocument();
      if (reason) expect(screen.getByText(reason)).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: en.verify.actions.viewResult }) !== null).toBe(
        viewResult,
      );
    },
  );

  it('a session that is unknown or not visible: "not found", with the way back', async () => {
    const { user, location } = renderApp('/history/00000000-0000-4000-8000-000000000999', {
      signedInAs: OFFICER,
    });
    expect(
      await screen.findByRole('heading', { level: 1, name: text.detail.notFound.title }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: text.detail.back }));
    await waitFor(() => expect(location()).toBe('/history'));
  });

  it('cannot be loaded: an error with Try again', async () => {
    const item = historyItem({ state: 'cancelled', result: 'cancelled' });
    withEvents(item, null);
    server.use(
      http.get(`${API}/verifier/sessions/:id/events`, () =>
        HttpResponse.json(errorBody('INTERNAL', 'x'), { status: 500 }),
      ),
    );
    const { user } = renderApp(`/history/${item.id}`, { signedInAs: OFFICER });
    expect(await screen.findByText(text.detail.loadFailed)).toBeInTheDocument();
    server.resetHandlers();
    await user.click(screen.getByRole('button', { name: en.common.tryAgain }));
    expect(await screen.findByText(text.timeline.cancelled)).toBeInTheDocument();
  });

  it('a session that is still running (opened by its address): its state badge instead of a result', async () => {
    const item = historyItem({ state: 'verified', result: 'accepted' });
    withEvents(item, null);
    server.use(
      http.get(`${API}/verifier/sessions/:id/status`, () =>
        HttpResponse.json({
          id: item.id,
          state: 'request_retrieved',
          version: 2,
          templateId: 'employment-verification',
          templateName: null,
          createdAt: item.createdAt,
          expiresAt: item.completedAt,
          serverTime: item.completedAt,
          requestRetrievedAt: item.createdAt,
          responseReceivedAt: null,
          completedAt: null,
          outcome: null,
        }),
      ),
    );
    renderApp(`/history/${item.id}`, { signedInAs: OFFICER });
    expect(await screen.findByText(en.verify.badges.request_retrieved)).toBeInTheDocument();
    expect(screen.getByText(text.unknownTemplate)).toBeInTheDocument();
    expect(screen.queryByText(text.detail.ended)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
describe('around the history', () => {
  it('in the menu for both roles; Active verifications links to it; a row opens with the keyboard and by a click', async () => {
    const item = historyItem();
    historyEvents.set(item.id, []);
    const { user, location } = renderApp('/sessions', { signedInAs: OFFICER });
    const nav = within(await screen.findByRole('navigation', { name: 'Main navigation' }));
    expect(nav.getByRole('link', { name: en.nav.verificationHistory })).toHaveAttribute(
      'href',
      '/history',
    );
    await user.click(await screen.findByRole('link', { name: text.viewAll }));
    await waitFor(() => expect(location()).toBe('/history'));
    const link = await screen.findByRole('link', { name: item.reference.toUpperCase() });
    link.focus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(location()).toBe(`/history/${item.id}`));
    await user.click(await screen.findByRole('link', { name: text.detail.back }));
    // a click anywhere in the row
    await user.click(
      within(await screen.findByRole('table', { name: text.caption })).getByText('Accepted'),
    );
    await waitFor(() => expect(location()).toBe(`/history/${item.id}`));
  });

  it('in Sinhala', async () => {
    historyItem();
    await open();
    await i18n.changeLanguage('si');
    expect(
      await screen.findByRole('heading', { level: 1, name: si.nav.verificationHistory }),
    ).toBeInTheDocument();
    expect((await screen.findAllByText(si.history.results.accepted)).length).toBeGreaterThan(0);
    expect(screen.getAllByText('රැකියා සත්‍යාපනය (අනුවාදය 1)').length).toBeGreaterThan(0);
    await i18n.changeLanguage('en');
  });

  it('nothing of a claim in what the backend sends or the page shows; nothing in browser storage', async () => {
    const local = vi.spyOn(Storage.prototype, 'setItem');
    const item = historyItem({ state: 'rejected', result: 'rejected' });
    withEventsFor(item);
    const { user } = await open();
    await screen.findAllByRole('row');
    await user.click(screen.getByRole('link', { name: item.reference.toUpperCase() }));
    await screen.findByText(text.timeline.rejected);
    const sent = JSON.stringify([historyItems, [...historyEvents.values()]]);
    for (const key of [
      'claims',
      'disclosedClaims',
      'disclosures',
      'full_name',
      'nonce',
      'vp_token',
    ])
      expect(sent).not.toContain(key);
    expect(document.body.textContent).not.toMatch(/full_name|employee_id|nonce/);
    for (const [, value] of local.mock.calls) expect(String(value)).not.toContain(item.id);
  });
});

function withEventsFor(item: HistoryItem) {
  historyEvents.set(item.id, [
    { fromState: null, toState: 'pending', reasonCode: null, at: item.createdAt },
    {
      fromState: 'pending',
      toState: 'rejected',
      reasonCode: 'credential_revoked',
      at: item.completedAt,
    },
  ]);
}

describe('helpers', () => {
  it('dayBound(): the first and last millisecond of a day in Colombo', () => {
    expect(dayBound('2026-11-20', 'start')).toBe('2026-11-20T00:00:00.000+05:30');
    expect(dayBound('2026-11-20', 'end')).toBe('2026-11-20T23:59:59.999+05:30');
  });

  it('zoneOffset(): +05:30, and a safe value if the platform has no offset names', () => {
    expect(zoneOffset(new Date('2026-12-01T00:00:00Z'))).toBe('+05:30');
    vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(function () {
      return { formatToParts: () => [] } as unknown as Intl.DateTimeFormat;
    } as unknown as typeof Intl.DateTimeFormat);
    expect(zoneOffset()).toBe('+00:00');
  });
});
