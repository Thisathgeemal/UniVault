/**
 * Polling the live status (useVerificationSessionStatus, Decision 042), through the live page of a session opened from
 * the list: every 2 s with sinceVersion, 204 keeps the state, stops at a final state, pauses in a hidden tab, never two
 * requests at once, aborted on unmount, backs off 2 → 4 → 8 → 15 s on failures and recovers, 401 and 404.
 */
import { act, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { delay, http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { STATUS_BACKOFF_MS, STATUS_POLL_MS } from '../src/api/sessions.js';
import { en } from '../src/i18n/index.js';
import { backoffMs } from '../src/verify/use-session-status.js';
import {
  addSession,
  API,
  errorBody,
  moveSession,
  OFFICER,
  server,
  sessions,
} from './mock-backend.js';
import { renderApp } from './render-app.js';

const text = en.verify;
const NOW = new Date('2026-12-02T08:00:00.000Z');
const STATUS = `${API}/verifier/sessions/:id/status`;

let hidden = false;
beforeEach(() => {
  vi.useFakeTimers({
    shouldAdvanceTime: true,
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
  });
  vi.setSystemTime(NOW);
  hidden = false;
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
});
afterEach(() => {
  server.events.removeAllListeners();
  vi.useRealTimers();
  vi.restoreAllMocks();
});
const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const panel = () => document.querySelector('[data-panel]');

/** Every status request: when (fake clock) and with which sinceVersion; then the mock backend answers. */
const asked: { at: number; since: string | null }[] = [];
function watch() {
  asked.length = 0;
  // an event, not a handler: whichever handler answers, every request is seen
  server.events.on('request:start', ({ request }) => {
    const url = new URL(request.url);
    if (request.method === 'GET' && /\/verifier\/sessions\/[^/]+\/status$/.test(url.pathname))
      asked.push({ at: Date.now(), since: url.searchParams.get('sinceVersion') });
  });
}
async function live() {
  watch();
  const session = addSession();
  const view = renderApp(`/sessions/${session.sessionId}`, { signedInAs: OFFICER });
  await advance(0);
  await waitFor(() => expect(panel()).toHaveAttribute('data-panel', 'pending'));
  return view;
}
/** Seconds between requests (rounded: real time drifts into the fake clock by a few ms). */
const gaps = () => asked.slice(1).map((a, i) => Math.round((a.at - asked[i]!.at) / 1000));

describe('polling', () => {
  it('asks at once, then every 2 s with the last version; a 204 keeps the state', async () => {
    await live();
    expect(asked.map((a) => a.since)).toEqual([null]);
    await advance(STATUS_POLL_MS * 3);
    expect(gaps()).toEqual([2, 2, 2]);
    expect(asked.slice(1).map((a) => a.since)).toEqual(['1', '1', '1']);
    expect(panel()).toHaveAttribute('data-panel', 'pending');
    moveSession(0, 'request_retrieved');
    await advance(STATUS_POLL_MS);
    await waitFor(() => expect(panel()).toHaveAttribute('data-panel', 'request_retrieved'));
    await advance(STATUS_POLL_MS);
    expect(asked.at(-1)!.since).toBe('2');
  });

  it('stops at a final state', async () => {
    await live();
    moveSession(0, 'request_retrieved');
    moveSession(0, 'declined', 'access_denied');
    await advance(STATUS_POLL_MS);
    await waitFor(() => expect(panel()).toHaveAttribute('data-panel', 'declined'));
    const count = asked.length;
    await advance(60_000);
    // nor when the tab is shown again
    hidden = true;
    document.dispatchEvent(new Event('visibilitychange'));
    hidden = false;
    document.dispatchEvent(new Event('visibilitychange'));
    await advance(10_000);
    expect(asked).toHaveLength(count);
  });

  it('a refresh or a visible tab during a request in flight waits for it, then asks at once', async () => {
    watch();
    let count = 0;
    server.use(
      http.get(STATUS, async () => {
        count += 1;
        // the second answer is slow and from before the cancel (unchanged); the others are quick and current
        if (count !== 2) return undefined;
        await delay(3000);
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const session = addSession();
    renderApp(`/sessions/${session.sessionId}`, { signedInAs: OFFICER });
    await advance(0);
    await waitFor(() => expect(panel()).toHaveAttribute('data-panel', 'pending'));
    const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
    await advance(STATUS_POLL_MS + 10); // the second request is in flight now
    expect(asked).toHaveLength(2);
    document.dispatchEvent(new Event('visibilitychange')); // visible: no second request at once
    expect(asked).toHaveLength(2);
    await user.click(screen.getByRole('button', { name: text.actions.cancel }));
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: text.actions.cancel }),
    );
    await advance(3100); // the request in flight answers; the refresh follows at once, not 2 s later
    await waitFor(() => expect(asked).toHaveLength(3));
    expect(asked[2]!.at - asked[1]!.at).toBeLessThan(4600);
    await waitFor(() => expect(panel()).toHaveAttribute('data-panel', 'cancelled'));
  }, 15_000);

  it('a session that is already final is asked for once', async () => {
    watch();
    const session = addSession({ state: 'cancelled', completedAt: NOW.toISOString(), version: 2 });
    renderApp(`/sessions/${session.sessionId}`, { signedInAs: OFFICER });
    await advance(0);
    await waitFor(() => expect(panel()).toHaveAttribute('data-panel', 'cancelled'));
    await advance(30_000);
    expect(asked).toHaveLength(1);
  });

  it('pauses while the tab is hidden, and asks at once when it is visible again', async () => {
    await live();
    hidden = true;
    document.dispatchEvent(new Event('visibilitychange'));
    const count = asked.length;
    await advance(30_000);
    expect(asked).toHaveLength(count);
    vi.setSystemTime(Date.now());
    hidden = false;
    document.dispatchEvent(new Event('visibilitychange'));
    await advance(0);
    expect(asked).toHaveLength(count + 1);
    await advance(STATUS_POLL_MS);
    expect(asked).toHaveLength(count + 2);
  });

  it('a hidden tab aborts the request in flight; its late answer changes nothing', async () => {
    watch();
    const session = addSession();
    server.use(
      http.get(STATUS, async () => {
        await delay(1000);
        return HttpResponse.json(errorBody('INTERNAL', 'x'), { status: 500 });
      }),
    );
    renderApp(`/sessions/${session.sessionId}`, { signedInAs: OFFICER });
    await advance(0);
    hidden = true;
    document.dispatchEvent(new Event('visibilitychange'));
    await advance(5000);
    expect(screen.queryByTestId('reconnecting')).not.toBeInTheDocument();
  });

  it('never two requests at once: a slow answer delays the next one', async () => {
    watch();
    let open = 0;
    let most = 0;
    server.use(
      http.get(STATUS, async () => {
        open += 1;
        most = Math.max(most, open);
        await delay(5000);
        open -= 1;
      }),
    );
    const session = addSession();
    renderApp(`/sessions/${session.sessionId}`, { signedInAs: OFFICER });
    await advance(30_000);
    expect(most).toBe(1);
    expect(asked.length).toBeGreaterThanOrEqual(3);
    // each one waits for the answer before (5 s) and then 2 s
    expect(gaps().every((gap) => gap >= 7)).toBe(true);
  });

  it('leaving the page aborts the request in flight and stops polling', async () => {
    watch();
    const abort = vi.spyOn(AbortController.prototype, 'abort');
    server.use(
      http.get(STATUS, async () => {
        await delay(5000);
      }),
    );
    const session = addSession();
    const view = renderApp(`/sessions/${session.sessionId}`, { signedInAs: OFFICER });
    await advance(500);
    await waitFor(() => expect(asked).toHaveLength(1));
    abort.mockClear();
    view.unmount();
    expect(abort).toHaveBeenCalled();
    await advance(30_000);
    expect(asked).toHaveLength(1);
  });
});

describe('failures', () => {
  it('no connection or 5xx: the last state stays, "reconnecting", and 2 → 4 → 8 → 15 → 15 s; a success resets it', async () => {
    await live();
    let failing = true;
    server.use(
      http.get(STATUS, () =>
        failing ? HttpResponse.json(errorBody('INTERNAL', 'x'), { status: 503 }) : undefined,
      ),
    );
    asked.length = 0;
    await advance(STATUS_POLL_MS); // the first failure
    await waitFor(() => expect(screen.getByTestId('reconnecting')).toBeInTheDocument());
    expect(screen.getByTestId('reconnecting')).toHaveTextContent(text.reconnecting);
    expect(panel()).toHaveAttribute('data-panel', 'pending');
    await advance(2000 + 4000 + 8000 + 15000 + 15000);
    expect(gaps()).toEqual([2, 4, 8, 15, 15]);
    failing = false;
    await advance(15000);
    await waitFor(() => expect(screen.queryByTestId('reconnecting')).not.toBeInTheDocument());
    const recovered = asked.length;
    await advance(STATUS_POLL_MS);
    expect(asked).toHaveLength(recovered + 1);
  });

  it('the backoff table', () => {
    expect([1, 2, 3, 4, 5, 9].map(backoffMs)).toEqual([2000, 4000, 8000, 15000, 15000, 15000]);
    expect(STATUS_BACKOFF_MS).toEqual([2000, 4000, 8000, 15000]);
  });

  it('a network error and an unreadable answer count as failures too', async () => {
    await live();
    server.use(http.get(STATUS, () => HttpResponse.error(), { once: true }));
    server.use(http.get(STATUS, () => HttpResponse.json({ nonsense: true }), { once: true }));
    await advance(STATUS_POLL_MS);
    await waitFor(() => expect(screen.getByTestId('reconnecting')).toBeInTheDocument());
  });

  it('401: the session has ended: signed out to the login page, polling stops', async () => {
    const { location } = await live();
    server.use(
      http.get(STATUS, () =>
        HttpResponse.json(errorBody('TOKEN_EXPIRED', 'expired'), { status: 401 }),
      ),
    );
    await advance(STATUS_POLL_MS);
    await waitFor(() => expect(location()).toMatch(/^\/login/));
    const count = asked.length;
    await advance(30_000);
    expect(asked).toHaveLength(count);
  });

  it.each([
    ['unknown, or another organisation’s', '00000000-0000-4000-8000-000000000099'],
    ['not an id at all', 'not-an-id'],
  ])('404 or 400 (%s): "Session not found", a way back, no more polling', async (_label, id) => {
    watch();
    server.use(
      http.get(STATUS, ({ params }) =>
        params.id === 'not-an-id'
          ? HttpResponse.json(errorBody('VALIDATION_ERROR', 'x'), { status: 400 })
          : undefined,
      ),
    );
    renderApp(`/sessions/${id}`, { signedInAs: OFFICER });
    await advance(0);
    expect(await screen.findByText(text.notFound.title)).toBeInTheDocument();
    expect(screen.getByText(text.notFound.message)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: text.actions.backToList })).toHaveAttribute(
      'href',
      '/sessions',
    );
    await advance(30_000);
    expect(asked).toHaveLength(1);
    expect(sessions).toHaveLength(0);
  });
});
