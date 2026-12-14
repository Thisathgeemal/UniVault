/**
 * Flagged activity (Decision 089, verifier-portal.md §6.5 and §6.7): the history's Score column and Sort (URL, request,
 * tooltip, dash); the /flagged page (table and cards, words of event types, score + threshold, reasons with holder ones
 * generic, neutral review badges), filters in the URL and the request, empty / error states, the detail panel and the
 * review flow (admin and officer, fixed lists only), the officer's scope text, the menu count, Sinhala, no storage.
 */
import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  flaggedFiltersFrom,
  flaggedFiltersToParams,
  flaggedQuery,
  NO_FLAGGED_FILTERS,
  REVIEW_CATEGORIES,
} from '../src/api/flagged.js';
import {
  filtersFrom,
  filtersToParams,
  hasFilters,
  historyQuery,
  NO_FILTERS,
} from '../src/api/history.js';
import { en, i18n, si } from '../src/i18n/index.js';
import { historyPath, resultPath } from '../src/verify/session-states.js';
import {
  ADMIN,
  flaggedFailures,
  flaggedItem,
  flaggedItems,
  historyItem,
  OFFICER,
  requests,
} from './mock-backend.js';
import { renderApp } from './render-app.js';

const text = en.flagged;
const lastQuery = (path: string) =>
  new URLSearchParams(
    requests
      .filter((r) => r.path.startsWith(path))
      .at(-1)!
      .path.split('?')[1],
  );
const table = () => screen.getByRole('table', { name: text.caption });

// ---------------------------------------------------------------------------
describe('history: the Score column and the order (Decision 089)', () => {
  it('a score with two decimals and its threshold as a tooltip; a dash without one', async () => {
    historyItem({ anomalyLabel: 'suspicious', anomalyScore: 0.8123, anomalyThreshold: 0.6421 });
    historyItem({ anomalyLabel: 'not_scored' });
    renderApp('/history', { signedInAs: OFFICER });
    await screen.findByTestId('history-count');
    const historyTable = screen.getByRole('table', { name: en.history.caption });
    const score = historyTable.querySelector('[data-activity-score-cell="0.81"]') as HTMLElement;
    expect(score).toHaveTextContent('0.81');
    expect(score).toHaveAttribute('tabindex', '0');
    expect(score).toHaveAccessibleDescription('Flagged above 0.64');
    expect(score.textContent).not.toMatch(/%/);
    const none = historyTable.querySelector('[data-activity-score-cell="none"]')!;
    expect(none).toHaveTextContent(`—${en.activity.noScore}`);
  });

  it('Sort: Highest score first goes into the URL and the request; Newest first is the default', async () => {
    historyItem({ anomalyLabel: 'normal', anomalyScore: 0.2, anomalyThreshold: 0.6421 });
    historyItem({ anomalyLabel: 'suspicious', anomalyScore: 0.9, anomalyThreshold: 0.6421 });
    const { user, location } = renderApp('/history', { signedInAs: OFFICER });
    await screen.findByTestId('history-count');
    const sort = screen.getByLabelText(en.activity.sort.label);
    expect(sort).toHaveValue('newest');
    expect(lastQuery('/verifier/sessions/history').get('sort')).toBeNull();
    await user.selectOptions(sort, 'score');
    await waitFor(() => expect(location()).toBe('/history?sort=score'));
    await waitFor(() =>
      expect(lastQuery('/verifier/sessions/history').get('sort')).toBe('anomaly_score'),
    );
    const cells = await waitFor(() => {
      const found = [
        ...screen
          .getByRole('table', { name: en.history.caption })
          .querySelectorAll('[data-activity-score-cell]'),
      ].map((cell) => cell.textContent);
      expect(found).toEqual(['0.90', '0.20']);
      return found;
    });
    expect(cells).toHaveLength(2);
    // the order is not a filter: no "Clear filters"; clearing filters keeps it
    expect(screen.queryByRole('button', { name: en.history.filters.clear })).toBeNull();
  });

  it('the URL keeps the sort with filters; a reload reads it back', async () => {
    historyItem({ anomalyLabel: 'suspicious', anomalyScore: 0.9, anomalyThreshold: 0.6421 });
    const { user, location } = renderApp('/history?activity=suspicious&sort=score', {
      signedInAs: OFFICER,
    });
    await screen.findByTestId('history-count');
    expect(screen.getByLabelText(en.activity.sort.label)).toHaveValue('score');
    await user.click(screen.getByRole('button', { name: en.history.filters.clear }));
    await waitFor(() => expect(location()).toBe('/history?sort=score'));
  });

  it('no match: Clear filters in the empty state keeps the order', async () => {
    const { user, location } = renderApp('/history?activity=suspicious&sort=score', {
      signedInAs: OFFICER,
    });
    expect(await screen.findByText(en.history.empty.title)).toBeInTheDocument();
    const clear = screen.getAllByRole('button', { name: en.history.filters.clear });
    await user.click(clear.at(-1)!);
    await waitFor(() => expect(location()).toBe('/history?sort=score'));
  });

  it('filters ↔ URL ↔ request', () => {
    expect(filtersFrom(new URLSearchParams('sort=score')).sort).toBe('score');
    expect(filtersFrom(new URLSearchParams('sort=anything')).sort).toBe('newest');
    expect(filtersToParams({ ...NO_FILTERS, sort: 'score' }).toString()).toBe('sort=score');
    expect(filtersToParams(NO_FILTERS).toString()).toBe('');
    expect(hasFilters({ ...NO_FILTERS, sort: 'score' })).toBe(false);
    expect(
      new URLSearchParams(
        historyQuery({ ...NO_FILTERS, sort: 'score' }, { isAdmin: false, cursor: null }),
      ).get('sort'),
    ).toBe('anomaly_score');
  });

  it('small screens: the card shows the score too', async () => {
    historyItem({ anomalyLabel: 'suspicious', anomalyScore: 0.7342, anomalyThreshold: 0.6421 });
    renderApp('/history', { signedInAs: OFFICER });
    const cards = await screen.findByRole('list', { name: en.history.caption });
    expect(cards.querySelector('[data-activity-score-cell="0.73"]')).not.toBeNull();
  });
});

// ---------------------------------------------------------------------------
describe('the Flagged activity page', () => {
  it('an administrator: a table with a caption, event words, template, score and threshold, reasons, review state', async () => {
    flaggedItem({
      type: 'submission_refused',
      by: null,
      occurredAt: '2026-12-01T09:00:00.000Z',
    });
    flaggedItem({
      type: 'verified',
      credentialType: 'urn:univault:vct:EmploymentCredential:1',
      review: {
        state: 'reviewed_legitimate',
        category: 'known_busy_period',
        reviewedBy: 'Lanka Talent Bridge Recruitment (Demo) Officer',
        reviewedAt: '2026-12-01T12:00:00.000Z',
        count: 1,
      },
    });
    flaggedItem({ by: ADMIN, occurredAt: '2026-12-01T16:40:00.000Z' });
    renderApp('/flagged', { signedInAs: ADMIN });
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Flagged activity' }),
    ).toBeInTheDocument();
    expect(await screen.findByTestId('flagged-count')).toHaveTextContent('3 flags shown');
    expect(screen.getByTestId('flagged-scope')).toHaveTextContent(text.scope.admin);
    expect(
      within(table())
        .getAllByRole('columnheader')
        .map((h) => h.textContent),
    ).toEqual(Object.values(text.columns));
    const rows = within(table()).getAllByRole('row').slice(1);
    expect(rows.map((row) => within(row).getAllByRole('cell')[1]!.textContent)).toEqual([
      'Verification started',
      'Verification accepted',
      'Submission refused',
    ]);
    const [started, accepted, refused] = rows;
    // time in Colombo with +05:30
    expect(within(started!).getAllByRole('cell')[0]).toHaveTextContent('(+05:30)');
    expect(within(started!).getAllByRole('cell')[0]).toHaveTextContent('10:10 PM');
    expect(within(started!).getAllByRole('cell')[2]).toHaveTextContent(
      'Employment verification (version 1)',
    );
    expect(within(accepted!).getAllByRole('cell')[2]).toHaveTextContent(
      'urn:univault:vct:EmploymentCredential:1',
    );
    expect(within(refused!).getAllByRole('cell')[2]).toHaveTextContent(text.noTemplate);
    expect(within(started!).getAllByRole('cell')[3]).toHaveTextContent('0.81 (flagged above 0.64)');
    // the reasons: shared words; holder-related generic, never a number
    const reasons = within(started!)
      .getAllByRole('listitem')
      .map((li) => li.textContent);
    expect(reasons).toEqual([
      en.activity.reasons.org_sessions_1h,
      en.activity.reasons.hour_of_day,
      en.activity.reasons.holder,
    ]);
    expect(within(started!).getAllByRole('cell')[4]!.textContent).not.toMatch(/credential_/);
    // review states: neutral, never a status colour
    expect(within(started!).getByText('New')).toBeInTheDocument();
    expect(within(accepted!).getByText('Reviewed: legitimate')).toBeInTheDocument();
    for (const badge of document.querySelectorAll('[data-review-state]'))
      expect(badge.className).not.toMatch(/status-/);
    expect(table().innerHTML).not.toMatch(/status-/);
  });

  it('an officer: the scope is explained; only the backend’s answer is shown (own sessions)', async () => {
    flaggedItem({ by: ADMIN });
    flaggedItem({ by: null });
    const own = flaggedItem();
    renderApp('/flagged', { signedInAs: OFFICER });
    expect(await screen.findByTestId('flagged-count')).toHaveTextContent('1 flag shown');
    expect(screen.getByTestId('flagged-scope')).toHaveTextContent(text.scope.officer);
    expect(within(table()).getAllByRole('row')).toHaveLength(2);
    expect(own.id).toBeTruthy();
  });

  it('filters: event type and review state into the URL and the request; dates as day bounds with +05:30', async () => {
    flaggedItem();
    const { user, location } = renderApp('/flagged', { signedInAs: ADMIN });
    await screen.findByTestId('flagged-count');
    await user.selectOptions(screen.getByLabelText(text.filters.type), 'submission_refused');
    await waitFor(() => expect(location()).toBe('/flagged?type=submission_refused'));
    await user.selectOptions(screen.getByLabelText(text.filters.review), 'new');
    await waitFor(() => expect(location()).toBe('/flagged?type=submission_refused&review=new'));
    await waitFor(() => {
      const query = lastQuery('/verifier/flagged-events?');
      expect([query.get('type'), query.get('review')]).toEqual(['submission_refused', 'new']);
    });
    expect(flaggedQuery({ ...NO_FLAGGED_FILTERS, from: '2026-12-01', to: '2026-12-02' }, 'c')).toBe(
      'from=2026-12-01T00%3A00%3A00.000%2B05%3A30&to=2026-12-02T23%3A59%3A59.999%2B05%3A30&limit=25&cursor=c',
    );
    expect(flaggedFiltersFrom(new URLSearchParams('type=nope&review=maybe&from=x'))).toEqual(
      NO_FLAGGED_FILTERS,
    );
    expect(
      flaggedFiltersToParams(
        flaggedFiltersFrom(new URLSearchParams('from=2026-12-01&to=2026-12-02')),
      ).toString(),
    ).toBe('from=2026-12-01&to=2026-12-02');
  });

  it('dates go into the URL; Clear filters in the filter card; an unknown event type and no reasons are worded', async () => {
    flaggedItem({ type: 'request_fetch_limit_exceeded', reasons: [] });
    const { user, location } = renderApp('/flagged', { signedInAs: ADMIN });
    await screen.findByTestId('flagged-count');
    expect(within(table()).getByText(text.types.other)).toBeInTheDocument();
    expect(within(table()).getByText(text.noReasons)).toBeInTheDocument();
    await user.type(screen.getByLabelText(en.history.filters.from), '2026-11-30');
    await waitFor(() => expect(location()).toBe('/flagged?from=2026-11-30'));
    await user.type(screen.getByLabelText(en.history.filters.to), '2026-12-02');
    await waitFor(() => expect(location()).toBe('/flagged?from=2026-11-30&to=2026-12-02'));
    await screen.findByTestId('flagged-count');
    await user.click(screen.getByRole('button', { name: text.filters.clear }));
    await waitFor(() => expect(location()).toBe('/flagged'));
  });

  it('a click anywhere on a row opens it; the panel shows the credential type', async () => {
    flaggedItem({ type: 'rejected', credentialType: 'urn:univault:vct:KYCCredential:1' });
    const { user } = renderApp('/flagged', { signedInAs: ADMIN });
    await screen.findByTestId('flagged-count');
    await user.click(within(table()).getAllByRole('cell')[3]!);
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText(text.detail.credentialType)).toBeInTheDocument();
    expect(dialog.getByText('urn:univault:vct:KYCCredential:1')).toBeInTheDocument();
  });

  it('empty: "No flagged activity for these filters", and Clear filters', async () => {
    const { user, location } = renderApp('/flagged?review=reviewed_concern', {
      signedInAs: ADMIN,
    });
    expect(await screen.findByText(text.empty.title)).toBeInTheDocument();
    expect(screen.getByText(text.empty.filtered)).toBeInTheDocument();
    const clear = screen.getAllByRole('button', { name: text.filters.clear });
    await user.click(clear.at(-1)!);
    await waitFor(() => expect(location()).toBe('/flagged'));
    expect(await screen.findByText(text.empty.description)).toBeInTheDocument();
  });

  it('an error: a message and Try again', async () => {
    flaggedFailures.list = true;
    flaggedItem();
    const { user } = renderApp('/flagged', { signedInAs: ADMIN });
    expect(await screen.findByText(text.loadFailed)).toBeInTheDocument();
    flaggedFailures.list = false;
    await user.click(screen.getByRole('button', { name: /try again/i }));
    expect(await screen.findByTestId('flagged-count')).toHaveTextContent('1 flag shown');
  });

  it('Load more: the next page by the cursor', async () => {
    for (let i = 0; i < 27; i += 1) flaggedItem();
    flaggedFailures.laterPageDelayMs = 300;
    const { user } = renderApp('/flagged', { signedInAs: ADMIN });
    expect(await screen.findByTestId('flagged-count')).toHaveTextContent('25 flags shown');
    await user.click(screen.getByRole('button', { name: en.history.loadMore }));
    expect(await screen.findByRole('button', { name: en.history.loadingMore })).toBeDisabled();
    await waitFor(() =>
      expect(screen.getByTestId('flagged-count')).toHaveTextContent('27 flags shown'),
    );
    expect(screen.getByText(text.end)).toBeInTheDocument();
  });

  it('small screens: cards, each a button that opens the flag', async () => {
    const item = flaggedItem();
    const { user } = renderApp('/flagged', { signedInAs: ADMIN });
    const cards = within(await screen.findByRole('list', { name: text.caption }));
    const card = cards.getByRole('button');
    expect(card).toHaveTextContent('Verification started');
    expect(card).toHaveTextContent('0.81 (flagged above 0.64)');
    await user.click(card);
    expect(await screen.findByRole('dialog')).toHaveAttribute('aria-modal', 'true');
    expect(document.querySelector(`[data-flagged-detail="${item.id}"]`)).not.toBeNull();
  });
});

// ---------------------------------------------------------------------------
describe('the detail panel and the review', () => {
  const openFirst = async (user: ReturnType<typeof renderApp>['user']) => {
    await screen.findByTestId('flagged-count');
    await user.click(within(table()).getAllByRole('button')[0]!);
    return within(await screen.findByRole('dialog'));
  };

  it('the panel: the flag (amber Unusual only here), advisory words, a link to the verification', async () => {
    const item = flaggedItem({ type: 'verified' });
    const { user } = renderApp('/flagged', { signedInAs: ADMIN });
    const dialog = await openFirst(user);
    expect(
      dialog.getByRole('heading', { name: 'Flag: Verification accepted' }),
    ).toBeInTheDocument();
    expect(dialog.getByText(en.activity.badges.suspicious)).toBeInTheDocument();
    expect(dialog.getByText(text.detail.advisory)).toBeInTheDocument();
    expect(dialog.getByText('iforest-v1')).toBeInTheDocument();
    expect(dialog.getByRole('link', { name: text.detail.viewResult })).toHaveAttribute(
      'href',
      resultPath(item.sessionId!),
    );
  });

  it('a session_created flag links to the verification; an organisation-level one has no link', async () => {
    const started = flaggedItem();
    flaggedItem({ by: null, type: 'submission_refused' });
    const { user } = renderApp('/flagged', { signedInAs: ADMIN });
    await screen.findByTestId('flagged-count');
    await user.click(within(table()).getAllByRole('button')[0]!);
    let dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText(text.detail.noSession)).toBeInTheDocument();
    expect(dialog.queryByRole('link')).toBeNull();
    await user.click(dialog.getByRole('button', { name: text.detail.close }));
    await user.click(within(table()).getAllByRole('button')[1]!);
    dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByRole('link', { name: text.detail.viewVerification })).toHaveAttribute(
      'href',
      historyPath(started.sessionId!),
    );
  });

  it('an administrator reviews: a decision, then a category of that decision; saved, the state and the menu count change', async () => {
    flaggedItem();
    flaggedItem();
    const { user } = renderApp('/flagged', { signedInAs: ADMIN });
    const nav = within(await screen.findByRole('navigation', { name: 'Main navigation' }));
    expect(
      await nav.findByRole('link', { name: 'Flagged activity 2 new flags' }),
    ).toBeInTheDocument();
    const dialog = await openFirst(user);
    const category = dialog.getByLabelText(text.review.category);
    expect(category).toBeDisabled();
    // nothing chosen: a message, nothing sent
    await user.click(dialog.getByRole('button', { name: text.review.save }));
    expect(dialog.getByRole('alert')).toHaveTextContent(text.review.incomplete);
    expect(requests.some((r) => r.method === 'POST')).toBe(false);
    await user.click(dialog.getByRole('radio', { name: text.review.decisions.concern }));
    expect(
      within(category)
        .getAllByRole('option')
        .map((o) => (o as HTMLOptionElement).value),
    ).toEqual(['', ...REVIEW_CATEGORIES.concern]);
    await user.selectOptions(category, 'suspected_misuse');
    // switching the decision drops a category that does not go with it
    await user.click(dialog.getByRole('radio', { name: text.review.decisions.legitimate }));
    expect(category).toHaveValue('');
    await user.selectOptions(category, 'staff_testing');
    await user.click(dialog.getByRole('button', { name: text.review.save }));
    expect(await dialog.findByText(text.review.saved)).toBeInTheDocument();
    const post = requests.find((r) => r.method === 'POST')!;
    expect(post.path).toMatch(/^\/verifier\/flagged-events\/f1a90000-.+\/review$/);
    expect(post.body).toEqual({ decision: 'legitimate', category: 'staff_testing' });
    expect(await dialog.findByText('Reviewed: legitimate')).toBeInTheDocument();
    expect(dialog.getByText(text.review.categories.staff_testing)).toBeInTheDocument();
    expect(
      dialog.getByText(/^By Lanka Talent Bridge Recruitment \(Demo\) Admin/),
    ).toBeInTheDocument();
    expect(
      await nav.findByRole('link', { name: 'Flagged activity 1 new flag' }),
    ).toBeInTheDocument();
    // no free text anywhere in the form
    expect(dialog.queryByRole('textbox')).toBeNull();
  });

  it('with "New" as the filter, the panel stays open after the review takes the flag out of the list', async () => {
    flaggedItem();
    const { user } = renderApp('/flagged?review=new', { signedInAs: ADMIN });
    const dialog = await openFirst(user);
    await user.click(dialog.getByRole('radio', { name: text.review.decisions.legitimate }));
    await user.selectOptions(dialog.getByLabelText(text.review.category), 'known_busy_period');
    await user.click(dialog.getByRole('button', { name: text.review.save }));
    expect(await dialog.findByText(text.review.saved)).toBeInTheDocument();
    expect(await screen.findByText(text.empty.title)).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toHaveTextContent('Reviewed: legitimate');
  });

  it('an officer reviews a flag of their own session; earlier reviews are counted', async () => {
    flaggedItem({
      review: {
        state: 'reviewed_legitimate',
        category: 'staff_testing',
        reviewedBy: 'Someone',
        reviewedAt: '2026-12-01T12:00:00.000Z',
        count: 1,
      },
    });
    const { user } = renderApp('/flagged', { signedInAs: OFFICER });
    const dialog = await openFirst(user);
    await user.click(dialog.getByRole('radio', { name: text.review.decisions.concern }));
    await user.selectOptions(dialog.getByLabelText(text.review.category), 'other');
    await user.click(dialog.getByRole('button', { name: text.review.save }));
    expect(await dialog.findByText('Reviewed: concern')).toBeInTheDocument();
    expect(dialog.getByText(/\(1 earlier review kept\)/)).toBeInTheDocument();
  });

  it('a flag no longer in scope (404) and a failed save are messages; nothing changes', async () => {
    flaggedItem();
    const { user } = renderApp('/flagged', { signedInAs: OFFICER });
    const dialog = await openFirst(user);
    flaggedFailures.review = 404;
    await user.click(dialog.getByRole('radio', { name: text.review.decisions.legitimate }));
    await user.selectOptions(dialog.getByLabelText(text.review.category), 'other');
    await user.click(dialog.getByRole('button', { name: text.review.save }));
    expect(await dialog.findByRole('alert')).toHaveTextContent(text.review.gone);
    flaggedFailures.review = 500;
    await user.click(dialog.getByRole('button', { name: text.review.save }));
    await waitFor(() => expect(dialog.getByRole('alert')).toHaveTextContent(text.review.failed));
    expect(flaggedItems[0]!.item.review.state).toBe('new');
  });

  it('Escape closes the panel', async () => {
    flaggedItem();
    const { user } = renderApp('/flagged', { signedInAs: ADMIN });
    await openFirst(user);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});

// ---------------------------------------------------------------------------
describe('the menu count', () => {
  it('no count without new flags, or when the summary fails', async () => {
    flaggedItem({
      review: {
        state: 'reviewed_concern',
        category: 'other',
        reviewedBy: 'X',
        reviewedAt: '2026-12-01T12:00:00.000Z',
        count: 1,
      },
    });
    renderApp('/', { signedInAs: ADMIN });
    const nav = within(await screen.findByRole('navigation', { name: 'Main navigation' }));
    await waitFor(() =>
      expect(requests.some((r) => r.path === '/verifier/flagged-events/summary')).toBe(true),
    );
    expect(nav.getByRole('link', { name: 'Flagged activity' })).toBeInTheDocument();
    expect(document.querySelector('[data-sidebar-badge]')).toBeNull();
  });

  it('an officer’s count is of their own flags; the pill is hidden from screen readers', async () => {
    flaggedItem({ by: ADMIN });
    flaggedItem({ by: null });
    flaggedItem();
    renderApp('/', { signedInAs: OFFICER });
    const nav = within(await screen.findByRole('navigation', { name: 'Main navigation' }));
    const link = await nav.findByRole('link', { name: 'Flagged activity 1 new flag' });
    const pill = link.querySelector('[data-sidebar-badge="flaggedActivity"]')!;
    expect(pill).toHaveTextContent('1');
    expect(pill).toHaveAttribute('aria-hidden', 'true');
  });

  it('a failed summary shows no count', async () => {
    flaggedFailures.summary = true;
    flaggedItem();
    renderApp('/', { signedInAs: ADMIN });
    const nav = within(await screen.findByRole('navigation', { name: 'Main navigation' }));
    await waitFor(() =>
      expect(requests.some((r) => r.path === '/verifier/flagged-events/summary')).toBe(true),
    );
    expect(nav.getByRole('link', { name: 'Flagged activity' })).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
describe('Sinhala and storage', () => {
  it('the page in Sinhala', async () => {
    await i18n.changeLanguage('si');
    flaggedItem();
    renderApp('/flagged', { signedInAs: OFFICER });
    expect(
      await screen.findByRole('heading', { level: 1, name: si.nav.flaggedActivity }),
    ).toBeInTheDocument();
    expect(await screen.findByRole('table', { name: si.flagged.caption })).toBeInTheDocument();
    expect(
      within(screen.getByRole('table', { name: si.flagged.caption })).getByText(
        si.flagged.types.session_created,
      ),
    ).toBeInTheDocument();
    expect(screen.getByTestId('flagged-scope')).toHaveTextContent(si.flagged.scope.officer);
    expect(
      within(screen.getByRole('table', { name: si.flagged.caption })).getByText(
        si.flagged.review.states.new,
      ),
    ).toBeInTheDocument();
  });

  it('nothing of the flags in localStorage or sessionStorage (only the session token)', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    flaggedItem();
    const { user } = renderApp('/flagged', { signedInAs: ADMIN });
    await screen.findByTestId('flagged-count');
    await user.click(within(table()).getAllByRole('button')[0]!);
    const dialog = within(await screen.findByRole('dialog'));
    await user.click(dialog.getByRole('radio', { name: text.review.decisions.legitimate }));
    await user.selectOptions(dialog.getByLabelText(text.review.category), 'other');
    await user.click(dialog.getByRole('button', { name: text.review.save }));
    await dialog.findByText(text.review.saved);
    const written = JSON.stringify(setItem.mock.calls);
    expect(written).not.toMatch(/f1a90000|iforest|legitimate|flagged/);
    setItem.mockRestore();
  });
});
