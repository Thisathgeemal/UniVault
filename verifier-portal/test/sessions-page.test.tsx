/**
 * Active verifications (/sessions, Decision 042): in progress and recent, the empty state, refreshing every 5 s while
 * visible, opening a row (the live screen without the QR code), the menu, and Sinhala.
 */
import { act, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LIST_REFRESH_MS } from '../src/api/sessions.js';
import { en, i18n, si } from '../src/i18n/index.js';
import {
  ADMIN,
  addSession,
  API,
  errorBody,
  moveSession,
  OFFICER,
  requests,
  server,
  sessions,
} from './mock-backend.js';
import { renderApp } from './render-app.js';

const text = en.sessions;
const NOW = new Date('2026-12-02T08:00:00.000Z');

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
const section = (name: string) => within(screen.getByRole('region', { name }));
const lists = () => requests.filter((r) => r.path.startsWith('/verifier/sessions?'));

async function open(who = OFFICER) {
  const view = renderApp('/sessions', { signedInAs: who });
  const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
  await screen.findByRole('heading', { level: 1, name: en.nav.activeVerifications });
  return { ...view, user };
}

describe('the list', () => {
  it('in progress and recent: template, state, who started it, when, time left or when it ended', async () => {
    addSession({ createdBy: 'Nimali Officer' });
    addSession({ templateId: 'age-verification', createdBy: 'Kasun Admin' });
    moveSession(1, 'request_retrieved');
    addSession();
    moveSession(2, 'request_retrieved');
    moveSession(2, 'declined', 'access_denied');
    await open();
    const active = section(text.active);
    const rows = await active.findAllByRole('link');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('Age verification (18+)');
    expect(rows[0]).toHaveTextContent('Started by Kasun Admin');
    expect(rows[0]).toHaveTextContent(en.verify.badges.request_retrieved);
    expect(rows[0]).toHaveTextContent(/Time left\s*0[45]:\d\d/);
    expect(rows[1]).toHaveTextContent('Employment verification');
    expect(rows[1]).toHaveTextContent(/Started \d\d:\d\d/);
    expect(rows[1]).toHaveAttribute('href', `/sessions/${sessions[0]!.sessionId}`);
    const recent = section(text.recent);
    // the session cards (the section's heading also links to the whole history)
    const ended = (await recent.findAllByRole('link')).filter(
      (link) => link.textContent !== en.history.viewAll,
    );
    expect(ended).toHaveLength(1);
    expect(ended[0]).toHaveTextContent(en.verify.badges.declined);
    expect(ended[0]).toHaveTextContent(/Ended \d\d:\d\d/);
    expect(ended[0]).not.toHaveTextContent('Time left');
  });

  it('a template that is no longer known: a plain name in its row', async () => {
    addSession({ templateId: 'retired-template' });
    await open();
    expect(await section(text.active).findByRole('link')).toHaveTextContent(
      en.verify.unknownTemplate,
    );
  });

  it('the time left counts down on the server’s clock', async () => {
    addSession();
    await open();
    const row = await section(text.active).findByRole('link');
    expect(row).toHaveTextContent(/Time left\s*0(5:00|4:5\d)/); // rounded down
    await advance(61_000);
    expect(row).toHaveTextContent(/Time left\s*03:5\d/);
  });

  it('nothing in progress: what to do, with Start verification; nothing recent: says so', async () => {
    const { user, location } = await open();
    expect(await screen.findByText(text.empty.title)).toBeInTheDocument();
    expect(screen.getByText(text.recentEmpty)).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: en.verify.start }));
    expect(location()).toBe('/verify');
  });

  it('is asked for again every 5 s while visible, and shows what changed', async () => {
    addSession();
    await open();
    await section(text.active).findByRole('link');
    const before = lists().length;
    moveSession(0, 'request_retrieved');
    moveSession(0, 'response_received');
    await advance(LIST_REFRESH_MS);
    await waitFor(() => expect(lists().length).toBeGreaterThan(before));
    await waitFor(() =>
      expect(section(text.active).getByRole('link')).toHaveTextContent(
        en.verify.badges.response_received,
      ),
    );
  });

  it('cannot be loaded: try again', async () => {
    server.use(
      http.get(`${API}/verifier/sessions`, () =>
        HttpResponse.json(errorBody('INTERNAL', 'x'), { status: 500 }),
      ),
    );
    const { user } = await open();
    const problems = await screen.findAllByText(text.loadFailed);
    expect(problems).toHaveLength(2);
    server.resetHandlers();
    for (const retry of screen.getAllByRole('button', { name: en.common.tryAgain }))
      await user.click(retry);
    expect(await screen.findByText(text.empty.title)).toBeInTheDocument();
    expect(screen.getByText(text.recentEmpty)).toBeInTheDocument();
  });

  it('is in the menu for both roles, after New verification, and marks itself for a live screen', async () => {
    for (const who of [ADMIN, OFFICER]) {
      const view = await open(who);
      const nav = within(screen.getByRole('navigation', { name: 'Main navigation' }));
      const names = nav.getAllByRole('link').map((link) => link.textContent);
      expect(names.indexOf(en.nav.activeVerifications)).toBe(
        names.indexOf(en.nav.newVerification) + 1,
      );
      view.unmount();
    }
  });
});

describe('a row opens the live screen', () => {
  it('without the QR code (only where it was started), with Cancel and a way back', async () => {
    addSession({ createdBy: 'Nimali Officer' });
    const { user, location } = await open();
    await user.click(await section(text.active).findByRole('link'));
    expect(location()).toBe(`/sessions/${sessions[0]!.sessionId}`);
    expect(await screen.findByText(en.verify.qrNotShown.title)).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: en.verify.qrAlt })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: en.verify.actions.fullScreen })).toBeNull();
    expect(screen.queryByRole('button', { name: en.verify.actions.new })).toBeNull();
    expect(screen.getByRole('timer')).toBeInTheDocument();
    const nav = within(screen.getByRole('navigation', { name: 'Main navigation' }));
    expect(nav.getByRole('link', { name: en.nav.activeVerifications })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await user.click(screen.getByRole('link', { name: en.verify.actions.backToList }));
    expect(location()).toBe('/sessions');
  });

  it('cancel from there: the cancelled panel; Start new verification goes to /verify', async () => {
    addSession();
    const { user, location } = await open();
    await user.click(await section(text.active).findByRole('link'));
    await user.click(await screen.findByRole('button', { name: en.verify.actions.cancel }));
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', {
        name: en.verify.actions.cancel,
      }),
    );
    expect(
      await screen.findByRole('heading', { level: 3, name: en.verify.states.cancelled.title }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: en.verify.actions.startNew }));
    expect(location()).toBe('/verify');
  });

  it('checking a response: the spinner panel and the way back', async () => {
    addSession();
    moveSession(0, 'request_retrieved');
    moveSession(0, 'response_received');
    renderApp(`/sessions/${sessions[0]!.sessionId}`, { signedInAs: OFFICER });
    expect(await screen.findByText(en.verify.states.response_received.message)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: en.verify.actions.backToList })).toBeInTheDocument();
  });

  it('a template that is no longer known: a plain name', async () => {
    addSession({ templateId: 'retired-template' });
    renderApp(`/sessions/${sessions[0]!.sessionId}`, { signedInAs: OFFICER });
    expect(
      await screen.findByRole('heading', { level: 2, name: en.verify.unknownTemplate }),
    ).toBeInTheDocument();
  });
});

describe('in Sinhala', () => {
  it('the page, the sections and a row', async () => {
    addSession();
    await open();
    await act(() => i18n.changeLanguage('si'));
    expect(
      await screen.findByRole('heading', { level: 1, name: si.nav.activeVerifications }),
    ).toBeInTheDocument();
    const row = await within(screen.getByRole('region', { name: si.sessions.active })).findByRole(
      'link',
    );
    expect(row).toHaveTextContent(si.verify.badges.pending);
    expect(screen.getByText(si.sessions.recentEmpty)).toBeInTheDocument();
  });
});
