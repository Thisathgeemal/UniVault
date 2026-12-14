/**
 * The activity check (Decision 088, verifier-portal.md §6.6.1): the result page's card in every state (icon, words, colour
 * class: amber for unusual, never the rejected red), the score format (two decimals, the threshold, never "%"), the
 * reasons (holder ones generic), Not Scored reasons in words, a malformed payload, the explainer, the card's place and
 * accessibility, Sinhala; the outcome banner, checks and shared details identical for ANY anomaly payload (property test);
 * the history's Activity column, filter (in the URL and the request) and the history detail's compact card.
 */
import { screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import {
  activityCheckOf,
  formatScore,
  notScoredReasonKey,
  NOT_SCORED_REASONS,
} from '../src/anomaly/activity-check.js';
import { filtersFrom, filtersToParams, historyQuery, NO_FILTERS } from '../src/api/history.js';
import { en, i18n, si } from '../src/i18n/index.js';
import { resultPath } from '../src/verify/session-states.js';
import {
  ADMIN,
  API,
  historyEvents,
  historyItem,
  OFFICER,
  rejectedBody,
  requests,
  resultBody,
  results,
  server,
} from './mock-backend.js';
import { renderApp } from './render-app.js';

const text = en.activity;
const ID = '0000bbbb-0000-4000-8000-000000000001';
const NORMAL = {
  status: 'scored',
  label: 'normal',
  score: 0.2134,
  threshold: 0.6421,
  modelVersion: 'iforest-v1',
  contractVersion: '1.2',
  reasons: [],
  notScoredReason: null,
  latencyMs: 7,
  scoredAt: '2026-12-03T04:30:00.000Z',
};
const SUSPICIOUS = {
  ...NORMAL,
  label: 'suspicious',
  score: 0.8123,
  threshold: 0.62,
  reasons: ['org_sessions_1h', 'credential_distinct_verifiers_1h', 'credential_verifications_1h'],
};
const NOT_SCORED = {
  status: 'not_scored',
  label: null,
  score: null,
  threshold: null,
  modelVersion: null,
  contractVersion: null,
  reasons: [],
  notScoredReason: 'timeout',
  latencyMs: 301,
  scoredAt: '2026-12-03T04:30:00.000Z',
};

/** Lets a finished request reach the page (the absence of a card is only meaningful after it). */
const settle = () => new Promise((done) => setTimeout(done, 50));
const card = () => document.querySelector<HTMLElement>('[data-activity]');
async function openResult(body: unknown) {
  results.set(ID, { status: 200, body });
  const view = renderApp(resultPath(ID), { signedInAs: OFFICER });
  await screen.findByRole('region', { name: text.heading });
  return view;
}
/** The lucide icon of the card's title (its class names the icon). */
const titleIcon = () => card()!.querySelector('[data-activity-title] svg')!.getAttribute('class');

describe('the result page’s card, each state', () => {
  it('normal: neutral, check icon, "Normal activity", score and model, no reasons list', async () => {
    await openResult(resultBody(ID, { anomaly: NORMAL }));
    expect(card()).toHaveAttribute('data-activity', 'normal');
    expect(card()).toHaveAttribute('data-tone', 'neutral');
    expect(card()!.className).toContain('bg-surface');
    expect(card()!.className).not.toMatch(/status-(revoked|expired)/);
    expect(titleIcon()).toContain('lucide-circle-check');
    expect(within(card()!).getByText(text.normal.title)).toBeInTheDocument();
    expect(card()).toHaveTextContent('Score 0.21 · flagged above 0.64');
    expect(card()).toHaveTextContent('Model iforest-v1');
    expect(card()!.querySelector('[data-activity-reasons]')).toBeNull();
    expect(card()).toHaveTextContent(text.unaffected);
  });

  it('suspicious: AMBER (status-expired), warning icon, "Unusual activity — review recommended", never the rejected red', async () => {
    await openResult(resultBody(ID, { anomaly: SUSPICIOUS }));
    expect(card()).toHaveAttribute('data-activity', 'suspicious');
    expect(card()).toHaveAttribute('data-tone', 'warning');
    expect(card()!.className).toContain('bg-status-expired-bg');
    expect(card()!.outerHTML).not.toMatch(/status-revoked/);
    expect(titleIcon()).toContain('lucide-triangle-alert');
    expect(within(card()!).getByText('Unusual activity — review recommended')).toBeInTheDocument();
    expect(card()).toHaveTextContent(text.suspicious.description);
  });

  it('suspicious: the score as two decimals with the threshold, never a percentage; the model in small text', async () => {
    await openResult(resultBody(ID, { anomaly: SUSPICIOUS }));
    const score = card()!.querySelector('[data-activity-score]')!;
    expect(score.textContent).toBe('Score 0.81 · flagged above 0.62');
    expect(card()!.textContent).not.toContain('%');
    expect(card()!.textContent).not.toContain('0.8123');
    expect(card()!.textContent).not.toMatch(/\b81\b(?!\s*·)|81\s*%/);
    const model = card()!.querySelector('[data-activity-model]')!;
    expect(model.textContent).toBe('Model iforest-v1');
    expect(model.className).toContain('text-caption');
  });

  it('suspicious: the reasons in words; the verifier’s own specific, the holder’s ONE generic sentence without a number', async () => {
    await openResult(resultBody(ID, { anomaly: SUSPICIOUS }));
    const reasons = within(card()!.querySelector<HTMLElement>('[data-activity-reasons]')!)
      .getAllByRole('listitem')
      .map((li) => li.textContent);
    expect(reasons).toEqual([
      'Your organisation started unusually many verifications in the last hour',
      'Unusual usage pattern for this credential',
    ]);
    expect(reasons[1]).not.toMatch(/\d/);
    expect(card()!.textContent).not.toMatch(/credential_|org_sessions/);
    expect(screen.getByText(text.reasonsHeading)).toBeInTheDocument();
  });

  it('no model version: no model line (the score still shown)', async () => {
    await openResult(resultBody(ID, { anomaly: { ...NORMAL, modelVersion: null } }));
    expect(card()!.querySelector('[data-activity-model]')).toBeNull();
    expect(card()).toHaveTextContent('Score 0.21 · flagged above 0.64');
  });

  it('an unknown reason: the generic words', async () => {
    await openResult(resultBody(ID, { anomaly: { ...SUSPICIOUS, reasons: ['brand_new_field'] } }));
    expect(card()!.querySelector('[data-activity-reasons]')).toHaveTextContent(
      text.reasons.generic,
    );
  });

  it('not scored: grey, info icon, "Activity check unavailable", the reason in words, the result unaffected; no score', async () => {
    await openResult(resultBody(ID, { anomaly: NOT_SCORED }));
    expect(card()).toHaveAttribute('data-activity', 'not_scored');
    expect(card()).toHaveAttribute('data-tone', 'muted');
    expect(card()!.className).toContain('bg-surface-sunken');
    expect(titleIcon()).toContain('lucide-info');
    expect(within(card()!).getByText(text.notScored.title)).toBeInTheDocument();
    expect(card()).toHaveTextContent('Reason: the activity service did not answer in time');
    expect(card()).toHaveTextContent('The verification result above is unaffected.');
    expect(card()!.querySelector('[data-activity-score]')).toBeNull();
  });

  it.each([
    ['circuit_open', text.notScoredReasons.circuit_open],
    ['unavailable', text.notScoredReasons.unavailable],
    ['something_new', text.notScoredReasons.generic],
    [null, text.notScoredReasons.generic],
  ])('not scored (%s): %s', async (reason, words) => {
    await openResult(resultBody(ID, { anomaly: { ...NOT_SCORED, notScoredReason: reason } }));
    expect(card()!.querySelector('[data-activity-reason]')).toHaveTextContent(`Reason: ${words}`);
  });

  it('no anomaly (a result from before scoring): grey "Not checked — activity checks were not enabled at the time."', async () => {
    const body = resultBody(ID);
    await openResult(body);
    expect('anomaly' in body).toBe(false);
    expect(card()).toHaveAttribute('data-activity', 'not_checked');
    expect(card()).toHaveAttribute('data-tone', 'muted');
    expect(titleIcon()).toContain('lucide-circle-minus');
    expect(card()).toHaveTextContent('Not checked — activity checks were not enabled at the time.');
  });

  it('a malformed payload: unavailable (invalid answer), the page still renders', async () => {
    await openResult(resultBody(ID, { anomaly: { status: 'scored', score: 'high' } }));
    expect(card()).toHaveAttribute('data-activity', 'not_scored');
    expect(card()).toHaveTextContent(text.notScoredReasons.invalid_response);
  });
});

describe('the explainer, place and accessibility', () => {
  it('"What is this?" opens the advisory explanation (statistical, can be wrong, not validity, higher = more unusual, not a probability)', async () => {
    const { user } = await openResult(resultBody(ID, { anomaly: SUSPICIOUS }));
    const details = card()!.querySelector('details')!;
    expect(details).not.toHaveAttribute('open');
    await user.click(within(card()!).getByText(text.explainer.summary));
    expect(details).toHaveAttribute('open');
    expect(details).toHaveTextContent('statistical signal');
    expect(details).toHaveTextContent('can be wrong');
    expect(details).toHaveTextContent('never changes whether the credential is valid');
    expect(details).toHaveTextContent('higher means more unusual');
    expect(details).toHaveTextContent('not a probability or a percentage');
  });

  it('a region labelled "Activity check" with an h2; after the banner and the checks, before the shared details; focus stays on the outcome', async () => {
    await openResult(resultBody(ID, { anomaly: SUSPICIOUS }));
    const region = screen.getByRole('region', { name: text.heading });
    expect(region).toBe(card());
    expect(
      within(region).getByRole('heading', { level: 2, name: text.heading }),
    ).toBeInTheDocument();
    const banner = document.querySelector('[data-result-banner]')!;
    const checks = document.getElementById('result-checks')!.closest('section')!;
    const attributes = document.getElementById('result-attributes')!.closest('section')!;
    expect(banner.contains(region)).toBe(false);
    const follows = (a: Node, b: Node) =>
      Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(follows(banner, region)).toBe(true);
    expect(follows(checks, region)).toBe(true);
    expect(follows(region, attributes)).toBe(true);
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('heading', { name: en.result.accepted }),
      ),
    );
    // the icon is decorative: the words carry the state
    for (const svg of region.querySelectorAll('svg'))
      expect(svg).toHaveAttribute('aria-hidden', 'true');
  });

  it('in Sinhala: the title, the score line, a holder reason and the explainer', async () => {
    await i18n.changeLanguage('si');
    await openResultSi(resultBody(ID, { anomaly: SUSPICIOUS }));
    expect(within(card()!).getByText(si.activity.suspicious.title)).toBeInTheDocument();
    expect(card()).toHaveTextContent('ලකුණු 0.81 · 0.62 ට ඉහළින් සලකුණු කෙරේ');
    expect(card()).toHaveTextContent(si.activity.reasons.holder);
    expect(card()).toHaveTextContent(si.activity.reasons.org_sessions_1h);
    expect(within(card()!).getByText(si.activity.explainer.summary)).toBeInTheDocument();
  });
});

async function openResultSi(body: unknown) {
  results.set(ID, { status: 200, body });
  renderApp(resultPath(ID), { signedInAs: OFFICER });
  await screen.findByRole('region', { name: si.activity.heading });
}

describe('defence in depth: the outcome is the same for ANY anomaly payload', () => {
  const PAYLOADS: [string, unknown][] = [
    ['normal', NORMAL],
    ['suspicious', SUSPICIOUS],
    ['not scored', NOT_SCORED],
    ['missing', undefined],
    ['null', null],
    ['malformed', { status: 'scored', label: 'suspicious', score: 7 }],
    ['inconsistent', { ...NORMAL, score: 0.99 }],
    ['a string', 'suspicious'],
  ];
  const OUTCOMES: [string, () => Record<string, unknown>][] = [
    ['accepted', () => resultBody(ID)],
    ['rejected', () => rejectedBody(ID, 'revocation_status', 'credential_revoked')],
  ];
  /** The banner, what failed, the checks and the shared details, as rendered. */
  async function outcomeOf(body: Record<string, unknown>, anomaly: unknown) {
    const withAnomaly = { ...body };
    if (anomaly === undefined) delete withAnomaly.anomaly;
    else withAnomaly.anomaly = anomaly;
    results.set(ID, { status: 200, body: withAnomaly });
    const view = renderApp(resultPath(ID), { signedInAs: OFFICER });
    await screen.findByRole('region', { name: text.heading });
    const html = (id: string) => document.getElementById(id)?.closest('section')?.outerHTML ?? '';
    const parts = {
      banner: document.querySelector('[data-result-banner]')!.outerHTML,
      whatFailed: html('result-what-failed'),
      checks: html('result-checks'),
      attributes: html('result-attributes'),
    };
    view.unmount();
    return parts;
  }

  it.each(OUTCOMES)(
    '%s: banner, what failed, checks and shared details identical for normal / suspicious / not scored / missing / malformed',
    async (outcome, body) => {
      const baseline = await outcomeOf(body(), undefined);
      expect(baseline.banner).toContain(`data-result-banner="${outcome}"`);
      for (const [name, anomaly] of PAYLOADS)
        expect(await outcomeOf(body(), anomaly), name).toEqual(baseline);
    },
  );
});

describe('activity-check.ts', () => {
  it('activityCheckOf(): every shape', () => {
    expect(activityCheckOf(undefined)).toEqual({ state: 'not_checked' });
    expect(activityCheckOf(null)).toEqual({ state: 'not_checked' });
    expect(activityCheckOf(NORMAL)).toEqual({
      state: 'normal',
      score: 0.2134,
      threshold: 0.6421,
      modelVersion: 'iforest-v1',
      reasons: [],
    });
    expect(activityCheckOf({ ...SUSPICIOUS, reasons: null, modelVersion: null })).toMatchObject({
      state: 'suspicious',
      reasons: [],
      modelVersion: null,
    });
    expect(activityCheckOf(NOT_SCORED)).toEqual({ state: 'not_scored', reason: 'timeout' });
    expect(activityCheckOf({ ...NORMAL, score: 0.7 })).toEqual({
      state: 'not_scored',
      reason: 'invalid_response',
    });
    expect(activityCheckOf({ ...SUSPICIOUS, score: 0.1 })).toEqual({
      state: 'not_scored',
      reason: 'invalid_response',
    });
    for (const odd of [42, 'x', [], {}, { status: 'other' }, { ...NORMAL, score: -1 }])
      expect(activityCheckOf(odd)).toEqual({ state: 'not_scored', reason: 'invalid_response' });
  });

  it('formatScore(): two decimals, never a percentage', () => {
    expect(formatScore(0.8123)).toBe('0.81');
    expect(formatScore(0.6421)).toBe('0.64');
    expect(formatScore(1)).toBe('1.00');
    expect(formatScore(0)).toBe('0.00');
  });

  it('notScoredReasonKey(): each backend reason has words in both languages; others generic', () => {
    for (const reason of NOT_SCORED_REASONS) {
      expect(notScoredReasonKey(reason)).toBe(`activity.notScoredReasons.${reason}`);
      expect(en.activity.notScoredReasons[reason]).toBeTruthy();
      expect(si.activity.notScoredReasons[reason]).toMatch(/[඀-෿]/);
    }
    expect(notScoredReasonKey('x')).toBe('activity.notScoredReasons.generic');
    expect(notScoredReasonKey(null)).toBe('activity.notScoredReasons.generic');
  });
});

// ---------------------------------------------------------------------------
const historyRequests = () =>
  requests
    .filter((r) => r.path.startsWith('/verifier/sessions/history'))
    .map((r) => new URL(`https://x${r.path}`).searchParams);
const historyTable = () => screen.getByRole('table', { name: en.history.caption });

describe('the history: Activity column and filter', () => {
  it('a badge per row: Unusual (amber, warning icon), Normal, Not checked, a dash without a check', async () => {
    historyItem({ anomalyLabel: 'suspicious' });
    historyItem({ anomalyLabel: 'normal' });
    historyItem({ anomalyLabel: 'not_scored' });
    historyItem({ state: 'declined', result: 'declined' });
    renderApp('/history', { signedInAs: OFFICER });
    await waitFor(() =>
      expect(historyTable().querySelectorAll('[data-activity-badge]')).toHaveLength(4),
    );
    expect(
      within(historyTable()).getByRole('columnheader', { name: text.column }),
    ).toBeInTheDocument();
    const badges = [...historyTable().querySelectorAll<HTMLElement>('[data-activity-badge]')];
    expect(badges.map((b) => b.dataset.activityBadge)).toEqual([
      'suspicious',
      'normal',
      'not_scored',
      'none',
    ]);
    expect(badges.map((b) => b.textContent)).toEqual([
      'Activity check: Unusual',
      'Activity check: Normal',
      'Activity check: Not checked',
      '—Activity check: none',
    ]);
    expect(badges[0]!.querySelector('[data-status="expired"]')).not.toBeNull();
    expect(badges[0]!.querySelector('svg')!.getAttribute('class')).toContain(
      'lucide-triangle-alert',
    );
    expect(badges[1]!.querySelector('svg')!.getAttribute('class')).toContain('lucide-circle-check');
    expect(badges[2]!.querySelector('svg')!.getAttribute('class')).toContain('lucide-info');
    for (const badge of badges) expect(badge.outerHTML).not.toMatch(/status-revoked/);
  });

  it('the filter: All / Suspicious / Normal / Not checked; in the URL and the request; a reload keeps it', async () => {
    historyItem({ anomalyLabel: 'suspicious' });
    historyItem({ anomalyLabel: 'normal' });
    const { user, location } = renderApp('/history', { signedInAs: OFFICER });
    const select = await screen.findByLabelText(text.filter.label);
    expect(
      within(select)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['All', 'Suspicious', 'Normal', 'Not checked']);
    await user.selectOptions(select, 'suspicious');
    await waitFor(() => expect(location()).toBe('/history?activity=suspicious'));
    await waitFor(() => expect(historyRequests().at(-1)!.get('anomaly')).toBe('suspicious'));
    await waitFor(() =>
      expect(historyTable().querySelectorAll('[data-activity-badge]')).toHaveLength(1),
    );
    await user.selectOptions(select, '');
    await waitFor(() => expect(location()).toBe('/history'));
    expect(historyRequests().at(-1)!.get('anomaly')).toBeNull();
  });

  it('the URL restores the filter; an unknown value is ignored; the mobile card has the badge too', async () => {
    historyItem({ anomalyLabel: 'not_scored' });
    renderApp('/history?activity=not_scored', { signedInAs: ADMIN });
    expect(await screen.findByLabelText(text.filter.label)).toHaveValue('not_scored');
    await waitFor(() => expect(historyRequests().at(-1)!.get('anomaly')).toBe('not_scored'));
    const cards = await screen.findAllByRole('list', { name: en.history.caption });
    expect(cards.at(-1)!.querySelector('[data-activity-badge="not_scored"]')).not.toBeNull();
    expect(filtersFrom(new URLSearchParams('activity=bad')).activity).toBe('');
    expect(filtersToParams({ ...NO_FILTERS, activity: 'normal' }).toString()).toBe(
      'activity=normal',
    );
    expect(
      new URLSearchParams(
        historyQuery({ ...NO_FILTERS, activity: 'suspicious' }, { isAdmin: false, cursor: null }),
      ).get('anomaly'),
    ).toBe('suspicious');
  });

  it('the filter in Sinhala', async () => {
    await i18n.changeLanguage('si');
    historyItem({ anomalyLabel: 'suspicious' });
    renderApp('/history', { signedInAs: OFFICER });
    const select = await screen.findByLabelText(si.activity.filter.label);
    expect(
      within(select).getByRole('option', { name: si.activity.filter.suspicious }),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(
        screen
          .getByRole('table', { name: si.history.caption })
          .querySelector('[data-activity-badge="suspicious"]'),
      ).toHaveTextContent(`${si.activity.badges.prefix}${si.activity.badges.suspicious}`),
    );
  });
});

describe('the history detail: the compact card', () => {
  const steps = (id: string, final: 'verified' | 'rejected' | 'declined') =>
    historyEvents.set(id, [
      { fromState: null, toState: 'pending', reasonCode: null, at: '2026-12-01T04:29:14.000Z' },
      { fromState: 'pending', toState: final, reasonCode: null, at: '2026-12-01T04:30:00.000Z' },
    ]);
  const openDetail = async (id: string) => {
    renderApp(`/history/${id}`, { signedInAs: OFFICER });
    await screen.findByRole('list', { name: en.history.detail.timeline });
  };

  it.each([
    ['suspicious', text.suspicious.title, 'warning'],
    ['normal', text.normal.title, 'neutral'],
    ['not_scored', text.notScored.title, 'muted'],
    [null, text.notChecked.title, 'muted'],
  ] as const)('%s: the label only (no score, no reasons), compact', async (label, title, tone) => {
    const item = historyItem({ anomalyLabel: label });
    steps(item.id, 'verified');
    await openDetail(item.id);
    const region = await screen.findByRole('region', { name: text.heading });
    expect(region).toHaveAttribute('data-compact', 'true');
    expect(region).toHaveAttribute('data-tone', tone);
    expect(within(region).getByText(title)).toBeInTheDocument();
    expect(region).toHaveTextContent(text.unaffectedCompact);
    expect(region.querySelector('[data-activity-score]')).toBeNull();
    expect(region.querySelector('[data-activity-reasons]')).toBeNull();
    if (label === 'suspicious' || label === 'normal')
      expect(region).toHaveTextContent(text.compactMore);
    // looked up by the reference, never the result (no claim is loaded here)
    expect(historyRequests().at(-1)!.get('reference')).toBe(item.id.slice(0, 8));
    expect(requests.some((r) => r.path.endsWith('/result'))).toBe(false);
  });

  it('no card (and no lookup) for a session without a checked presentation', async () => {
    const declined = historyItem({ state: 'declined', result: 'declined' });
    steps(declined.id, 'declined');
    await openDetail(declined.id);
    expect(screen.queryByRole('region', { name: text.heading })).toBeNull();
    expect(historyRequests()).toHaveLength(0);
  });

  it('the lookup fails: the detail is shown without the card', async () => {
    const item = historyItem({ anomalyLabel: 'suspicious' });
    steps(item.id, 'verified');
    let called = false;
    server.use(
      http.get(`${API}/verifier/sessions/history`, () => {
        called = true;
        return HttpResponse.json({ error: { code: 'INTERNAL', message: 'x' } }, { status: 500 });
      }),
    );
    await openDetail(item.id);
    await waitFor(() => expect(called).toBe(true));
    await settle();
    expect(screen.queryByRole('region', { name: text.heading })).toBeNull();
    expect(screen.getByText(en.history.timeline.verified)).toBeInTheDocument();
  });

  it('the lookup finds another session with the same reference only: no card', async () => {
    const item = historyItem({ anomalyLabel: 'suspicious' });
    steps(item.id, 'verified');
    let called = false;
    server.use(
      http.get(`${API}/verifier/sessions/history`, () => {
        called = true;
        return HttpResponse.json({
          items: [{ ...item, id: `${item.id.slice(0, 8)}-ffff-4000-8000-000000000000` }],
          nextCursor: null,
          serverTime: '2026-12-01T05:00:00.000Z',
        });
      }),
    );
    await openDetail(item.id);
    await waitFor(() => expect(called).toBe(true));
    await settle();
    expect(screen.getByText(en.history.timeline.verified)).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: text.heading })).toBeNull();
  });
});
