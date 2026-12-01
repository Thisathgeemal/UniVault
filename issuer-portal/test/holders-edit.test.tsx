/**
 * Changing a holder record (/holders/:holderId/edit): pre-filled form, read-only reference, only what changed is sent
 * with the version, validation, conflict and reload, unsaved changes, the way to reissue an active credential with the
 * reason chosen, and the change history on the holder page.
 */
import { screen, waitFor, within } from '@testing-library/react';
import { delay, http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { changedClaims, formStateOf, toClaims } from '../src/holders/form-model.js';
import { si } from '../src/i18n/locales/si.js';
import { i18n } from '../src/i18n/index.js';
import {
  addPendingCredential,
  ADMIN,
  API,
  BANK_ADMIN,
  errorBody,
  HOLDER_IDS,
  holderStore,
  OFFICER,
  requests,
  server,
} from './mock-backend.js';
import { renderApp } from './render-app.js';

const textbox = (name: string) => screen.getByRole('textbox', { name });
const save = () => screen.getByRole('button', { name: 'Save changes' });
const patches = () => requests.filter((r) => r.method === 'PATCH');
const holderOf = (id: string) => holderStore.find((h) => h.id === id)!;
/** Somebody else's change, as the backend would have it. */
const changeElsewhere = (id: string, claims: Record<string, unknown>) => {
  const index = holderStore.findIndex((h) => h.id === id);
  const holder = holderStore[index]!;
  holderStore[index] = {
    ...holder,
    version: holder.version + 1,
    claims: { ...holder.claims, ...claims },
  };
};

async function open(id = HOLDER_IDS.lahiru, as = OFFICER) {
  const view = renderApp(`/holders/${id}/edit`, { signedInAs: as });
  await screen.findByRole('heading', { level: 1, name: /^Edit details of / });
  return view;
}

describe('the form', () => {
  it('employee: opened from the holder page, filled with the record', async () => {
    const { user, location } = renderApp(`/holders/${HOLDER_IDS.lahiru}`, { signedInAs: OFFICER });
    await user.click(await screen.findByRole('link', { name: 'Edit details' }));
    expect(location()).toBe(`/holders/${HOLDER_IDS.lahiru}/edit`);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Edit details of Lahiru Silva' }),
    ).toBeInTheDocument();
    expect(textbox('Full name')).toHaveValue('Lahiru Silva');
    expect(textbox('NIC number')).toHaveValue('199935300063');
    expect(textbox('Designation')).toHaveValue('Logistics Coordinator');
    expect(screen.getByRole('combobox', { name: 'Employment type' })).toHaveValue('contract');
    expect(screen.getByLabelText(/^Date of joining/)).toHaveValue('2019-07-03');
    expect(textbox('Work location')).toHaveValue('Galle Branch');
    expect(screen.getByLabelText(/^Work email/)).toHaveValue('');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument(); // nothing is wrong yet
  });

  it('the employee ID is the reference: shown, not changeable', async () => {
    const { user } = await open();
    const id = textbox('Employee ID');
    expect(id).toHaveValue('STC-00001');
    expect(id).toHaveAttribute('readonly');
    expect(id).toHaveAccessibleDescription('The reference of a record cannot be changed.');
    await user.type(id, 'X');
    expect(id).toHaveValue('STC-00001');
    expect(textbox('Full name')).not.toHaveAttribute('readonly');
  });

  it('customer: identity document, address, and the read-only customer number', async () => {
    await open(HOLDER_IDS.kasun, BANK_ADMIN);
    expect(textbox('Customer number')).toHaveValue('CUS-000123');
    expect(textbox('Customer number')).toHaveAttribute('readonly');
    expect(screen.getByRole('combobox', { name: 'ID document type' })).toHaveValue('passport');
    expect(screen.getByLabelText(/^ID document expiry date/)).toHaveValue('2030-01-31');
    const address = within(screen.getByRole('group', { name: 'Permanent address' }));
    expect(address.getByRole('textbox', { name: 'City or town' })).toHaveValue('Kandy');
    expect(
      screen.getByRole('checkbox', { name: /residential address is different/ }),
    ).not.toBeChecked();
  });

  it('another issuer’s or an unknown holder is not found; a failure can be tried again', async () => {
    renderApp(`/holders/${HOLDER_IDS.kasun}/edit`, { signedInAs: ADMIN });
    expect(await screen.findByRole('heading', { name: 'Holder not found' })).toBeInTheDocument();
  });
  it('a load failure', async () => {
    server.use(
      http.get(
        `${API}/holders/:id`,
        () => HttpResponse.json(errorBody('INTERNAL_ERROR', 'x'), { status: 500 }),
        {
          once: true,
        },
      ),
    );
    const { user } = renderApp(`/holders/${HOLDER_IDS.lahiru}/edit`, { signedInAs: ADMIN });
    await user.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(
      await screen.findByRole('heading', { name: 'Edit details of Lahiru Silva' }),
    ).toBeInTheDocument();
  });

  it('needs a login', async () => {
    const { location } = renderApp(`/holders/${HOLDER_IDS.lahiru}/edit`);
    await screen.findByRole('button', { name: 'Sign in' });
    expect(location()).toContain('/login');
  });

  it('in Sinhala', async () => {
    await open();
    await i18n.changeLanguage('si');
    expect(await screen.findByRole('button', { name: si.holders.edit.submit })).toBeInTheDocument();
  });
});

describe('saving', () => {
  it('sends only what changed, with the version; the page and the list are up to date', async () => {
    const { user, location } = await open();
    await user.clear(textbox('Designation'));
    await user.type(textbox('Designation'), 'Operations Manager');
    await user.clear(textbox('Work location')); // removed
    await user.click(save());
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Lahiru Silva' }),
    ).toBeInTheDocument();
    expect(location()).toBe(`/holders/${HOLDER_IDS.lahiru}`);
    expect(patches().map((r) => r.body)).toEqual([
      { version: 1, claims: { designation: 'Operations Manager', work_location: null } },
    ]);
    expect(screen.getByText('Operations Manager')).toBeInTheDocument();
    expect(screen.getByText('The details of Lahiru Silva were saved.')).toBeInTheDocument();
    // no active credential: nothing to reissue
    expect(screen.queryByText(/old details/)).not.toBeInTheDocument();
  });

  it('an address is sent whole; the server’s and unchanged claims are not', async () => {
    const { user } = await open(HOLDER_IDS.kasun, BANK_ADMIN);
    const address = within(screen.getByRole('group', { name: 'Permanent address' }));
    const line1 = address.getByRole('textbox', { name: 'Address line 1' });
    await user.clear(line1);
    await user.type(line1, 'No. 5, Lake Road');
    await user.click(save());
    await waitFor(() => expect(patches()).toHaveLength(1));
    expect(patches()[0]!.body).toEqual({
      version: 1,
      claims: {
        permanent_address: {
          line1: 'No. 5, Lake Road',
          city: 'Kandy',
          district: 'Kandy',
          postal_code: '20000',
          country: 'LK',
        },
      },
    });
  });

  it('nothing changed: nothing is sent', async () => {
    const { user, location } = await open();
    await user.click(save());
    expect(await screen.findByText('Nothing was changed.')).toBeInTheDocument();
    expect(location()).toBe(`/holders/${HOLDER_IDS.lahiru}`);
    expect(patches()).toHaveLength(0);
  });

  it('the same validation as at registration, before anything is sent', async () => {
    const { user } = await open();
    await user.clear(textbox('Full name'));
    await user.clear(textbox('NIC number'));
    await user.type(textbox('NIC number'), '12');
    await user.click(save());
    const summary = await screen.findByRole('alert', { name: 'There is a problem' });
    expect(summary).toHaveFocus();
    expect(
      within(summary).getByRole('link', { name: 'Full name: This field is required.' }),
    ).toBeInTheDocument();
    expect(textbox('NIC number')).toHaveAccessibleDescription(/9 digits followed by V or X/);
    expect(patches()).toHaveLength(0);
  });

  it('the server’s issues land on their fields; another failure is shown and the form kept', async () => {
    server.use(
      http.patch(
        `${API}/holders/:id`,
        () =>
          HttpResponse.json(
            errorBody('VALIDATION_ERROR', 'x', [
              { path: 'claims.department', code: 'minLength', message: 'too short' },
            ]),
            { status: 400 },
          ),
        { once: true },
      ),
    );
    const { user } = await open();
    await user.clear(textbox('Department'));
    await user.type(textbox('Department'), 'Finance');
    await user.click(save());
    await waitFor(() => expect(textbox('Department')).toHaveAttribute('aria-invalid', 'true'));
    server.use(
      http.patch(`${API}/holders/:id`, () =>
        HttpResponse.json(errorBody('INTERNAL_ERROR', 'x'), { status: 500 }),
      ),
    );
    await user.click(save());
    expect(await screen.findByText('The changes could not be saved.')).toBeInTheDocument();
    expect(textbox('Department')).toHaveValue('Finance');
  });

  it('cannot be sent twice', async () => {
    server.use(
      http.patch(`${API}/holders/:id`, async () => {
        await delay(50);
        return undefined; // then the usual handler
      }),
    );
    const { user } = await open();
    await user.type(textbox('Department'), ' South');
    await user.dblClick(save());
    await screen.findByRole('heading', { level: 1, name: 'Lahiru Silva' });
    expect(patches()).toHaveLength(1);
  });

  it('unsaved changes: leaving asks first; saving does not', async () => {
    const { user, location } = await open();
    await user.type(textbox('Department'), ' South');
    await user.click(screen.getByRole('link', { name: 'Cancel' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Leave without saving?' });
    await user.click(within(dialog).getByRole('button', { name: 'Stay on this page' }));
    expect(textbox('Department')).toHaveValue('Operations South');
    await user.click(screen.getByRole('link', { name: 'Cancel' }));
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Leave page' }),
    );
    expect(location()).toBe(`/holders/${HOLDER_IDS.lahiru}`);
    expect(patches()).toHaveLength(0);
  });
});

describe('somebody else changed the record', () => {
  it('says so and saves nothing; Reload shows the latest version, which can then be saved', async () => {
    const { user } = await open();
    await user.clear(textbox('Department'));
    await user.type(textbox('Department'), 'Finance');
    changeElsewhere(HOLDER_IDS.lahiru, { designation: 'Regional Manager' });
    await user.click(save());
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(
      'Someone else changed this record. Reload to see the latest version.',
    );
    expect(textbox('Department')).toHaveValue('Finance'); // still there to copy
    expect(holderOf(HOLDER_IDS.lahiru).claims.department).toBe('Operations');

    await user.click(within(alert).getByRole('button', { name: 'Reload' }));
    await waitFor(() => expect(textbox('Designation')).toHaveValue('Regional Manager'));
    expect(textbox('Department')).toHaveValue('Operations');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    await user.clear(textbox('Department'));
    await user.type(textbox('Department'), 'Finance');
    await user.click(save());
    await screen.findByRole('heading', { level: 1, name: 'Lahiru Silva' });
    expect(patches().map((r) => r.body)).toEqual([
      { version: 1, claims: { department: 'Finance' } },
      { version: 2, claims: { department: 'Finance' } },
    ]);
  });
});

describe('an active credential with the old details', () => {
  const withCredential = (status: 'valid' | 'pending') => {
    const id = addPendingCredential(HOLDER_IDS.nimesha, status);
    const index = holderStore.findIndex((h) => h.id === HOLDER_IDS.nimesha);
    holderStore[index] = {
      ...holderStore[index]!,
      hasActiveCredential: true,
      activeCredentialId: id,
      activeCredentialStatus: status,
    };
    return id;
  };

  it('in the wallet: the holder page offers the reissue, the reason is chosen, the preview shows the change', async () => {
    const id = withCredential('valid');
    const { user, location } = await open(HOLDER_IDS.nimesha);
    await user.clear(textbox('Designation'));
    await user.type(textbox('Designation'), 'Head of Logistics');
    await user.click(save());
    const notice = (
      await screen.findByText(
        'This holder has an active credential with the old details. Reissue it to update their wallet.',
      )
    ).closest('[role="status"]') as HTMLElement;
    await user.click(within(notice).getByRole('link', { name: 'Reissue credential' }));
    expect(location()).toBe(`/credentials/${id}/reissue?reason=details_changed`);
    expect(await screen.findByRole('combobox', { name: /Reason/ })).toHaveValue('details_changed');
    const table = await screen.findByRole('table', {
      name: 'Current credential and its replacement, field by field',
    });
    const row = within(table).getByRole('row', { name: /^Designation/ });
    expect(row).toHaveTextContent('Logistics Coordinator');
    expect(row).toHaveTextContent('Head of Logistics');
    expect(screen.getByText('1 changed')).toBeInTheDocument();
  });

  it('waiting for the wallet: an administrator must revoke it first', async () => {
    const id = withCredential('pending');
    const { user, location } = await open(HOLDER_IDS.nimesha);
    await user.type(textbox('Department'), ' South');
    await user.click(save());
    expect(
      await screen.findByText(/waiting for the wallet. An administrator must revoke it/),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: 'Open the credential' }));
    expect(location()).toBe(`/credentials/${id}`);
  });

  it('no notice without a change, nor on a normal visit', async () => {
    withCredential('valid');
    const { user } = await open(HOLDER_IDS.nimesha);
    await user.click(save());
    await screen.findByText('Nothing was changed.');
    expect(screen.queryByText(/old details/)).not.toBeInTheDocument();
  });

  it('a reason in the address that does not exist is ignored', async () => {
    const id = withCredential('valid');
    renderApp(`/credentials/${id}/reissue?reason=issued_in_error`, { signedInAs: ADMIN });
    expect(await screen.findByRole('combobox', { name: /Reason/ })).toHaveValue('');
  });
});

describe('change history', () => {
  it('field names in words, who and when (Colombo time), newest first', async () => {
    const index = holderStore.findIndex((h) => h.id === HOLDER_IDS.kasun);
    holderStore[index] = {
      ...holderStore[index]!,
      changes: [
        {
          changedFields: ['age_over_18', 'date_of_birth', 'permanent_address'],
          staff: { id: 's1', displayName: 'Nadeesha Officer' },
          createdAt: '2026-12-01T18:45:00.000Z',
        },
        {
          changedFields: ['portrait', 'removed_claim'],
          staff: { id: 's2', displayName: 'Ruwan Admin' },
          createdAt: 'not a date',
        },
      ],
    };
    renderApp(`/holders/${HOLDER_IDS.kasun}`, { signedInAs: BANK_ADMIN });
    const list = await screen.findByRole('list', { name: 'Change history' });
    const [first, second] = within(list).getAllByRole('listitem');
    expect(first).toHaveTextContent('Over 18, Date of birth, and Permanent address');
    expect(first).toHaveTextContent('Changed by Nadeesha Officer');
    expect(within(first!).getByText(/2 Dec 2026|Dec 2, 2026/)).toHaveTextContent(/12:15/); // 18:45 UTC
    expect(second).toHaveTextContent('Photograph and removed_claim');
    expect(second).toHaveTextContent('not a date');
  });

  it('none yet', async () => {
    renderApp(`/holders/${HOLDER_IDS.lahiru}`, { signedInAs: ADMIN });
    expect(await screen.findByText('No changes since the record was added.')).toBeInTheDocument();
  });

  it('after an edit the new entry is there', async () => {
    const { user } = await open();
    await user.type(textbox('Department'), ' South');
    await user.click(save());
    const list = await screen.findByRole('list', { name: 'Change history' });
    expect(list).toHaveTextContent('Department');
    expect(list).toHaveTextContent(`Changed by ${OFFICER.displayName}`);
  });
});

describe('changedClaims', () => {
  it('key order inside an object is no change; what the form does not have is never touched', () => {
    const before = {
      ...holderOf(HOLDER_IDS.kasun).claims,
      portrait: 'data:image/jpeg;base64,AAAA',
      permanent_address: {
        country: 'LK',
        postal_code: '20000',
        district: 'Kandy',
        city: 'Kandy',
        line1: 'No. 12, Temple Road',
      },
    };
    const after = toClaims('KYCCredential', formStateOf('KYCCredential', before, 'CUS-000123'));
    expect(changedClaims('KYCCredential', before, after)).toEqual({});
    const withoutExpiry = { ...after, id_document_type: 'nic' };
    expect(changedClaims('KYCCredential', before, withoutExpiry)).toEqual({
      id_document_type: 'nic',
    });
  });

  it('an optional address is filled in when the record has one, and can be taken away', () => {
    const before = {
      ...holderOf(HOLDER_IDS.kasun).claims,
      residential_address: {
        line1: 'x',
        city: 'Galle',
        district: 'Galle',
        postal_code: '80000',
        country: 'LK',
      },
      residence_proof_type: 'water_bill',
    };
    const state = formStateOf('KYCCredential', before, 'CUS-000123');
    expect(state.objects).toEqual({ residential_address: true });
    expect(changedClaims('KYCCredential', before, toClaims('KYCCredential', state))).toEqual({});
    state.objects.residential_address = false;
    expect(changedClaims('KYCCredential', before, toClaims('KYCCredential', state))).toEqual({
      residential_address: null,
      residence_proof_type: null,
    });
  });
});
