/**
 * New verification and its live screen (Decisions 041 and 042): choosing a template, the QR code (decoded) and where
 * its content is kept, the countdown on the server's clock, every state with its panel, icon and words, cancel, new QR
 * code, the result panels, what is read out and where the focus goes.
 */
import { act, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import jsQR from 'jsqr';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { progressStep, resultPath } from '../src/verify/session-states.js';
import { en, i18n, si } from '../src/i18n/index.js';
import { clearDisplayTimings, displayTimings } from '../src/verify/perf-log.js';
import {
  addSession,
  ADMIN,
  API,
  errorBody,
  moveSession,
  OFFICER,
  requests,
  server,
  SESSION_TTL_SECONDS,
  sessions,
  setServerOffset,
  setTemplates,
  TEMPLATES,
} from './mock-backend.js';
import { renderApp } from './render-app.js';

const text = en.verify;
const [EMPLOYMENT] = TEMPLATES as [(typeof TEMPLATES)[0]];
const NOW = new Date('2026-12-02T08:00:00.000Z');

/** Draws the QR code's SVG and reads it. */
function decodeQr(svg: Element, scale = 4): string | null {
  const side = Number(svg.getAttribute('viewBox')!.split(' ')[2]);
  const width = side * scale;
  const data = new Uint8ClampedArray(width * width * 4).fill(255);
  for (const [, x, y] of svg
    .querySelector('path')!
    .getAttribute('d')!
    .matchAll(/M(\d+) (\d+)h1v1h-1z/g)) {
    for (let dy = 0; dy < scale; dy += 1)
      for (let dx = 0; dx < scale; dx += 1) {
        const at = ((Number(y) * scale + dy) * width + Number(x) * scale + dx) * 4;
        data[at] = data[at + 1] = data[at + 2] = 0;
      }
  }
  return jsQR(data, width, width)?.data ?? null;
}

beforeEach(() => {
  vi.useFakeTimers({
    shouldAdvanceTime: true,
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
  });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});
const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const button = (name: string) => screen.getByRole('button', { name });
const qr = () => screen.queryByRole('img', { name: text.qrAlt });
const panel = () => document.querySelector('[data-panel]')!;
const announcer = () => screen.getByTestId('state-announcer');
const polls = () => requests.filter((r) => /^\/verifier\/sessions\/[^/]+\/status/.test(r.path));
const creations = () => requests.filter((r) => r.path === '/verifier/sessions');

async function open(who = OFFICER) {
  const view = renderApp('/verify', { signedInAs: who });
  const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
  await screen.findByRole('heading', { level: 1, name: 'New verification' });
  return { ...view, user };
}
async function started(who = OFFICER) {
  const view = await open(who);
  await view.user.click(await screen.findByRole('radio', { name: /Employment verification/ }));
  await view.user.click(button(text.start));
  await screen.findByRole('img', { name: text.qrAlt });
  return view;
}
/** The state changes on the server; the next poll (2 s) shows it. */
async function serverMoves(state: Parameters<typeof moveSession>[1], reason?: string) {
  moveSession(sessions.length - 1, state, reason ?? null);
  await advance(2000);
  await waitFor(() => expect(panel()).toHaveAttribute('data-panel', state));
}
const confirm = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
  await user.click(button(name));
  await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name }));
};

// ---------------------------------------------------------------------------
describe('choosing a template', () => {
  it.each([ADMIN, OFFICER])('only the enabled ones, as cards ($role)', async (who) => {
    await open(who);
    const choice = await screen.findByRole('radio');
    expect(choice).not.toBeChecked();
    expect(choice).toHaveAccessibleName(EMPLOYMENT.name.en);
    expect(choice).toHaveAccessibleDescription(EMPLOYMENT.purpose.en);
    const card = within(choice.parentElement!);
    expect(card.getByText('Full name')).toBeInTheDocument();
    expect(card.getByText('Work location (Optional)')).toBeInTheDocument();
    expect(button(text.start)).toBeDisabled();
  });

  it('double submission: while the creation is on its way the button is disabled ("Starting…", aria-busy), so a second click creates nothing', async () => {
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let sent = 0;
    // counts, waits, then lets the mock backend answer (a resolver that returns nothing passes the request on)
    server.use(
      http.post(`${API}/verifier/sessions`, async () => {
        sent += 1;
        await held;
      }),
    );
    const { user } = await open();
    await user.click(await screen.findByRole('radio', { name: /Employment verification/ }));
    await user.click(button(text.start));
    const starting = await screen.findByRole('button', { name: text.starting });
    expect(starting).toBeDisabled();
    expect(starting).toHaveAttribute('aria-busy', 'true');
    await user.click(starting);
    await user.dblClick(starting);
    expect(sent).toBe(1);
    release();
    await screen.findByRole('img', { name: text.qrAlt });
    expect(sent).toBe(1);
    expect(creations()).toHaveLength(1);
  });

  it('starts with the chosen one, and asks for nothing but its id', async () => {
    await started();
    expect(creations().map((r) => r.body)).toEqual([{ templateId: 'employment-verification' }]);
  });

  it.each([
    [ADMIN, text.none.administrator],
    [OFFICER, text.none.officer],
  ])('none is enabled: what to do (%#)', async (who, message) => {
    setTemplates(TEMPLATES.map((t) => ({ ...t, enabled: false })));
    await open(who);
    expect(await screen.findByText(message)).toBeInTheDocument();
    const link = within(screen.getByRole('main')).getByRole('link', { name: 'Request templates' });
    expect(link).toHaveAttribute('href', '/templates');
  });

  it('the list cannot be loaded: try again', async () => {
    server.use(
      http.get(
        `${API}/verifier/templates`,
        () => HttpResponse.json(errorBody('INTERNAL', 'x'), { status: 500 }),
        { once: true },
      ),
    );
    const { user } = await open();
    expect(await screen.findByText(en.templates.loadFailed)).toBeInTheDocument();
    await user.click(button(en.common.tryAgain));
    expect(await screen.findByRole('radio')).toBeInTheDocument();
  });

  it.each([
    ['TEMPLATE_NOT_ENABLED', 403, text.errors.notEnabled],
    ['TEMPLATE_NOT_FOUND', 404, text.errors.notEnabled],
    ['ISSUER_KEY_UNAVAILABLE', 503, text.errors.noKey],
    ['INTERNAL', 500, 'Reference: req-test-0001'],
  ])(
    'a refusal to start (%s) is explained, and the list is read again',
    async (code, status, message) => {
      server.use(
        http.post(`${API}/verifier/sessions`, () =>
          HttpResponse.json(errorBody(code, 'not shown'), { status }),
        ),
      );
      const { user } = await open();
      await user.click(await screen.findByRole('radio'));
      await user.click(button(text.start));
      expect(await screen.findByRole('alert')).toHaveTextContent(message);
      expect(screen.queryByText('not shown')).not.toBeInTheDocument();
      await waitFor(() =>
        expect(requests.filter((r) => r.path === '/verifier/templates')).toHaveLength(2),
      );
      expect(qr()).not.toBeInTheDocument();
    },
  );

  it('an answer whose QR content is no openid4vp:// address is not shown', async () => {
    server.use(
      http.post(`${API}/verifier/sessions`, () =>
        HttpResponse.json({
          sessionId: 'x',
          templateId: 'employment-verification',
          status: 'pending',
          version: 1,
          createdAt: NOW.toISOString(),
          expiresAt: NOW.toISOString(),
          serverTime: NOW.toISOString(),
          qrContent: 'https://evil.example',
        }),
      ),
    );
    const { user } = await open();
    await user.click(await screen.findByRole('radio'));
    await user.click(button(text.start));
    expect(await screen.findByRole('alert')).toHaveTextContent(text.errors.start);
    expect(qr()).not.toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
describe('the QR code', () => {
  it('decodes to exactly the backend’s content: openid4vp:// with client_id and request_uri', async () => {
    await started();
    const content = decodeQr(qr()!);
    expect(content).toBe(sessions[0]!.qrContent);
    const { protocol, searchParams } = new URL(content!);
    expect(protocol).toBe('openid4vp:');
    expect([...searchParams.keys()]).toEqual(['client_id', 'request_uri']);
  });

  it('is in no address, storage, cache or console, and the text is not on the page', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const log = vi.spyOn(console, 'log');
    const { location, queryClient } = await started();
    await advance(4000);
    const kept = JSON.stringify([
      location(),
      setItem.mock.calls,
      log.mock.calls,
      queryClient
        .getQueryCache()
        .getAll()
        .map((q) => q.state.data),
      requests.map((r) => r.path),
    ]);
    const part = new URL(sessions[0]!.qrContent).searchParams.get('request_uri')!;
    expect(kept).not.toContain(part);
    expect(document.body.innerHTML).not.toContain(part);
  });

  it('full screen: the same code, with the countdown, and it closes; it ends with the request', async () => {
    const { user } = await started();
    await user.click(button(text.actions.fullScreen));
    const overlay = within(screen.getByRole('dialog', { name: text.fullScreenTitle }));
    expect(decodeQr(overlay.getByRole('img', { name: text.qrAlt }))).toBe(sessions[0]!.qrContent);
    expect(overlay.getByRole('timer')).toBeInTheDocument();
    await user.click(overlay.getByRole('button', { name: text.actions.closeFullScreen }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await user.click(button(text.actions.fullScreen));
    await serverMoves('response_received');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });
});

// ---------------------------------------------------------------------------
describe('the header and the progress', () => {
  it('template name, start time and a short reference, never the whole id', async () => {
    await started();
    expect(screen.getByRole('heading', { level: 2, name: EMPLOYMENT.name.en })).toBeInTheDocument();
    expect(screen.getByText(/^Started at \d\d:\d\d/)).toBeInTheDocument();
    expect(screen.getByTestId('session-reference')).toHaveTextContent(/^[0-9A-F]{8}$/);
    expect(document.body.innerHTML).not.toContain(sessions[0]!.sessionId);
  });

  it('the steps follow the state', async () => {
    await started();
    const current = () =>
      within(screen.getByRole('navigation', { name: text.steps.label }))
        .getAllByRole('listitem')
        .findIndex((item) => item.getAttribute('aria-current') === 'step');
    expect(current()).toBe(0);
    await serverMoves('request_retrieved');
    expect(current()).toBe(1);
    await serverMoves('response_received');
    expect(current()).toBe(2);
    await serverMoves('verified');
    expect(current()).toBe(3);
  });
});

// ---------------------------------------------------------------------------
describe('every state', () => {
  const ICONS = {
    pending: 'lucide-qr-code',
    request_retrieved: 'lucide-smartphone',
    response_received: 'lucide-refresh-cw',
    verified: 'lucide-circle-check',
    rejected: 'lucide-circle-x',
    declined: 'lucide-hand',
    expired: 'lucide-clock',
    cancelled: 'lucide-ban',
  } as const;
  const badge = (state: keyof typeof ICONS) =>
    document.querySelector(`[data-state="${state}"]`)!.closest('[data-status]')!;

  it('pending: the QR code, the countdown, Cancel; the badge says Waiting', async () => {
    await started();
    expect(panel()).toHaveTextContent(text.states.pending.title);
    expect(badge('pending')).toHaveTextContent(text.badges.pending);
    expect(badge('pending')).toHaveAttribute('data-status', 'pending');
    expect(badge('pending').querySelector(`.${ICONS.pending}`)).not.toBeNull();
    expect(qr()).toBeInTheDocument();
    expect(screen.getByRole('timer')).toBeInTheDocument();
    expect(button(text.actions.cancel)).toBeEnabled();
  });

  it('request_retrieved: the QR code stays, with "The wallet opened the request"', async () => {
    await started();
    await serverMoves('request_retrieved');
    expect(panel()).toHaveTextContent("Opened on the holder's phone");
    expect(panel()).toHaveTextContent('The wallet opened the request.');
    expect(badge('request_retrieved').querySelector(`.${ICONS.request_retrieved}`)).not.toBeNull();
    expect(qr()).toBeInTheDocument(); // it may be fetched again
    expect(button(text.actions.cancel)).toBeEnabled();
  });

  it('response_received: "Checking response…", no QR code, no countdown, still polled', async () => {
    await started();
    await serverMoves('response_received');
    expect(panel()).toHaveTextContent(text.states.response_received.title);
    expect(badge('response_received')).toHaveTextContent(text.badges.response_received);
    expect(qr()).not.toBeInTheDocument();
    expect(screen.queryByRole('timer')).not.toBeInTheDocument();
    const asked = polls().length;
    await advance(4000);
    expect(polls().length).toBeGreaterThan(asked);
  });

  it.each<[keyof typeof ICONS, 'valid' | 'revoked' | 'expired', string, string]>([
    ['verified', 'valid', text.states.verified.title, text.states.verified.message],
    ['rejected', 'revoked', text.states.rejected.title, en.reasons.policy.issuer_not_accepted],
    ['declined', 'revoked', text.states.declined.title, text.states.declined.message],
    ['expired', 'expired', text.states.expired.title, text.states.expired.message],
    ['cancelled', 'expired', text.states.cancelled.title, text.states.cancelled.message],
  ])(
    '%s: its own panel, colours, icon and words; no QR code; polling stops',
    async (state, set, title, message) => {
      await started();
      await serverMoves(state, state === 'rejected' ? 'issuer_not_accepted' : 'access_denied');
      expect(panel()).toHaveClass(`bg-status-${set}-bg`);
      expect(panel().querySelector(`.${ICONS[state]}`)).not.toBeNull();
      expect(screen.getByRole('heading', { level: 3, name: title })).toBeInTheDocument();
      expect(panel()).toHaveTextContent(message);
      expect(badge(state)).toHaveTextContent(text.badges[state]);
      expect(badge(state)).toHaveAttribute('data-status', set);
      expect(qr()).not.toBeInTheDocument();
      expect(screen.queryByRole('timer')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: text.actions.cancel })).not.toBeInTheDocument();
      expect(button(text.actions.startNew)).toHaveAttribute('data-variant', 'primary');
      const asked = polls().length;
      await advance(20_000);
      expect(polls().length).toBe(asked);
    },
  );

  it.each(['verified', 'rejected'] as const)(
    '%s: "View result" is a link to the result page',
    async (state) => {
      await started();
      await serverMoves(state, state === 'rejected' ? 'wrong_nonce' : undefined);
      const link = within(panel() as HTMLElement).getByRole('link', {
        name: text.actions.viewResult,
      });
      expect(link).toHaveAttribute('href', resultPath(sessions.at(-1)!.sessionId));
      expect(text).not.toHaveProperty('viewResultLater');
    },
  );

  it.each(['declined', 'expired', 'cancelled'] as const)(
    '%s: no "View result" (nothing was checked)',
    async (state) => {
      await started();
      await serverMoves(state, state === 'declined' ? 'access_denied' : undefined);
      expect(
        within(panel() as HTMLElement).queryByRole('link', { name: text.actions.viewResult }),
      ).toBeNull();
    },
  );

  it('rejected: the reason in words (the shared texts); an unknown code gets the generic message', async () => {
    await started();
    await serverMoves('rejected', 'something_new');
    expect(panel()).toHaveTextContent(en.reasons.generic);
  });

  it('the progress of an expiry or cancellation stops where the session was', () => {
    const base = { requestRetrievedAt: null, responseReceivedAt: null };
    expect(progressStep({ ...base, state: 'expired' })).toBe(0);
    expect(progressStep({ ...base, state: 'cancelled', requestRetrievedAt: 'x' })).toBe(1);
    expect(
      progressStep({ state: 'cancelled', requestRetrievedAt: 'x', responseReceivedAt: 'y' }),
    ).toBe(2);
  });

  it('every icon is different, and every state has its own words', () => {
    expect(new Set(Object.values(ICONS)).size).toBe(8);
    expect(new Set(Object.values(text.badges)).size).toBe(8);
    expect(new Set(Object.values(text.states).map((s) => s.title)).size).toBe(8);
  });

  it('Start new verification: back to the choice of a template', async () => {
    const { user } = await started();
    await serverMoves('declined', 'access_denied');
    await user.click(button(text.actions.startNew));
    expect(await screen.findByRole('radio')).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------
describe('countdown, what is read out, and the focus', () => {
  it('counts on the server’s clock: a PC clock that is an hour wrong does not matter', async () => {
    setServerOffset(3_600_000);
    await started();
    expect(screen.getByRole('timer')).toHaveTextContent(/^0(5:00|4:5\d)$/);
    await advance(60_000);
    expect(screen.getByRole('timer')).toHaveTextContent(/^0(4:00|3:5\d)$/);
    expect(screen.getByText(/^Expires at \d\d:\d\d/)).toBeInTheDocument();
  });

  it('the countdown is read out only with a minute left and at the end', async () => {
    await started();
    const spoken = () => screen.getByRole('timer').parentElement!.querySelector('[aria-live]')!;
    expect(spoken).not.toThrow();
    expect(spoken()).toHaveTextContent(/^$/);
    await advance(120_000);
    expect(spoken()).toHaveTextContent(/^$/);
    await advance((SESSION_TTL_SECONDS - 120 - 50) * 1000);
    expect(spoken()).toHaveTextContent(text.announceLastMinute);
    expect(screen.getByRole('timer').parentElement).toHaveAttribute('data-warning', 'true');
    expect(screen.getByRole('timer')).not.toHaveAttribute('aria-live');
  });

  it('at zero the server is asked at once, and its "expired" ends it', async () => {
    await started();
    // the server has not noticed yet: hold its answer until the countdown is at zero
    const before = polls().length;
    await advance(SESSION_TTL_SECONDS * 1000 + 100);
    await waitFor(() => expect(panel()).toHaveAttribute('data-panel', 'expired'));
    expect(polls().length).toBeGreaterThan(before);
    expect(screen.getByRole('heading', { level: 3 })).toHaveTextContent(text.states.expired.title);
  });

  it('at zero without an answer of the server: the time is up, still waiting for its word', async () => {
    await started();
    server.use(http.get(`${API}/verifier/sessions/:id/status`, () => HttpResponse.error()));
    await advance(SESSION_TTL_SECONDS * 1000 + 100);
    expect(await screen.findByText(text.timeUp)).toBeInTheDocument();
    expect(qr()).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 3 })).not.toBeInTheDocument();
  });

  it('a polite live region names every change of state', async () => {
    await started();
    expect(announcer()).toHaveAttribute('aria-live', 'polite');
    expect(announcer()).toHaveTextContent(text.states.pending.title);
    await serverMoves('request_retrieved');
    expect(announcer()).toHaveTextContent("Opened on the holder's phone");
    await serverMoves('declined', 'access_denied');
    expect(announcer()).toHaveTextContent(text.states.declined.title);
  });

  it('the focus moves to the result’s heading when the session ends', async () => {
    await started();
    await serverMoves('verified');
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('heading', { level: 3, name: text.states.verified.title }),
      ),
    );
  });
});

describe('NFR-07 display timing (development only, Decision 067)', () => {
  beforeEach(() => clearDisplayTimings());

  it('from completed_at to the drawn result, once, on the server clock; Copy timings copies it', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const { user } = await started();
    await serverMoves('verified');
    const [timing] = displayTimings();
    expect(displayTimings()).toHaveLength(1);
    // the result came with the next poll: up to one interval after the server completed it
    expect(timing!.p6Ms).toBeGreaterThanOrEqual(1900);
    expect(timing!.p6Ms).toBeLessThanOrEqual(2600);
    expect(timing!.reference).toBe(sessions.at(-1)!.sessionId.slice(0, 8));
    expect(timing!.completedAt).toBe(sessions.at(-1)!.completedAt);
    expect(Object.keys(timing!).sort()).toEqual([
      'completedAt',
      'displayedAt',
      'offsetMs',
      'p6Ms',
      'reference',
      'state',
    ]);
    expect(info).toHaveBeenCalledWith(
      expect.stringMatching(/^\[NFR-07\] P6 \S{8} verified: \d+ ms$/),
    );

    await user.click(screen.getByTestId('copy-timings'));
    const copied = JSON.parse(await navigator.clipboard.readText()) as {
      kind: string;
      timings: unknown[];
    };
    expect(copied).toEqual({ kind: 'univault-nfr07-portal', version: 1, timings: [timing] });
    expect(await screen.findByText('Copied 1 timing')).toBeInTheDocument();
    // a refused clipboard write: the plain label again, nothing claimed as copied
    const write = vi
      .spyOn(navigator.clipboard, 'writeText')
      .mockRejectedValueOnce(new Error('denied'));
    await user.click(screen.getByTestId('copy-timings'));
    expect(await screen.findByText(en.verify.perf.copy)).toBeInTheDocument();
    write.mockRestore();
    // a later poll or render records nothing more
    await advance(4000);
    expect(displayTimings()).toHaveLength(1);
  });

  it('nothing for a session that had ended before the screen opened', async () => {
    const ended = addSession({
      state: 'verified',
      version: 4,
      completedAt: new Date(NOW.getTime() - 60_000).toISOString(),
    });
    renderApp(`/sessions/${ended.sessionId}`, { signedInAs: OFFICER });
    expect(await screen.findByTestId('copy-timings')).toBeInTheDocument();
    await advance(4000);
    expect(displayTimings()).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
describe('cancel and new QR code', () => {
  it('cancel asks first (in the page, never window.confirm); afterwards the cancelled panel', async () => {
    const native = vi.spyOn(window, 'confirm');
    const { user } = await started();
    await user.click(button(text.actions.cancel));
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: text.keep }),
    );
    expect(sessions[0]!.state).toBe('pending');
    await confirm(user, text.actions.cancel);
    await waitFor(() => expect(panel()).toHaveAttribute('data-panel', 'cancelled'));
    expect(sessions[0]!.state).toBe('cancelled');
    expect(qr()).not.toBeInTheDocument();
    expect(native).not.toHaveBeenCalled();
  });

  it('a failure to cancel says so, and the QR code stays', async () => {
    server.use(
      http.post(`${API}/verifier/sessions/:id/cancel`, () =>
        HttpResponse.json(errorBody('INTERNAL', 'x'), { status: 500 }),
      ),
    );
    const { user } = await started();
    await confirm(user, text.actions.cancel);
    expect(await screen.findByRole('alert')).toHaveTextContent(text.errors.cancel);
    expect(qr()).toBeInTheDocument();
    expect(button(text.actions.cancel)).toBeEnabled();
  });

  it('the holder declined first: nothing is cancelled (409), and the screen says what happened', async () => {
    const { user } = await started();
    moveSession(0, 'request_retrieved');
    moveSession(0, 'declined', 'access_denied');
    await confirm(user, text.actions.cancel);
    await waitFor(() => expect(panel()).toHaveAttribute('data-panel', 'declined'));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(sessions[0]!.state).toBe('declined');
  });

  it('a new QR code cancels the old one first (after asking; Keep changes nothing)', async () => {
    const { user } = await started();
    const first = decodeQr(qr()!);
    await user.click(button(text.actions.new));
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: text.keep }),
    );
    expect(sessions).toHaveLength(1);
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    await confirm(user, text.actions.new);
    await waitFor(() => expect(sessions).toHaveLength(2));
    await waitFor(() => expect(decodeQr(qr()!)).toBe(sessions[1]!.qrContent));
    expect(decodeQr(qr()!)).not.toBe(first);
    expect(sessions.map((s) => s.state)).toEqual(['cancelled', 'pending']);
  });

  it('a new QR code when the holder declined first: no new session, the decline is shown', async () => {
    const { user } = await started();
    moveSession(0, 'request_retrieved');
    moveSession(0, 'declined', 'access_denied');
    await confirm(user, text.actions.new);
    await waitFor(() => expect(panel()).toHaveAttribute('data-panel', 'declined'));
    expect(sessions).toHaveLength(1);
  });

  it('a new one that cannot be made: back to the choice, with the reason', async () => {
    const { user } = await started();
    server.use(http.post(`${API}/verifier/sessions`, () => HttpResponse.error()));
    await confirm(user, text.actions.new);
    expect(await screen.findByRole('alert')).toHaveTextContent(text.errors.start);
    expect(screen.getByRole('radio')).toBeInTheDocument();
  });

  it('at most one primary action at a time', async () => {
    const { user } = await started();
    const primary = () => document.querySelectorAll('main button[data-variant="primary"]');
    expect(primary()).toHaveLength(1);
    await confirm(user, text.actions.cancel);
    await waitFor(() => expect(panel()).toHaveAttribute('data-panel', 'cancelled'));
    expect(primary()).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
describe('in Sinhala', () => {
  it('the choice, the live screen, the steps and a result', async () => {
    const { user } = await open();
    await act(() => i18n.changeLanguage('si'));
    expect(await screen.findByText('සම්පූර්ණ නම')).toBeInTheDocument();
    await user.click(screen.getByRole('radio'));
    await user.click(button(si.verify.start));
    await screen.findByRole('img', { name: si.verify.qrAlt });
    expect(panel()).toHaveTextContent(si.verify.states.pending.title);
    expect(screen.getByRole('heading', { level: 2, name: EMPLOYMENT.name.si })).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: si.verify.steps.label })).toBeInTheDocument();
    await serverMoves('declined', 'access_denied');
    expect(screen.getByRole('heading', { level: 3 })).toHaveTextContent(
      si.verify.states.declined.title,
    );
  });
});
