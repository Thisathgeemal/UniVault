/**
 * New verification (Decision 041): choosing a template, the QR code (decoded), the countdown on the server's clock,
 * every status, cancel, new QR code, expiry, full screen, failures, and where the QR content is kept.
 */
import { act, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import jsQR from 'jsqr';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sessionView } from '../src/api/sessions.js';
import { en, i18n, si } from '../src/i18n/index.js';
import {
  ADMIN,
  API,
  errorBody,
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
const state = () =>
  screen.getAllByRole('status').find((element) => element.hasAttribute('data-view'))!;
const polls = () => requests.filter((r) => /^\/verifier\/sessions\/[^/]+$/.test(r.path)).length;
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
  // the first status has been answered: a test that changes it starts from a known state
  await waitFor(() => {
    expect(polls()).toBe(1);
    expect(view.queryClient.isFetching()).toBe(0);
  });
  return view;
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
    expect(card.getByText(EMPLOYMENT.name.en)).toBeInTheDocument();
    expect(card.getByText(EMPLOYMENT.purpose.en)).toBeInTheDocument();
    expect(card.getByText('Full name')).toBeInTheDocument();
    expect(card.getByText('Work location (Optional)')).toBeInTheDocument();
    expect(button(text.start)).toBeDisabled();
  });

  it('starts with the chosen one, and asks for nothing but its id', async () => {
    await started();
    expect(creations().map((r) => r.body)).toEqual([{ templateId: 'employment-verification' }]);
  });

  it('in Sinhala', async () => {
    const { user } = await started();
    await act(() => i18n.changeLanguage('si'));
    expect(state()).toHaveTextContent(si.verify.states.waiting.title);
    expect(screen.getByRole('heading', { name: EMPLOYMENT.name.si })).toBeInTheDocument();
    await confirm(user, si.verify.actions.cancel);
    await user.click(await screen.findByRole('button', { name: si.verify.actions.back }));
    expect(await screen.findByText('සම්පූර්ණ නම')).toBeInTheDocument();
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
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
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
    expect(searchParams.get('client_id')).toMatch(/^verifier_attestation:https:/);
    expect(searchParams.get('request_uri')).toMatch(/\/request$/);
  });

  it('is in no address, storage, cache or console, and the text is not on the page', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const log = vi.spyOn(console, 'log');
    const { location, queryClient } = await started();
    const { qrContent } = sessions[0]!;
    await advance(3000);
    const kept = JSON.stringify([
      location(),
      setItem.mock.calls,
      log.mock.calls,
      queryClient
        .getQueryCache()
        .getAll()
        .map((q) => q.state.data),
      queryClient
        .getMutationCache()
        .getAll()
        .map((m) => m.state),
    ]);
    const part = new URL(qrContent).searchParams.get('request_uri')!;
    expect(kept).not.toContain(part);
    expect(document.body.innerHTML).not.toContain(part);
  });

  it('full screen: the same code, with the countdown, and it closes', async () => {
    const { user } = await started();
    await user.click(button(text.actions.fullScreen));
    const overlay = within(screen.getByRole('dialog', { name: text.fullScreenTitle }));
    expect(decodeQr(overlay.getByRole('img', { name: text.qrAlt }))).toBe(sessions[0]!.qrContent);
    expect(overlay.getByRole('timer')).toBeInTheDocument();
    await user.click(overlay.getByRole('button', { name: text.actions.closeFullScreen }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('full screen ends with the verification', async () => {
    const { user } = await started();
    await user.click(button(text.actions.fullScreen));
    sessions[0]!.status = 'response_received';
    await advance(3000);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(state()).toHaveTextContent(text.states.received.title);
  });
});

// ---------------------------------------------------------------------------
describe('countdown and status', () => {
  it('counts on the server’s clock: a PC clock that is an hour wrong does not matter', async () => {
    setServerOffset(3_600_000);
    await started();
    expect(screen.getByRole('timer')).toHaveTextContent(/^0(5:00|4:5\d)$/);
    await advance(60_000);
    expect(screen.getByRole('timer')).toHaveTextContent(/^0(4:00|3:5\d)$/);
    expect(screen.getByText(/^Expires at \d\d:\d\d/)).toBeInTheDocument();
  });

  it('warns in the last minute, and says the minutes to screen readers', async () => {
    await started();
    expect(screen.getByText('5 minutes left to scan the QR code')).toBeInTheDocument();
    await advance((SESSION_TTL_SECONDS - 50) * 1000);
    expect(await screen.findByText(text.announceLastMinute)).toBeInTheDocument();
    expect(screen.getByRole('timer').parentElement).toHaveAttribute('data-warning', 'true');
  });

  it('follows the status: waiting, opened on the phone, response received; then it stops asking', async () => {
    await started();
    expect(state()).toHaveTextContent(text.states.waiting.title);
    sessions[0]!.status = 'request_fetched';
    await advance(3000);
    await waitFor(() => expect(state()).toHaveTextContent("Opened on the holder's phone"));
    expect(qr()).toBeInTheDocument(); // it may be fetched again
    sessions[0]!.status = 'response_received';
    await advance(3000);
    await waitFor(() => expect(state()).toHaveTextContent('Response received'));
    expect(qr()).not.toBeInTheDocument();
    expect(screen.queryByRole('timer')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: text.actions.cancel })).not.toBeInTheDocument();
    const asked = polls();
    await advance(15_000);
    expect(polls()).toBe(asked);
  });

  it('expires: no QR code, and the server is asked to confirm', async () => {
    await started();
    const before = polls();
    await advance(SESSION_TTL_SECONDS * 1000 + 1000);
    await waitFor(() => expect(state()).toHaveTextContent(text.states.expired.title));
    expect(qr()).not.toBeInTheDocument();
    expect(polls()).toBeGreaterThan(before);
    expect(button(text.actions.new)).toHaveAttribute('data-variant', 'primary');
  });

  it('a countdown at zero while the server cannot be reached: expired all the same', async () => {
    await started();
    server.use(http.get(`${API}/verifier/sessions/:id`, () => HttpResponse.error()));
    await advance(SESSION_TTL_SECONDS * 1000 + 1000);
    await waitFor(() => expect(state()).toHaveTextContent(text.states.expired.title));
  });

  it('the server’s word counts, not the countdown', () => {
    expect(sessionView('pending', 10)).toBe('waiting');
    expect(sessionView('request_fetched', 10)).toBe('opened');
    expect(sessionView('pending', 0)).toBe('expired');
    expect(sessionView('expired', 100)).toBe('expired');
    expect(sessionView('cancelled', 100)).toBe('cancelled');
    for (const status of ['response_received', 'verified', 'rejected'] as const)
      expect(sessionView(status, -5)).toBe('received');
  });
});

// ---------------------------------------------------------------------------
describe('cancel and new QR code', () => {
  it('cancel asks first; afterwards there is no QR code, and another template can be chosen', async () => {
    const { user } = await started();
    await user.click(button(text.actions.cancel));
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: text.keep }),
    );
    expect(sessions[0]!.status).toBe('pending');
    await confirm(user, text.actions.cancel);
    await waitFor(() => expect(state()).toHaveTextContent(text.states.cancelled.title));
    expect(sessions[0]!.status).toBe('cancelled');
    expect(qr()).not.toBeInTheDocument();
    await user.click(button(text.actions.back));
    expect(await screen.findByRole('radio')).toBeInTheDocument();
  });

  it('a new QR code cancels the old one first', async () => {
    const { user } = await started();
    const first = decodeQr(qr()!);
    await user.click(button(text.actions.new));
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: text.keep }),
    );
    expect(sessions).toHaveLength(1);
    await confirm(user, text.actions.new);
    await waitFor(() => expect(sessions).toHaveLength(2));
    await waitFor(() => expect(decodeQr(qr()!)).toBe(sessions[1]!.qrContent));
    expect(decodeQr(qr()!)).not.toBe(first);
    expect(sessions.map((s) => s.status)).toEqual(['cancelled', 'pending']);
    expect(state()).toHaveTextContent(text.states.waiting.title);
  });

  it('after it expired: a new one, without asking and without cancelling', async () => {
    const { user } = await started();
    await advance(SESSION_TTL_SECONDS * 1000 + 1000);
    await waitFor(() => expect(state()).toHaveTextContent(text.states.expired.title));
    await user.click(button(text.actions.new));
    await waitFor(() => expect(sessions).toHaveLength(2));
    await waitFor(() => expect(qr()).toBeInTheDocument());
    expect(requests.some((r) => r.path.endsWith('/cancel'))).toBe(false);
  });

  it('the answer came first: it is not cancelled and not replaced, and the screen says so', async () => {
    const { user } = await started();
    sessions[0]!.status = 'response_received';
    await confirm(user, text.actions.new);
    await waitFor(() => expect(state()).toHaveTextContent(text.states.received.title));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(sessions).toHaveLength(1);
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
    await waitFor(() => expect(state()).toHaveTextContent(text.states.cancelled.title));
    expect(primary()).toHaveLength(1);
  });
});
