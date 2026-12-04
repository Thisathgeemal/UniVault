/** Request templates: cards, badges, reasons, the DCQL query, the switch (administrators), read-only (officers). */
import { screen, waitFor, within } from '@testing-library/react';
import { delay, http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { en, si } from '../src/i18n/index.js';
import { ADMIN, API, errorBody, OFFICER, requests, server, TEMPLATES } from './mock-backend.js';
import { renderApp } from './render-app.js';

const text = en.templates;
const [EMPLOYMENT, AGE] = TEMPLATES as [(typeof TEMPLATES)[0], (typeof TEMPLATES)[0]];
const open = async (who = ADMIN) => {
  const view = renderApp('/templates', { signedInAs: who });
  await screen.findByRole('list', { name: 'Request templates' });
  return view;
};
const card = (template = EMPLOYMENT, language: 'en' | 'si' = 'en') =>
  within(screen.getByRole('region', { name: template.name[language] }));
const toggle = (template = EMPLOYMENT) => card(template).getByRole('switch', { name: text.toggle });
const patches = () =>
  requests.filter((r) => r.method === 'PATCH').map((r) => [r.path, r.body] as const);

describe('a card', () => {
  it('says the name, the purpose, the credential type, the issuers and the employer', async () => {
    await open();
    expect(
      screen.getByRole('heading', { level: 1, name: 'Request templates' }),
    ).toBeInTheDocument();
    const employment = card();
    expect(employment.getByRole('heading', { level: 2 })).toHaveTextContent(EMPLOYMENT.name.en);
    expect(employment.getByText(EMPLOYMENT.purpose.en)).toBeInTheDocument();
    expect(employment.getByText('Employment credential')).toBeInTheDocument();
    expect(employment.getByText('Any UniVault issuer of this credential type')).toBeInTheDocument();
    expect(employment.getByText('Employer')).toBeInTheDocument();
    expect(employment.getByText(text.fromIssuer)).toBeInTheDocument();
    const age = card(AGE);
    expect(age.getByText('KYC credential and Employment credential')).toBeInTheDocument();
    expect(age.getByText('bank-a and bank-b')).toBeInTheDocument();
    expect(age.queryByText(text.fromIssuer)).not.toBeInTheDocument();
  });

  it('shows a template’s own status age limit (Decision 060), and nothing for one without', async () => {
    await open();
    expect(card(AGE).getByText(text.statusAgeLimit)).toBeInTheDocument();
    expect(card(AGE).getByText('Must be no older than 60 seconds')).toBeInTheDocument();
    expect(card().queryByText(text.statusAgeLimit)).not.toBeInTheDocument();
  });

  it('marks each attribute Required or Optional, and gives the reason when it is opened', async () => {
    const { user } = await open();
    const items = within(
      card().getByRole('list', { name: `What is asked for: ${EMPLOYMENT.name.en}` }),
    ).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(within(items[0]!).getByText('Required')).toBeInTheDocument();
    expect(within(items[1]!).getByText('Optional')).toBeInTheDocument();
    const reason = within(items[0]!).getByText('To know whose employment it is.');
    expect(reason).not.toBeVisible();
    await user.click(within(items[0]!).getByText('Full name'));
    expect(reason).toBeVisible();
    expect(within(items[1]!).getByText('To know the branch.')).not.toBeVisible();
  });

  it('Required and Optional each have an icon as well as the word (Decision 047), in both languages', async () => {
    const { user } = await open();
    const items = () =>
      within(
        card().getByRole('list', { name: `What is asked for: ${EMPLOYMENT.name.en}` }),
      ).getAllByRole('listitem');
    const icon = (item: HTMLElement) => item.querySelector('svg[data-icon]');
    expect(icon(items()[0]!)).toHaveAttribute('data-icon', 'required');
    expect(icon(items()[1]!)).toHaveAttribute('data-icon', 'optional');
    // decorative: the word says it
    for (const item of items()) expect(icon(item)).toHaveAttribute('aria-hidden', 'true');
    await user.selectOptions(screen.getByLabelText('Language'), 'si');
    const si0 = within(
      card(EMPLOYMENT, 'si').getByRole('list', { name: `ඉල්ලන දේ: ${EMPLOYMENT.name.si}` }),
    ).getAllByRole('listitem');
    expect(within(si0[0]!).getByText(si.templates.required)).toBeInTheDocument();
    expect(within(si0[1]!).getByText(si.templates.optional)).toBeInTheDocument();
    expect(icon(si0[1]!)).toHaveAttribute('data-icon', 'optional');
  });

  it('has the DCQL query and the version in collapsed technical details', async () => {
    const { user } = await open();
    const json = card().getByText(/"format": "dc\+sd-jwt"/);
    expect(json).not.toBeVisible();
    await user.click(card().getByText(text.technical));
    expect(json).toBeVisible();
    expect(JSON.parse(json.textContent!)).toEqual(EMPLOYMENT.dcql);
    expect(card().getByText(/^employment-verification, version 1/)).toBeVisible();
    expect(card().getByRole('button', { name: text.copy })).toBeInTheDocument();
  });

  it('marks a template that is not enabled in words, not only by colour', async () => {
    await open();
    expect(card(EMPLOYMENT).getByText('Enabled')).toBeInTheDocument();
    expect(card(AGE).getByText('Not enabled')).toBeInTheDocument();
    expect(card(AGE).queryByText('Enabled')).not.toBeInTheDocument();
  });

  it('is in Sinhala, with the schema labels', async () => {
    const { user } = await open();
    await user.selectOptions(screen.getByLabelText('Language'), 'si');
    const employment = card(EMPLOYMENT, 'si');
    expect(employment.getByText('සම්පූර්ණ නම')).toBeInTheDocument();
    expect(employment.getByText(si.templates.required)).toBeInTheDocument();
    expect(employment.getByText(si.templates.anyIssuer)).toBeInTheDocument();
    expect(employment.getByText('රැකියා අක්තපත්‍රය')).toBeInTheDocument();
    expect(employment.queryByText('Full name')).not.toBeInTheDocument();
  });
});

describe('the history', () => {
  const history = (template = EMPLOYMENT) =>
    card(template)
      .getByRole('list', { name: `Latest changes: ${template.name.en}` })
      .querySelectorAll('li');

  it.each([ADMIN, OFFICER])('says who, when and on or off, newest first ($role)', async (who) => {
    await open(who);
    const lines = [...history()].map((li) => li.textContent);
    expect(lines).toEqual([
      expect.stringMatching(`^Enabled · ${ADMIN.displayName.replace(/[()]/g, '.')} · Dec 1, 2026`),
      expect.stringMatching(/^Disabled · Nimali Admin · Nov 30, 2026/),
      'Enabled · Set up by UniVault · not a date', // shown as it is
    ]);
    expect(history()[0]!.querySelector('time')).toHaveAttribute(
      'datetime',
      '2026-12-01T10:00:00.000Z',
    );
    // none for a template that nobody has decided about
    expect(
      card(AGE).queryByRole('list', { name: `Latest changes: ${AGE.name.en}` }),
    ).not.toBeInTheDocument();
  });

  it('is under the switch, and has a change at once', async () => {
    const { user } = await open();
    await user.click(toggle(AGE));
    await screen.findByText('Age verification (18+) is enabled.');
    expect(history(AGE)).toHaveLength(1);
    expect(history(AGE)[0]).toHaveTextContent(`Enabled · ${ADMIN.displayName}`);
    const follows = toggle(AGE).compareDocumentPosition(history(AGE)[0]!);
    expect(follows & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('is in Sinhala', async () => {
    const { user } = await open();
    await user.selectOptions(screen.getByLabelText('Language'), 'si');
    const list = card(EMPLOYMENT, 'si').getByRole('list', { name: /^නවතම වෙනස්කම්/ });
    expect(list).toHaveTextContent(si.templates.disabled);
    expect(list).toHaveTextContent(si.templates.setUp);
  });
});

describe('the switch (administrators)', () => {
  it('enables and disables, and says so', async () => {
    const { user } = await open();
    expect(toggle(EMPLOYMENT)).toBeChecked();
    expect(toggle(AGE)).not.toBeChecked();
    await user.click(toggle(AGE));
    expect(await screen.findByText('Age verification (18+) is enabled.')).toBeInTheDocument();
    expect(toggle(AGE)).toBeChecked();
    expect(card(AGE).getByText('Enabled')).toBeInTheDocument();
    await user.click(toggle(EMPLOYMENT));
    expect(
      await screen.findByText('Employment verification is no longer enabled.'),
    ).toBeInTheDocument();
    expect(card(EMPLOYMENT).getByText('Not enabled')).toBeInTheDocument();
    expect(toggle(AGE)).toBeChecked(); // the other one stays
    expect(patches()).toEqual([
      ['/verifier/templates/age-verification', { enabled: true }],
      ['/verifier/templates/employment-verification', { enabled: false }],
    ]);
  });

  it('cannot be pressed twice while it is saved, and the badge waits for the answer', async () => {
    server.use(
      http.patch(`${API}/verifier/templates/:id`, async () => {
        await delay(100);
        return HttpResponse.json({ template: { ...AGE, enabled: true } });
      }),
    );
    const { user } = await open();
    await user.click(toggle(AGE));
    await waitFor(() => expect(toggle(AGE)).toBeDisabled());
    expect(card(AGE).getByText('Not enabled')).toBeInTheDocument();
    expect(await card(AGE).findByText('Enabled')).toBeInTheDocument();
    expect(toggle(AGE)).toBeEnabled();
  });

  it('a failure says so with the reference, and the saved state is asked again', async () => {
    server.use(
      http.patch(`${API}/verifier/templates/:id`, () =>
        HttpResponse.json(errorBody('INTERNAL', 'x'), { status: 500 }),
      ),
    );
    const { user } = await open();
    await user.click(toggle(AGE));
    const alert = await card(AGE).findByRole('alert');
    expect(alert).toHaveTextContent(text.changeFailed);
    expect(alert).toHaveTextContent('Reference: req-test-0001');
    expect(toggle(AGE)).not.toBeChecked();
    await waitFor(() =>
      expect(requests.filter((r) => r.path === '/verifier/templates')).toHaveLength(2),
    );
    expect(card(EMPLOYMENT).queryByRole('alert')).not.toBeInTheDocument();
  });

  it('a failure without a reference (no connection)', async () => {
    server.use(http.patch(`${API}/verifier/templates/:id`, () => HttpResponse.error()));
    const { user } = await open();
    await user.click(toggle(AGE));
    expect(await card(AGE).findByRole('alert')).not.toHaveTextContent('Reference');
  });
});

describe('officers', () => {
  it('see the same, read-only', async () => {
    await open(OFFICER);
    expect(screen.getByText(text.readOnly)).toBeInTheDocument();
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
    expect(card(EMPLOYMENT).getByText('Enabled')).toBeInTheDocument();
    expect(card(AGE).getByText('Not enabled')).toBeInTheDocument();
    expect(card(AGE).getByText(text.technical)).toBeInTheDocument();
  });

  it('administrators do not read that note', async () => {
    await open();
    expect(screen.queryByText(text.readOnly)).not.toBeInTheDocument();
  });
});

describe('loading', () => {
  it('waits, and a failure can be tried again', async () => {
    let calls = 0;
    server.use(
      http.get(`${API}/verifier/templates`, async () => {
        calls += 1;
        await delay(50);
        return calls === 1
          ? HttpResponse.json(errorBody('INTERNAL', 'x'), { status: 500 })
          : HttpResponse.json({ templates: TEMPLATES });
      }),
    );
    const { user } = renderApp('/templates', { signedInAs: ADMIN });
    expect(await screen.findByText(text.loading)).toBeInTheDocument();
    expect(await screen.findByText(text.loadFailed)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: en.common.tryAgain }));
    expect(await screen.findByRole('list', { name: 'Request templates' })).toBeInTheDocument();
  });

  it('an answer that is not understood is a problem, not an empty page', async () => {
    server.use(
      http.get(`${API}/verifier/templates`, () =>
        HttpResponse.json({ templates: [{ ...AGE, enabled: 'yes' }] }),
      ),
    );
    renderApp('/templates', { signedInAs: ADMIN });
    expect(await screen.findByText(text.loadFailed)).toBeInTheDocument();
  });
});
