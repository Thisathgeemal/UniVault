/** Organisation profile: the form, the live preview, the notice, keys, history, officers, refusals (Decision 039). */
import { createApiClient } from '@univault/portal-core';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { delay, http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { fetchProfile } from '../src/api/profile.js';
import { en, si } from '../src/i18n/index.js';
import {
  changesOf,
  formOf,
  hostOf,
  losesVerification,
  serverErrors,
  validateProfile,
} from '../src/profile/form-model.js';
import {
  ADMIN,
  API,
  errorBody,
  issued,
  KID,
  OFFICER,
  PROFILE,
  requests,
  server,
  setHistory,
  setKeys,
  setProfile,
} from './mock-backend.js';
import { renderApp } from './render-app.js';

const text = en.profile;
const open = async (who = ADMIN) => {
  const view = renderApp('/profile', { signedInAs: who });
  await screen.findByRole('heading', { level: 2, name: text.preview.title });
  return view;
};
const card = () => within(screen.getByTestId('identity-preview-card'));
/** Labels such as "Internal description (not shown to holders)" have regex characters. */
const escaped = (label: string) => label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const field = (name: keyof typeof text.fields) =>
  screen.getByRole('textbox', { name: new RegExp(`^${escaped(text.fields[name])}\\*?$`) });
const save = () => screen.getByRole('button', { name: text.form.save });
const patches = () => requests.filter((r) => r.method === 'PATCH').map((r) => r.body);

describe('the form (administrators)', () => {
  it('shows the profile and saves only what changed', async () => {
    const { user } = await open();
    expect(field('displayName')).toHaveValue(PROFILE.displayName);
    expect(field('displayName')).toHaveAttribute('aria-required', 'true');
    expect(field('contactEmail')).toHaveValue(PROFILE.contactEmail);
    expect(save()).toBeDisabled();
    await user.clear(field('purpose'));
    await user.type(field('purpose'), '  To check your job.  ');
    await user.clear(field('contactEmail'));
    await user.click(save());
    expect(await screen.findByText(text.form.saved)).toBeInTheDocument();
    expect(patches()).toEqual([{ purpose: 'To check your job.', contactEmail: null }]);
    expect(field('purpose')).toHaveValue('To check your job.');
    expect(save()).toBeDisabled();
    expect(screen.getByText(/^Verified by UniVault on /)).toBeInTheDocument();
    // and the history is read again
    expect(
      await screen.findByText(
        'Changed: Internal description (not shown to holders) and Contact email',
      ),
    ).toBeInTheDocument();
  });

  it('says what a change of a name, the legal name or the website does, before and after', async () => {
    const { user } = await open();
    expect(screen.getByRole('note')).toHaveTextContent(text.form.notice);
    expect(card().getByText(text.preview.verified)).toBeInTheDocument();
    expect(screen.queryByText(text.form.loses)).not.toBeInTheDocument();
    await user.type(field('displayName'), ' X');
    expect(screen.getByText(text.form.loses).closest('[role=status]')).not.toBeNull();
    expect(card().getByText(text.preview.pending)).toBeInTheDocument();
    expect(card().queryByText(text.preview.verified)).not.toBeInTheDocument();
    await user.click(save());
    expect(await screen.findByText(text.unverified)).toBeInTheDocument();
    expect(screen.queryByText(text.form.loses)).not.toBeInTheDocument(); // nothing left to lose
    expect(card().getByText(text.preview.pending)).toBeInTheDocument();
  });

  it('Discard brings the saved values and the badge back', async () => {
    const { user } = await open();
    await user.clear(field('displayName'));
    await user.click(save());
    expect(await screen.findByRole('alert')).toHaveTextContent(
      `${text.fields.displayName}: ${text.problems.required}`,
    );
    await user.click(screen.getByRole('button', { name: text.form.discard }));
    expect(field('displayName')).toHaveValue(PROFILE.displayName);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(card().getByText(text.preview.verified)).toBeInTheDocument();
    expect(patches()).toEqual([]);
  });

  it('checks before it sends, with a summary that takes focus and links to the field', async () => {
    const { user } = await open();
    await user.clear(field('website'));
    await user.type(field('website'), 'http://x.example');
    await user.clear(field('legalName'));
    await user.click(save());
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveFocus();
    expect(within(alert).getAllByRole('link')).toHaveLength(2);
    expect(field('website')).toHaveAttribute('aria-invalid', 'true');
    expect(field('website')).toHaveAccessibleDescription(new RegExp(text.problems.url));
    expect(patches()).toEqual([]);
  });

  it('shows what the server refuses on its field', async () => {
    server.use(
      http.patch(`${API}/verifier/profile`, () =>
        HttpResponse.json(
          errorBody('VALIDATION_ERROR', 'x', [
            { path: 'purpose', message: 'not shown', code: 'custom' },
          ]),
          { status: 400 },
        ),
      ),
    );
    const { user } = await open();
    await user.type(field('purpose'), '!');
    await user.click(save());
    expect(await screen.findByRole('alert')).toHaveTextContent(
      `${text.fields.purpose}: ${text.problems.server}`,
    );
    expect(screen.queryByText('not shown')).not.toBeInTheDocument();
  });

  it('a name that mixes alphabets: says so on its field (the backend decides; its words are recognised)', async () => {
    server.use(
      http.patch(`${API}/verifier/profile`, () =>
        HttpResponse.json(
          errorBody('VALIDATION_ERROR', 'x', [
            {
              path: 'displayName',
              // the backend's MIXED_SCRIPTS_MESSAGE (claims-validation/src/names.ts)
              message:
                'must not mix alphabets (for example Latin with Cyrillic or Greek); Sinhala and Tamil may be used with Latin',
              code: 'custom',
            },
          ]),
          { status: 400 },
        ),
      ),
    );
    const { user } = await open();
    await user.clear(field('displayName'));
    await user.type(field('displayName'), 'Сeylon Shop');
    await user.click(save());
    expect(await screen.findByRole('alert')).toHaveTextContent(
      `${text.fields.displayName}: ${text.problems.mixedScripts}`,
    );
    expect(field('displayName')).toHaveAttribute('aria-invalid', 'true');
  });

  it.each([
    ['a refusal without a field', 400, errorBody('VALIDATION_ERROR', 'x', [{ path: '' }])],
    ['a failure', 500, errorBody('INTERNAL', 'x')],
  ])('%s: a message with the reference, and the values stay', async (_label, status, body) => {
    server.use(http.patch(`${API}/verifier/profile`, () => HttpResponse.json(body, { status })));
    const { user } = await open();
    await user.type(field('purpose'), '!');
    await user.click(save());
    expect(await screen.findByRole('alert')).toHaveTextContent('Reference: req-test-0001');
    expect(field('purpose')).toHaveValue(`${PROFILE.purpose}!`);
  });

  it('a failure without a reference', async () => {
    server.use(http.patch(`${API}/verifier/profile`, () => HttpResponse.error()));
    const { user } = await open();
    await user.type(field('purpose'), '!');
    await user.click(save());
    expect(await screen.findByRole('alert')).toHaveTextContent('Cannot reach the UniVault server.');
  });

  it('sends once while it is being saved', async () => {
    let calls = 0;
    server.use(
      http.patch(`${API}/verifier/profile`, async () => {
        calls += 1;
        await delay('infinite');
        return HttpResponse.error();
      }),
    );
    const { user } = await open();
    await user.type(field('purpose'), '!');
    await user.click(save());
    expect(await screen.findByRole('button', { name: text.form.saving })).toBeDisabled();
    fireEvent.submit(screen.getByRole('form', { name: text.form.label }));
    await waitFor(() => expect(calls).toBe(1));
    expect(calls).toBe(1);
  });

  it('Enter without a change sends nothing', async () => {
    const { user } = await open();
    await user.type(field('purpose'), '{Enter}');
    fireEvent.submit(screen.getByRole('form', { name: text.form.label }));
    expect(patches()).toEqual([]);
  });
});

describe('the internal description (the profile purpose, Decision 046)', () => {
  it('is labelled as not shown to holders, with a hint, in English and Sinhala', async () => {
    await open();
    const input = field('purpose');
    expect(input).toHaveAccessibleName(text.fields.purpose);
    expect(text.fields.purpose).toBe('Internal description (not shown to holders)');
    expect(input).toHaveAccessibleDescription(new RegExp(text.hints.purpose.slice(0, 40)));
    expect(si.profile.fields.purpose).toMatch(/[඀-෿]/);
    expect(si.profile.hints.purpose).toMatch(/[඀-෿]/);
  });
});

describe('the preview', () => {
  it('follows the form: name per language, legal name, host, privacy link; never the internal description', async () => {
    const { user } = await open();
    expect(card().getByText(PROFILE.displayName)).toHaveAttribute('lang', 'en');
    expect(card().getByText(`Legal name: ${PROFILE.legalName}`)).toBeInTheDocument();
    // the wallet does not show the profile's purpose (Decision 046), so neither does the preview
    expect(card().queryByText(PROFILE.purpose!)).not.toBeInTheDocument();
    expect(card().getByText('lanka-talent-bridge.example')).toBeInTheDocument();
    expect(card().getByText(text.preview.privacy)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: text.preview.si }));
    expect(card().getByText(PROFILE.displayNameSi!)).toHaveAttribute('lang', 'si');
    await user.clear(field('displayNameSi'));
    expect(card().getByText(PROFILE.displayName)).toBeInTheDocument();
    expect(screen.getByText(text.preview.fallback)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: text.preview.en }));
    await user.clear(field('displayName'));
    await user.clear(field('website'));
    await user.clear(field('legalName'));
    await user.clear(field('privacyPolicyUrl'));
    expect(card().getByText(text.preview.noName)).toBeInTheDocument();
    expect(card().getByText(text.preview.noWebsite)).toBeInTheDocument();
    expect(card().queryByText(/^Legal name:/)).not.toBeInTheDocument();
    expect(card().queryByText(text.preview.privacy)).not.toBeInTheDocument();
    expect(card().queryByRole('link')).not.toBeInTheDocument();
  });

  it('text is text, the badge is the accent and the warning the expired colours', async () => {
    const { user } = await open();
    expect(card().getByText(text.preview.verified).className).toContain('text-accent-text-on-soft');
    await user.type(field('displayName'), '<img src=x>');
    expect(card().getByText(`${PROFILE.displayName}<img src=x>`)).toBeInTheDocument();
    expect(document.querySelector('main img')).toBeNull();
    expect(card().getByText(text.preview.pending).className).toContain('bg-status-expired-bg');
    expect(screen.getByTestId('identity-preview-card').className).toContain('bg-brand-soft');
  });
});

describe('officers', () => {
  it('see everything and can change nothing', async () => {
    await open(OFFICER);
    const main = within(screen.getByRole('main'));
    expect(main.getByText(text.readOnly)).toBeInTheDocument();
    expect(main.getByText(PROFILE.legalName)).toBeInTheDocument();
    expect(main.getByText(PROFILE.contactEmail!)).toBeInTheDocument();
    expect(await main.findByText(KID)).toBeInTheDocument();
    expect(main.queryByRole('textbox')).not.toBeInTheDocument();
    for (const name of [text.form.save, text.keys.rotate])
      expect(main.queryByRole('button', { name })).not.toBeInTheDocument();
    expect(await main.findByText('by Nimali Admin', { exact: false })).toBeInTheDocument();
  });

  it('see what is missing, and that nobody has verified it', async () => {
    setProfile({
      displayNameSi: null,
      businessRegistrationNo: null,
      website: null,
      host: null,
      privacyPolicyUrl: null,
      purpose: null,
      contactEmail: null,
      verificationStatus: 'unverified',
      verifiedAt: null,
    });
    await open(OFFICER);
    expect(screen.getAllByText(text.notProvided)).toHaveLength(6);
    expect(screen.getByText(text.unverified)).toBeInTheDocument();
    expect(card().getByText(text.preview.pending)).toBeInTheDocument();
  });

  it('a verification time that cannot be read is a dash', async () => {
    setProfile({ verifiedAt: null });
    await open(OFFICER);
    expect(screen.getByText('Verified by UniVault on –.')).toBeInTheDocument();
  });
});

describe('the signing key', () => {
  const rotate = () => screen.getByRole('button', { name: text.keys.rotate });

  it('shows the key id; a new key asks first and is then shown', async () => {
    const { user } = await open();
    expect(await screen.findByText(KID)).toBeInTheDocument();
    await user.click(rotate());
    const dialog = screen.getByRole('alertdialog');
    expect(dialog).toHaveTextContent(text.keys.confirmMessage);
    await user.click(within(dialog).getByRole('button', { name: text.keys.cancel }));
    expect(requests.some((r) => r.method === 'POST')).toBe(false);
    await user.click(rotate());
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: text.keys.rotate }),
    );
    expect(await screen.findByText('N'.repeat(43))).toBeInTheDocument();
    expect(screen.getByText(text.keys.success)).toBeInTheDocument();
    expect(screen.getByText(text.keys.retired).nextSibling).toHaveTextContent('1');
    expect(screen.queryByText(KID)).not.toBeInTheDocument();
  });

  it.each([
    [409, 'KEY_ROTATION_UNSUPPORTED_IN_ENV_MODE', text.keys.envMode],
    [503, 'KEY_PASSPHRASE_NOT_CONFIGURED', 'Reference: req-test-0001'],
  ])('a refused new key (%s)', async (status, code, message) => {
    server.use(
      http.post(`${API}/verifier/keys`, () =>
        HttpResponse.json(errorBody(code, 'SERVER TEXT'), { status }),
      ),
    );
    const { user } = await open();
    await screen.findByText(KID);
    await user.click(rotate());
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: text.keys.rotate }),
    );
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(text.keys.failed);
    expect(alert).toHaveTextContent(message);
    expect(alert).not.toHaveTextContent('SERVER TEXT');
  });

  it('while it is being made, and without a connection', async () => {
    server.use(
      http.post(`${API}/verifier/keys`, async () => {
        await delay(50);
        return HttpResponse.error();
      }),
    );
    const { user } = await open();
    await screen.findByText(KID);
    await user.click(rotate());
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: text.keys.rotate }),
    );
    expect(await screen.findByRole('button', { name: text.keys.rotating })).toBeDisabled();
    expect(await screen.findByRole('alert')).toHaveTextContent('Cannot reach the UniVault server.');
  });

  it('none yet, and a date that cannot be read', async () => {
    setKeys([]);
    const first = await open();
    expect(await screen.findByText(text.keys.none)).toBeInTheDocument();
    first.unmount();
    setKeys([
      { kid: KID, alg: 'ES256', status: 'active', createdAt: 'not-a-date', retiredAt: null },
    ]);
    await open();
    expect(await screen.findByText('not-a-date')).toBeInTheDocument();
  });

  it('that cannot be loaded can be tried again', async () => {
    server.use(http.get(`${API}/verifier/keys`, () => HttpResponse.error(), { once: true }));
    const { user } = await open();
    expect(await screen.findByText(text.keys.loadFailed)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(KID)).toBeInTheDocument();
  });
});

describe('the change history', () => {
  it('has field names, staff and time, and the verifications', async () => {
    await open(OFFICER);
    const list = await screen.findByRole('list', { name: text.history.title });
    const items = within(list)
      .getAllByRole('listitem')
      .map((item) => item.textContent);
    expect(items).toHaveLength(3);
    expect(items[0]).toContain(text.history.unverified);
    expect(items[1]).toMatch(/^Changed: Display name and Contact email.*3:30.*by Nimali Admin$/);
    expect(items[2]).toContain(text.history.verified);
  });

  it('empty, with an odd date, and not loaded', async () => {
    setHistory([]);
    const first = await open(OFFICER);
    expect(await screen.findByText(text.history.none)).toBeInTheDocument();
    first.unmount();
    setHistory([{ type: 'verified', at: 'not-a-date' }]);
    const second = await open(OFFICER);
    expect(await screen.findByText('not-a-date')).toBeInTheDocument();
    second.unmount();
    server.use(
      http.get(`${API}/verifier/profile/history`, () => HttpResponse.error(), { once: true }),
    );
    const { user } = await open(OFFICER);
    expect(await screen.findByText(text.history.loadFailed)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('not-a-date')).toBeInTheDocument();
  });
});

describe('loading', () => {
  it.each(['javascript:alert(1)', 'http://shop.example/'])(
    'a profile with the address %s is not shown at all',
    async (website) => {
      setProfile({ website });
      renderApp('/profile', { signedInAs: OFFICER });
      expect(await screen.findByRole('alert')).toHaveTextContent(text.loadFailed);
      expect(screen.queryByTestId('identity-preview-card')).not.toBeInTheDocument();
    },
  );

  it('a failure can be tried again; a session that ends leads to the sign-in and back', async () => {
    server.use(
      http.get(
        `${API}/verifier/profile`,
        () => HttpResponse.json(errorBody('INTERNAL', 'x'), { status: 500 }),
        { once: true },
      ),
    );
    const first = renderApp('/profile', { signedInAs: OFFICER });
    expect(await screen.findByRole('alert')).toHaveTextContent('Reference: req-test-0001');
    await first.user.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByTestId('identity-preview-card');
    first.unmount();
    server.use(
      http.get(`${API}/verifier/profile`, () =>
        HttpResponse.json(errorBody('TOKEN_EXPIRED', 'x'), { status: 401 }),
      ),
    );
    const { location } = renderApp('/profile', { signedInAs: OFFICER });
    await waitFor(() => expect(location()).toBe('/login?returnTo=%2Fprofile'));
  });

  it('fetchProfile works without an abort signal', async () => {
    const token = issued(OFFICER);
    const api = createApiClient({ baseUrl: API, getToken: () => token, onSessionEnded: vi.fn() });
    expect(await fetchProfile(api)).toEqual(PROFILE);
  });

  it('in Sinhala', async () => {
    const { user } = await open();
    await user.selectOptions(screen.getByLabelText('Language'), 'si');
    expect(await screen.findByText(si.profile.form.notice)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: si.profile.history.title })).toBeInTheDocument();
  });
});

describe('form model', () => {
  const form = formOf(PROFILE);
  it('checks every field', () => {
    expect(validateProfile(form)).toEqual({});
    expect(
      validateProfile({
        displayName: ' ',
        displayNameSi: 'Latin',
        legalName: 'A',
        businessRegistrationNo: '#',
        website: 'https://localhost',
        privacyPolicyUrl: 'x'.repeat(201),
        purpose: 'a <b>',
        contactEmail: 'nobody',
      }),
    ).toEqual({
      displayName: 'required',
      displayNameSi: 'sinhala',
      legalName: 'tooShort',
      businessRegistrationNo: 'registration',
      website: 'url',
      privacyPolicyUrl: 'tooLong',
      purpose: 'noHtml',
      contactEmail: 'email',
    });
    const empty = {
      displayNameSi: '',
      businessRegistrationNo: '',
      website: '',
      privacyPolicyUrl: '',
    };
    expect(validateProfile({ ...form, ...empty, purpose: '', contactEmail: '' })).toEqual({});
  });

  it('changes, the loss of the verification, hosts and server errors', () => {
    expect(changesOf(form, PROFILE)).toEqual({});
    const changes = changesOf({ ...form, website: '' }, PROFILE);
    expect(changes).toEqual({ website: null });
    expect(losesVerification(changes, PROFILE)).toBe(true);
    expect(losesVerification({ purpose: 'x' }, PROFILE)).toBe(false);
    expect(losesVerification(changes, { ...PROFILE, verificationStatus: 'unverified' })).toBe(
      false,
    );
    expect(hostOf(' https://a.example/x ')).toBe('a.example');
    expect(hostOf('http://a.example')).toBeNull();
    expect(hostOf('x')).toBeNull();
    expect(serverErrors([{ path: 'website' }, { path: 'other' }, {}])).toEqual({
      website: 'server',
    });
    expect(serverErrors(undefined)).toEqual({});
  });
});
