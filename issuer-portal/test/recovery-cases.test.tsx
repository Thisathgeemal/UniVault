/**
 * Recovery cases (Decisions 085–087, 091; issuer-portal.md §14): the menu for officers and administrators, the list
 * and its status filter, opening a case (credential picker, method, reference without personal data, the optional
 * recovery request code checked by its check character), the case page with the four-eyes rule (disabled Approve
 * with the reason, the server's 403 explained), approval with the offers shown ONCE (never stored), refresh, cancel.
 */
import { screen, waitFor, within } from '@testing-library/react';
import { recoveryCodeFrom } from '@univault/claims-validation';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it } from 'vitest';
import { en } from '../src/i18n/index.js';
import type { RecoveryCase } from '../src/api/recovery-cases.js';
import { ADMIN, API, errorBody, OFFICER, requests, server } from './mock-backend.js';
import { renderApp } from './render-app.js';

const OTHER_ADMIN = {
  ...ADMIN,
  id: '44444444-4444-4444-8444-444444444444',
  displayName: 'Second Admin',
};
const CASE_ID = '9a0c3d4e-0000-4000-8000-000000000001';
const CREDENTIAL_ID = '7b1e2f3a-0000-4000-8000-000000000001';
const REPLACEMENT_ID = '7b1e2f3a-0000-4000-8000-000000000002';
const CODE = recoveryCodeFrom([1, 2, 3, 4, 5, 6, 7]);
const QR_CONTENT = 'openid-credential-offer://?credential_offer=%7B%22secret-code%22%7D';
const r = en.recovery;

function aCase(changes: Partial<RecoveryCase> = {}): RecoveryCase {
  return {
    id: CASE_ID,
    status: 'opened',
    identityCheckMethod: 'in_person_id_document',
    identityCheckReference: 'DESK-2026-0042',
    openedBy: { id: OFFICER.id, displayName: OFFICER.displayName },
    openedAt: '2026-12-14T04:00:00.000Z',
    expiresAt: '2026-12-21T04:00:00.000Z',
    approvedBy: null,
    approvedAt: null,
    cancelledBy: null,
    cancelledAt: null,
    completedAt: null,
    expiredAt: null,
    version: 1,
    credentials: [
      {
        credentialId: CREDENTIAL_ID,
        credentialType: 'EmploymentCredential',
        replacementCredentialId: null,
        offer: null,
        redeemedAt: null,
      },
    ],
    recoveryRequest: { codeHint: 'RQ-····-4567', status: 'open' },
    ...changes,
  };
}

let current: RecoveryCase;
let listed: { status: string }[];

beforeEach(() => {
  current = aCase();
  listed = [];
  server.use(
    http.get(`${API}/recovery-cases`, ({ request }) => {
      const status = new URL(request.url).searchParams.get('status');
      listed.push({ status: status ?? 'all' });
      const all = [
        { ...current, credentialCount: 1 },
        {
          ...aCase({ id: '9a0c3d4e-0000-4000-8000-000000000002', status: 'approved' }),
          credentialCount: 2,
        },
      ];
      return HttpResponse.json({
        cases: all
          .filter((c) => !status || c.status === status)
          .map(
            ({
              id,
              status: s,
              identityCheckMethod,
              openedBy,
              openedAt,
              expiresAt,
              credentialCount,
            }) => ({
              id,
              status: s,
              identityCheckMethod,
              openedBy,
              openedAt,
              expiresAt,
              credentialCount,
            }),
          ),
        nextCursor: null,
      });
    }),
    http.get(`${API}/recovery-cases/:caseId`, ({ params }) =>
      params.caseId === CASE_ID
        ? HttpResponse.json(current)
        : HttpResponse.json(errorBody('RECOVERY_CASE_NOT_FOUND', 'Recovery case not found'), {
            status: 404,
          }),
    ),
    http.get(`${API}/credentials`, () =>
      HttpResponse.json({
        credentials: [
          {
            id: CREDENTIAL_ID,
            credentialType: 'EmploymentCredential',
            status: 'valid',
            effectiveStatus: 'valid',
            holder: { id: 'h1', fullName: 'Lahiru Perera', externalRef: 'EMP-000101' },
            issuedAt: '2026-11-20T04:00:00.000Z',
            expiresAt: '2027-11-20T04:00:00.000Z',
            createdAt: '2026-11-20T04:00:00.000Z',
          },
        ],
        total: 1,
        limit: 20,
        offset: 0,
        counts: { all: 1, pending: 0, valid: 1, expired: 0, revoked: 0, superseded: 0 },
      }),
    ),
    http.post(`${API}/recovery-cases`, async ({ request }) => {
      const body = (await request.json()) as Record<string, unknown>;
      requests.push({ method: 'POST', path: '/recovery-cases', authorization: null, body });
      if (body.recoveryRequestCode === recoveryCodeFrom([7, 6, 5, 4, 3, 2, 1]))
        return HttpResponse.json(
          errorBody('RECOVERY_REQUEST_NOT_FOUND', 'Recovery request not found'),
          {
            status: 404,
          },
        );
      return HttpResponse.json(current, { status: 201 });
    }),
    http.post(`${API}/recovery-cases/:caseId/approve`, () => {
      current = aCase({
        status: 'approved',
        approvedBy: { id: OTHER_ADMIN.id, displayName: OTHER_ADMIN.displayName },
        approvedAt: '2026-12-14T05:12:00.000Z',
        credentials: [
          {
            credentialId: CREDENTIAL_ID,
            credentialType: 'EmploymentCredential',
            replacementCredentialId: REPLACEMENT_ID,
            offer: { offerId: 'o1', status: 'active', expiresAt: '2026-12-14T05:17:00.000Z' },
            redeemedAt: null,
          },
        ],
      });
      return HttpResponse.json({
        recoveryCase: current,
        offers: [
          {
            credentialId: CREDENTIAL_ID,
            replacementCredentialId: REPLACEMENT_ID,
            offerId: 'o1',
            expiresAt: '2026-12-14T05:17:00.000Z',
            expiresInSeconds: 300,
            qrContent: QR_CONTENT,
          },
        ],
      });
    }),
    http.post(`${API}/recovery-cases/:caseId/cancel`, () => {
      current = aCase({ status: 'cancelled', cancelledAt: '2026-12-14T05:00:00.000Z' });
      return HttpResponse.json(current);
    }),
    http.post(`${API}/recovery-cases/:caseId/offers/:credentialId/refresh`, () => {
      current = aCase({
        status: 'approved',
        credentials: [
          {
            credentialId: CREDENTIAL_ID,
            credentialType: 'EmploymentCredential',
            replacementCredentialId: REPLACEMENT_ID,
            offer: { offerId: 'o2', status: 'active', expiresAt: '2026-12-14T06:17:00.000Z' },
            redeemedAt: null,
          },
        ],
      });
      return HttpResponse.json({
        recoveryCase: current,
        offer: {
          credentialId: CREDENTIAL_ID,
          replacementCredentialId: REPLACEMENT_ID,
          offerId: 'o2',
          expiresAt: '2026-12-14T06:17:00.000Z',
          expiresInSeconds: 300,
          qrContent: QR_CONTENT,
        },
      });
    }),
  );
});

describe('menu and list', () => {
  it.each([OFFICER, ADMIN])(
    '%#: officers and administrators see "Recovery cases" in the menu',
    async (staff) => {
      renderApp('/', { signedInAs: staff });
      expect(await screen.findByRole('link', { name: en.nav.recoveryCases })).toBeInTheDocument();
    },
  );

  it('lists the cases, filters by status (in the URL) and links each to its page', async () => {
    const { user, location } = renderApp('/recovery-cases', { signedInAs: OFFICER });
    await screen.findByRole('heading', { level: 1, name: r.title });
    const table = await screen.findByRole('table', { name: r.list.caption });
    expect(within(table).getAllByRole('row')).toHaveLength(3);
    await user.click(screen.getByRole('button', { name: r.statuses.approved }));
    await waitFor(() => expect(location()).toBe('/recovery-cases?status=approved'));
    await waitFor(() =>
      expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(2),
    );
    expect(listed.at(-1)).toEqual({ status: 'approved' });
  });
});

describe('opening a case', () => {
  it('checks the form before sending: credentials, method, reference (never personal data), the code’s check character', async () => {
    const { user } = renderApp('/recovery-cases/new', { signedInAs: OFFICER });
    await screen.findByRole('heading', { level: 1, name: r.open.title });
    await user.click(screen.getByRole('button', { name: r.open.submit }));
    const summary = await screen.findByRole('alert');
    expect(within(summary).getByText(r.open.errors.credentials)).toBeInTheDocument();
    expect(within(summary).getByText(r.open.errors.method)).toBeInTheDocument();

    await user.type(screen.getByLabelText(new RegExp(r.open.referenceLabel)), '199912345678');
    const typo = `${CODE.slice(0, -1)}${CODE.endsWith('0') ? '1' : '0'}`;
    await user.type(screen.getByLabelText(r.open.codeLabel), typo);
    await user.click(screen.getByRole('button', { name: r.open.submit }));
    expect(await screen.findAllByText(r.open.errors.reference.number)).not.toHaveLength(0);
    expect(screen.getAllByText(r.open.errors.code.check)).not.toHaveLength(0);
    expect(requests.filter((q) => q.path === '/recovery-cases')).toEqual([]);
  });

  it('opens a case with the chosen credential and the code as the holder reads it out, then shows the case', async () => {
    const { user, location } = renderApp('/recovery-cases/new', { signedInAs: OFFICER });
    await user.type(await screen.findByLabelText(r.open.searchLabel), 'Lahiru{Enter}');
    await user.click(await screen.findByLabelText(/Lahiru Perera/));
    await user.selectOptions(
      screen.getByLabelText(new RegExp(r.open.methodLabel)),
      'in_person_id_document',
    );
    await user.type(screen.getByLabelText(new RegExp(r.open.referenceLabel)), 'DESK-2026-0042');
    // lowercase, spaces, no prefix: read as the canonical code
    await user.type(
      screen.getByLabelText(r.open.codeLabel),
      CODE.slice(3).toLowerCase().replace('-', ' '),
    );
    await user.click(screen.getByRole('button', { name: r.open.submit }));
    await waitFor(() => expect(location()).toBe(`/recovery-cases/${CASE_ID}`));
    expect(requests.find((q) => q.path === '/recovery-cases')!.body).toEqual({
      credentialIds: [CREDENTIAL_ID],
      identityCheckMethod: 'in_person_id_document',
      identityCheckReference: 'DESK-2026-0042',
      recoveryRequestCode: CODE,
    });
  });

  it('a code no open request has: the server’s one answer, in words', async () => {
    const { user } = renderApp('/recovery-cases/new', { signedInAs: OFFICER });
    await user.type(await screen.findByLabelText(r.open.searchLabel), 'Lahiru{Enter}');
    await user.click(await screen.findByLabelText(/Lahiru Perera/));
    await user.selectOptions(
      screen.getByLabelText(new RegExp(r.open.methodLabel)),
      'existing_hr_record',
    );
    await user.type(screen.getByLabelText(new RegExp(r.open.referenceLabel)), 'HR file 17');
    await user.type(
      screen.getByLabelText(r.open.codeLabel),
      recoveryCodeFrom([7, 6, 5, 4, 3, 2, 1]),
    );
    await user.click(screen.getByRole('button', { name: r.open.submit }));
    expect(await screen.findByText(r.open.server.RECOVERY_REQUEST_NOT_FOUND)).toBeInTheDocument();
  });
});

describe('the case page', () => {
  it('officers see Approve disabled with the reason', async () => {
    renderApp(`/recovery-cases/${CASE_ID}`, { signedInAs: OFFICER });
    const approve = await screen.findByRole('button', { name: r.detail.approve });
    expect(approve).toBeDisabled();
    expect(approve).toHaveAccessibleDescription(r.detail.approveAdminOnly);
    // the opener may cancel
    expect(screen.getByRole('button', { name: r.detail.cancel })).toBeEnabled();
    expect(screen.getByText(/RQ code ending RQ-····-4567/)).toBeInTheDocument();
  });

  it('the administrator who opened it: Approve disabled by the four-eyes rule', async () => {
    current = aCase({ openedBy: { id: ADMIN.id, displayName: ADMIN.displayName } });
    renderApp(`/recovery-cases/${CASE_ID}`, { signedInAs: ADMIN });
    const approve = await screen.findByRole('button', { name: r.detail.approve });
    expect(approve).toBeDisabled();
    expect(approve).toHaveAccessibleDescription(r.detail.approveFourEyes);
  });

  it('the server’s four-eyes refusal (403) is explained', async () => {
    server.use(
      http.post(`${API}/recovery-cases/:caseId/approve`, () =>
        HttpResponse.json(errorBody('SELF_APPROVAL_FORBIDDEN', 'x'), { status: 403 }),
      ),
    );
    const { user } = renderApp(`/recovery-cases/${CASE_ID}`, { signedInAs: OTHER_ADMIN });
    await user.click(await screen.findByRole('button', { name: r.detail.approve }));
    await user.click(await screen.findByRole('button', { name: r.detail.approveConfirm }));
    expect(await screen.findByText(r.detail.errors.SELF_APPROVAL_FORBIDDEN)).toBeInTheDocument();
  });

  it('another administrator approves: the offers are shown ONCE, with the note that the request gets them too; never stored', async () => {
    const { user, queryClient } = renderApp(`/recovery-cases/${CASE_ID}`, {
      signedInAs: OTHER_ADMIN,
    });
    await user.click(await screen.findByRole('button', { name: r.detail.approve }));
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText(/switched off at once/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: r.detail.approveConfirm }));
    expect(
      await screen.findByRole('img', { name: 'Offer QR code of the new Employment credential' }),
    ).toBeInTheDocument();
    expect(screen.getByText(new RegExp(r.detail.offersDelivered))).toBeInTheDocument();
    expect(screen.getByTestId('recovery-case-status')).toHaveTextContent(r.statuses.approved);
    const stored = JSON.stringify({ ...window.sessionStorage, ...window.localStorage });
    expect(stored).not.toContain('secret-code');
    const cached = JSON.stringify(
      queryClient
        .getQueryCache()
        .getAll()
        .map((q) => q.state.data),
    );
    expect(cached).not.toContain('secret-code');
    expect(screen.queryByRole('button', { name: r.detail.approve })).toBeNull();
  });

  it('an ended offer can be refreshed by an administrator', async () => {
    current = aCase({
      status: 'approved',
      credentials: [
        {
          credentialId: CREDENTIAL_ID,
          credentialType: 'EmploymentCredential',
          replacementCredentialId: REPLACEMENT_ID,
          offer: { offerId: 'o1', status: 'expired', expiresAt: '2026-12-14T05:17:00.000Z' },
          redeemedAt: null,
        },
      ],
    });
    const { user } = renderApp(`/recovery-cases/${CASE_ID}`, { signedInAs: OTHER_ADMIN });
    await user.click(await screen.findByRole('button', { name: r.detail.refreshOffer }));
    expect(await screen.findByRole('img', { name: /Offer QR code/ })).toBeInTheDocument();
  });

  it('Cancel asks first, then the case is cancelled', async () => {
    const { user } = renderApp(`/recovery-cases/${CASE_ID}`, { signedInAs: OFFICER });
    await user.click(await screen.findByRole('button', { name: r.detail.cancel }));
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: r.detail.cancelConfirm }));
    await waitFor(() =>
      expect(screen.getByTestId('recovery-case-status')).toHaveTextContent(r.statuses.cancelled),
    );
  });

  it('an unknown case says so', async () => {
    renderApp('/recovery-cases/9a0c3d4e-0000-4000-8000-00000000ffff', { signedInAs: OFFICER });
    expect(await screen.findByText(r.detail.notFound)).toBeInTheDocument();
  });
});
