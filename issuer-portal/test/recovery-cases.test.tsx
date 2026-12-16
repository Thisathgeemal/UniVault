/**
 * Recovery cases (Decisions 085–087, 091, 093; issuer-portal.md §14): the menu for officers and administrators; the
 * list in queues with counts and a holder search (both in the URL) and the administrators' CSV export; opening a case
 * holder first (active credentials pre-selected, deselectable; the note that UniVault cannot tell which phone held a
 * credential; method, reference without personal data, the optional recovery request code); the case page with the
 * holder summary (masked ID number), each credential's old status, offer state, new credential and key fingerprint
 * and supersession; the four-eyes rule; corrections at approval (schema-validated, only changes sent, server refusals
 * mapped); the offers shown ONCE (never stored); refresh; cancel; the timeline.
 */
import { screen, waitFor, within } from '@testing-library/react';
import { recoveryCodeFrom } from '@univault/claims-validation';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { en } from '../src/i18n/index.js';
import type {
  RecoveryCase,
  RecoveryCaseCredential,
  RecoveryEvent,
} from '../src/api/recovery-cases.js';
import {
  ADMIN,
  API,
  BANK_ADMIN,
  errorBody,
  HOLDER_IDS,
  OFFICER,
  requests,
  server,
} from './mock-backend.js';
import { renderApp } from './render-app.js';

const OTHER_ADMIN = {
  ...ADMIN,
  id: '44444444-4444-4444-8444-444444444444',
  displayName: 'Second Admin',
};
const CASE_ID = '9a0c3d4e-0000-4000-8000-000000000001';
const CREDENTIAL_ID = '7b1e2f3a-0000-4000-8000-000000000001';
const SECOND_ID = '7b1e2f3a-0000-4000-8000-000000000003';
const BUSY_ID = '7b1e2f3a-0000-4000-8000-000000000004';
const REPLACEMENT_ID = '7b1e2f3a-0000-4000-8000-000000000002';
const CODE = recoveryCodeFrom([1, 2, 3, 4, 5, 6, 7]);
const QR_CONTENT = 'openid-credential-offer://?credential_offer=%7B%22secret-code%22%7D';
const FULL_NIC = '199935300063';
const r = en.recovery;
const DEVICE_NOTE =
  "UniVault cannot show which phone held a credential — each credential has its own key so holders can't be tracked. Select the credentials the holder says were on the lost phone.";

function aCredential(changes: Partial<RecoveryCaseCredential> = {}): RecoveryCaseCredential {
  return {
    credentialId: CREDENTIAL_ID,
    credentialType: 'EmploymentCredential',
    oldStatus: 'valid',
    revokedAt: null,
    revocationReason: null,
    replacementCredentialId: null,
    offer: null,
    offerState: null,
    redeemedAt: null,
    replacement: null,
    replacedBy: null,
    ...changes,
  };
}

const approvedCredential = (changes: Partial<RecoveryCaseCredential> = {}) =>
  aCredential({
    oldStatus: 'revoked',
    revokedAt: '2026-12-14T05:12:00.000Z',
    revocationReason: 'device_lost',
    replacementCredentialId: REPLACEMENT_ID,
    offer: { offerId: 'o1', status: 'active', expiresAt: '2026-12-14T05:17:00.000Z' },
    offerState: 'pending',
    replacement: {
      credentialId: REPLACEMENT_ID,
      status: 'pending',
      issuedAt: null,
      keyFingerprint: null,
    },
    ...changes,
  });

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
    credentials: [aCredential()],
    holders: [
      {
        id: HOLDER_IDS.lahiru,
        fullName: 'Lahiru Silva',
        externalRef: 'STC-00001',
        recordType: 'employee',
        idNumberLast4: '0063',
      },
    ],
    recoveryRequest: { codeHint: 'RQ-····-4567', status: 'open' },
    ...changes,
  };
}

const CLAIMS = {
  employee_id: 'STC-00001',
  full_name: 'Lahiru Silva',
  nic_number: FULL_NIC,
  designation: 'Logistics Coordinator',
  department: 'Operations',
  employment_type: 'contract',
  date_of_joining: '2019-07-03',
};

let current: RecoveryCase;
let events: RecoveryEvent[];
let listed: URLSearchParams[];

beforeEach(() => {
  current = aCase();
  events = [
    {
      eventType: 'case_opened',
      staff: { id: OFFICER.id, displayName: OFFICER.displayName },
      credentialIds: [CREDENTIAL_ID],
      itemCount: null,
      changedFields: [],
      createdAt: '2026-12-14T04:00:00.000Z',
    },
  ];
  listed = [];
  server.use(
    http.get(`${API}/recovery-cases`, ({ request }) => {
      const params = new URL(request.url).searchParams;
      listed.push(params);
      const queue = params.get('queue');
      const q = params.get('q')?.toLowerCase();
      const all = [
        { ...current, credentialCount: 1 },
        {
          ...aCase({
            id: '9a0c3d4e-0000-4000-8000-000000000002',
            status: 'approved',
            holders: [
              {
                id: HOLDER_IDS.nimesha,
                fullName: 'Nimesha Perera',
                externalRef: 'STC-00002',
                recordType: 'employee',
                idNumberLast4: null,
              },
            ],
          }),
          credentialCount: 2,
        },
      ];
      const inQueue = (status: string) =>
        ({
          awaiting_approval: ['opened'],
          waiting_for_holder: ['approved'],
          completed: ['completed'],
          closed: ['cancelled', 'expired'],
        })[queue ?? '']?.includes(status) ?? true;
      return HttpResponse.json({
        cases: all
          .filter((c) => inQueue(c.status))
          .filter(
            (c) =>
              !q ||
              c.holders.some(
                (h) =>
                  h.fullName.toLowerCase().includes(q) || h.externalRef.toLowerCase().includes(q),
              ),
          )
          .map((c) => ({
            id: c.id,
            status: c.status,
            identityCheckMethod: c.identityCheckMethod,
            openedBy: c.openedBy,
            openedAt: c.openedAt,
            expiresAt: c.expiresAt,
            credentialCount: c.credentialCount,
            holders: c.holders.map((h) => ({ fullName: h.fullName, externalRef: h.externalRef })),
          })),
        nextCursor: null,
        counts: { awaiting_approval: 1, waiting_for_holder: 1, completed: 0, closed: 0 },
      });
    }),
    http.get(`${API}/recovery-cases/export`, ({ request }) => {
      const params = new URL(request.url).searchParams;
      requests.push({
        method: 'GET',
        path: `/recovery-cases/export?${params}`,
        authorization: null,
        body: null,
      });
      return new HttpResponse('case_id,status\r\nabc,opened\r\n', {
        headers: { 'Content-Type': 'text/csv; charset=utf-8' },
      });
    }),
    http.get(`${API}/recovery-cases/holders/:holderId/credentials`, ({ params }) =>
      HttpResponse.json({
        holder: aCase().holders[0],
        credentials: [
          {
            credentialId: CREDENTIAL_ID,
            credentialType: 'EmploymentCredential',
            issuedAt: '2026-11-20T04:00:00.000Z',
            expiresAt: '2027-11-20T04:00:00.000Z',
            inRecoveryCase: false,
          },
          {
            credentialId: SECOND_ID,
            credentialType: 'EmploymentCredential',
            issuedAt: '2026-11-21T04:00:00.000Z',
            expiresAt: '2027-11-21T04:00:00.000Z',
            inRecoveryCase: false,
          },
          {
            credentialId: BUSY_ID,
            credentialType: 'EmploymentCredential',
            issuedAt: '2026-11-22T04:00:00.000Z',
            expiresAt: '2027-11-22T04:00:00.000Z',
            inRecoveryCase: true,
          },
        ].filter(() => params.holderId === HOLDER_IDS.lahiru),
      }),
    ),
    http.get(`${API}/recovery-cases/:caseId/events`, () => HttpResponse.json({ events })),
    http.get(`${API}/recovery-cases/:caseId/credentials/:credentialId/claims`, ({ params }) => {
      requests.push({
        method: 'GET',
        path: `/recovery-cases/${String(params.caseId)}/credentials/${String(params.credentialId)}/claims`,
        authorization: null,
        body: null,
      });
      return HttpResponse.json({
        credentialId: params.credentialId,
        credentialType: 'EmploymentCredential',
        claims: CLAIMS,
      });
    }),
    http.get(`${API}/recovery-cases/:caseId`, ({ params }) =>
      params.caseId === CASE_ID
        ? HttpResponse.json(current)
        : HttpResponse.json(errorBody('RECOVERY_CASE_NOT_FOUND', 'Recovery case not found'), {
            status: 404,
          }),
    ),
    http.post(`${API}/recovery-cases`, async ({ request }) => {
      const body = (await request.json()) as Record<string, unknown>;
      requests.push({ method: 'POST', path: '/recovery-cases', authorization: null, body });
      if (body.recoveryRequestCode === recoveryCodeFrom([7, 6, 5, 4, 3, 2, 1]))
        return HttpResponse.json(
          errorBody('RECOVERY_REQUEST_NOT_FOUND', 'Recovery request not found'),
          { status: 404 },
        );
      return HttpResponse.json(current, { status: 201 });
    }),
    http.post(`${API}/recovery-cases/:caseId/approve`, async ({ request }) => {
      const text = await request.text();
      requests.push({
        method: 'POST',
        path: '/approve',
        authorization: null,
        body: text ? (JSON.parse(text) as unknown) : null,
      });
      current = aCase({
        status: 'approved',
        approvedBy: { id: OTHER_ADMIN.id, displayName: OTHER_ADMIN.displayName },
        approvedAt: '2026-12-14T05:12:00.000Z',
        credentials: [approvedCredential()],
      });
      events = [
        ...events,
        {
          eventType: 'details_corrected',
          staff: { id: OTHER_ADMIN.id, displayName: OTHER_ADMIN.displayName },
          credentialIds: [CREDENTIAL_ID],
          itemCount: null,
          changedFields: ['designation'],
          createdAt: '2026-12-14T05:12:00.000Z',
        },
        {
          eventType: 'case_approved',
          staff: { id: OTHER_ADMIN.id, displayName: OTHER_ADMIN.displayName },
          credentialIds: [],
          itemCount: null,
          changedFields: [],
          createdAt: '2026-12-14T05:12:00.000Z',
        },
      ];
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
          approvedCredential({
            offer: { offerId: 'o2', status: 'active', expiresAt: '2026-12-14T06:17:00.000Z' },
          }),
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

describe('menu, queues and search', () => {
  it.each([OFFICER, ADMIN])(
    '%#: officers and administrators see "Recovery cases" in the menu',
    async (staff) => {
      renderApp('/', { signedInAs: staff });
      expect(await screen.findByRole('link', { name: en.nav.recoveryCases })).toBeInTheDocument();
    },
  );

  it('shows the queues with their counts, filters by queue (in the URL) and lists the holders', async () => {
    const { user, location } = renderApp('/recovery-cases', { signedInAs: OFFICER });
    await screen.findByRole('heading', { level: 1, name: r.title });
    const table = await screen.findByRole('table', { name: r.list.caption });
    expect(within(table).getAllByRole('row')).toHaveLength(3);
    expect(within(table).getByText('Lahiru Silva')).toBeInTheDocument();
    const queues = screen.getByRole('group', { name: r.list.queueLabel });
    expect(
      within(queues).getByRole('button', { name: /Awaiting approval\s*1/ }),
    ).toBeInTheDocument();
    expect(within(queues).getByRole('button', { name: /Completed\s*0/ })).toBeInTheDocument();
    await user.click(
      within(queues).getByRole('button', { name: new RegExp(r.queues.waiting_for_holder) }),
    );
    await waitFor(() => expect(location()).toBe('/recovery-cases?queue=waiting_for_holder'));
    await waitFor(() =>
      expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(2),
    );
    expect(listed.at(-1)!.get('queue')).toBe('waiting_for_holder');
    await user.click(within(queues).getByRole('button', { name: /Completed/ }));
    expect(await screen.findByText(r.list.noneInQueue)).toBeInTheDocument();
  });

  it('searches by holder name or reference (in the URL, sent as q)', async () => {
    const { user, location } = renderApp('/recovery-cases', { signedInAs: OFFICER });
    await screen.findByRole('table', { name: r.list.caption });
    await user.type(screen.getByLabelText(r.list.searchLabel), 'STC-00002{Enter}');
    await waitFor(() => expect(location()).toBe('/recovery-cases?q=STC-00002'));
    await waitFor(() =>
      expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(2),
    );
    expect(listed.at(-1)!.get('q')).toBe('STC-00002');
    await user.clear(screen.getByLabelText(r.list.searchLabel));
    await user.type(screen.getByLabelText(r.list.searchLabel), 'nobody{Enter}');
    expect(await screen.findByText(r.list.noneSearch)).toBeInTheDocument();
  });

  it('reads the queue and search from the URL; an unknown queue is All', async () => {
    renderApp('/recovery-cases?queue=nonsense&q=Lahiru', { signedInAs: OFFICER });
    const table = await screen.findByRole('table', { name: r.list.caption });
    await waitFor(() => expect(within(table).getAllByRole('row')).toHaveLength(2));
    expect(listed.at(-1)!.get('queue')).toBeNull();
    expect(listed.at(-1)!.get('q')).toBe('Lahiru');
  });
});

describe('export (administrators)', () => {
  const created: Blob[] = [];
  const original = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
  beforeEach(() => {
    created.length = 0;
    URL.createObjectURL = vi.fn((blob: Blob) => {
      created.push(blob);
      return 'blob:recovery-export';
    });
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  });
  afterEach(() => {
    URL.createObjectURL = original.create;
    URL.revokeObjectURL = original.revoke;
    vi.restoreAllMocks();
  });

  it('officers have no Export button', async () => {
    renderApp('/recovery-cases', { signedInAs: OFFICER });
    await screen.findByRole('table', { name: r.list.caption });
    expect(screen.queryByRole('button', { name: r.export.action })).toBeNull();
  });

  it('checks the period first, then downloads the CSV of the period (nothing stored)', async () => {
    const { user, queryClient } = renderApp('/recovery-cases', { signedInAs: ADMIN });
    await user.click(await screen.findByRole('button', { name: r.export.action }));
    const dialog = await screen.findByRole('dialog', { name: r.export.title });
    const from = within(dialog).getByLabelText(new RegExp(r.export.from));
    const to = within(dialog).getByLabelText(new RegExp(r.export.to.replace(/[()]/g, '\\$&')));
    await user.clear(from);
    await user.type(from, '2026-12-10');
    await user.clear(to);
    await user.type(to, '2026-12-01');
    await user.click(within(dialog).getByRole('button', { name: r.export.download }));
    expect(await within(dialog).findByText(r.export.errors.order)).toBeInTheDocument();
    await user.clear(to);
    await user.type(to, '2028-12-01');
    await user.click(within(dialog).getByRole('button', { name: r.export.download }));
    expect(
      await within(dialog).findByText(r.export.errors.tooLong.replace('{{max}}', '366')),
    ).toBeInTheDocument();
    expect(requests.filter((q) => q.path.startsWith('/recovery-cases/export'))).toEqual([]);

    await user.clear(to);
    await user.type(to, '2026-12-14');
    await user.click(within(dialog).getByRole('button', { name: r.export.download }));
    expect(await screen.findByText(r.export.done)).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(requests.find((q) => q.path.startsWith('/recovery-cases/export'))!.path).toBe(
      '/recovery-cases/export?from=2026-12-10&to=2026-12-14',
    );
    expect(created).toHaveLength(1);
    expect(await created[0]!.text()).toBe('case_id,status\r\nabc,opened\r\n');
    const cached = JSON.stringify(
      queryClient
        .getQueryCache()
        .getAll()
        .map((q) => q.state.data),
    );
    expect(cached).not.toContain('case_id');
  });

  it('a refused export is shown in the dialog', async () => {
    server.use(
      http.get(`${API}/recovery-cases/export`, () =>
        HttpResponse.json(errorBody('EXPORT_TOO_LARGE', 'Too many'), { status: 400 }),
      ),
    );
    const { user } = renderApp('/recovery-cases', { signedInAs: ADMIN });
    await user.click(await screen.findByRole('button', { name: r.export.action }));
    const dialog = await screen.findByRole('dialog', { name: r.export.title });
    await user.click(within(dialog).getByRole('button', { name: r.export.download }));
    expect(await within(dialog).findByRole('alert')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: r.export.cancel }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});

describe('opening a case', () => {
  it('checks the form before sending: holder, method, reference (never personal data), the code’s check character', async () => {
    const { user } = renderApp('/recovery-cases/new', { signedInAs: OFFICER });
    await screen.findByRole('heading', { level: 1, name: r.open.title });
    await user.click(screen.getByRole('button', { name: r.open.submit }));
    const summary = await screen.findByRole('alert');
    expect(within(summary).getByText(r.open.errors.holder)).toBeInTheDocument();
    expect(within(summary).getByText(r.open.errors.method)).toBeInTheDocument();

    await user.type(screen.getByLabelText(new RegExp(r.open.referenceLabel)), '199912345678');
    const typo = `${CODE.slice(0, -1)}${CODE.endsWith('0') ? '1' : '0'}`;
    await user.type(screen.getByLabelText(r.open.codeLabel), typo);
    await user.click(screen.getByRole('button', { name: r.open.submit }));
    expect(await screen.findAllByText(r.open.errors.reference.number)).not.toHaveLength(0);
    expect(screen.getAllByText(r.open.errors.code.check)).not.toHaveLength(0);
    expect(requests.filter((q) => q.path === '/recovery-cases')).toEqual([]);
  });

  it('holder first: their valid credentials are pre-selected, one in another case is not, with the no-device note', async () => {
    const { user } = renderApp('/recovery-cases/new', { signedInAs: OFFICER });
    expect(screen.queryByText(DEVICE_NOTE)).toBeNull();
    await user.type(await screen.findByLabelText(r.open.holderSearchLabel), 'Lahiru{Enter}');
    expect(await screen.findByText('•••• 0063')).toBeInTheDocument();
    expect(screen.queryByText(new RegExp(FULL_NIC))).toBeNull();
    await user.click(await screen.findByRole('button', { name: 'Choose Lahiru Silva' }));
    expect(await screen.findByTestId('recovery-no-device-note')).toHaveTextContent(DEVICE_NOTE);
    const boxes = await screen.findAllByRole('checkbox');
    expect(boxes.map((b) => (b as HTMLInputElement).checked)).toEqual([true, true, false]);
    expect(boxes[2]).toBeDisabled();
    expect(screen.getByText(r.open.inOtherCase)).toBeInTheDocument();
    expect(screen.getByText('2 credentials selected')).toBeInTheDocument();
    // Change of holder starts again
    await user.click(screen.getByRole('button', { name: r.open.changeHolder }));
    expect(await screen.findByLabelText(r.open.holderSearchLabel)).toBeInTheDocument();
  });

  it('opens a case with the credentials left selected and the code as the holder reads it out', async () => {
    const { user, location } = renderApp('/recovery-cases/new', { signedInAs: OFFICER });
    await user.type(await screen.findByLabelText(r.open.holderSearchLabel), 'Lahiru{Enter}');
    await user.click(await screen.findByRole('button', { name: 'Choose Lahiru Silva' }));
    const boxes = await screen.findAllByRole('checkbox');
    await user.click(boxes[1]!);
    expect(screen.getByText('1 credential selected')).toBeInTheDocument();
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

  it('every credential deselected: refused before sending', async () => {
    const { user } = renderApp('/recovery-cases/new', { signedInAs: OFFICER });
    await user.type(await screen.findByLabelText(r.open.holderSearchLabel), 'Lahiru{Enter}');
    await user.click(await screen.findByRole('button', { name: 'Choose Lahiru Silva' }));
    const boxes = await screen.findAllByRole('checkbox');
    await user.click(boxes[0]!);
    await user.click(boxes[1]!);
    await user.click(screen.getByRole('button', { name: r.open.submit }));
    expect(await screen.findAllByText(r.open.errors.credentials)).not.toHaveLength(0);
  });

  it('a holder without recoverable credentials, and a search without a match, say so', async () => {
    const { user } = renderApp('/recovery-cases/new', { signedInAs: OFFICER });
    await user.type(await screen.findByLabelText(r.open.holderSearchLabel), 'zzz{Enter}');
    expect(await screen.findByText(r.open.noHolder)).toBeInTheDocument();
    await user.clear(screen.getByLabelText(r.open.holderSearchLabel));
    await user.type(screen.getByLabelText(r.open.holderSearchLabel), 'Nimesha{Enter}');
    await user.click(await screen.findByRole('button', { name: 'Choose Nimesha Perera' }));
    expect(await screen.findByText(r.open.noActive)).toBeInTheDocument();
  });

  it('a code no open request has: the server’s one answer, in words', async () => {
    const { user } = renderApp('/recovery-cases/new', { signedInAs: OFFICER });
    await user.type(await screen.findByLabelText(r.open.holderSearchLabel), 'Lahiru{Enter}');
    await user.click(await screen.findByRole('button', { name: 'Choose Lahiru Silva' }));
    await screen.findAllByRole('checkbox');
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
  it('shows the holder masked (never the full ID number) and officers see Approve disabled with the reason', async () => {
    renderApp(`/recovery-cases/${CASE_ID}`, { signedInAs: OFFICER });
    const holder = await screen.findByTestId('recovery-holder-summary');
    expect(within(holder).getByText('Lahiru Silva')).toBeInTheDocument();
    expect(within(holder).getByText('STC-00001')).toBeInTheDocument();
    expect(within(holder).getByText('•••• 0063')).toBeInTheDocument();
    expect(document.body.textContent).not.toContain(FULL_NIC);
    const approve = screen.getByRole('button', { name: r.detail.approve });
    expect(approve).toBeDisabled();
    expect(approve).toHaveAccessibleDescription(r.detail.approveAdminOnly);
    expect(screen.queryByRole('button', { name: /Update details/ })).toBeNull();
    // the opener may cancel
    expect(screen.getByRole('button', { name: r.detail.cancel })).toBeEnabled();
    expect(screen.getByText(/RQ code ending RQ-····-4567/)).toBeInTheDocument();
  });

  it('the administrator who opened it: Approve disabled by the four-eyes rule, no corrections', async () => {
    current = aCase({ openedBy: { id: ADMIN.id, displayName: ADMIN.displayName } });
    renderApp(`/recovery-cases/${CASE_ID}`, { signedInAs: ADMIN });
    const approve = await screen.findByRole('button', { name: r.detail.approve });
    expect(approve).toBeDisabled();
    expect(approve).toHaveAccessibleDescription(r.detail.approveFourEyes);
    expect(screen.queryByRole('button', { name: /Update details/ })).toBeNull();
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

  it('another administrator approves: no body without corrections, the offers ONCE, never stored', async () => {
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
    expect(requests.find((q) => q.path === '/approve')!.body).toBeNull();
    expect(screen.getByText(new RegExp(r.detail.offersDelivered))).toBeInTheDocument();
    expect(screen.getByTestId('recovery-case-status')).toHaveTextContent(r.statuses.approved);
    expect(screen.getByTestId('recovery-offer-state')).toHaveTextContent(/Waiting for the holder/);
    expect(screen.getByText(/Revoked .*The holder’s device was reported lost/)).toBeInTheDocument();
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
    // the timeline followed
    const timeline = await screen.findByTestId('recovery-timeline');
    await waitFor(() =>
      expect(within(timeline).getByText(r.timeline.events.case_approved)).toBeInTheDocument(),
    );
  });

  it('Update details: the schema decides, only changes are sent, claims never cached', async () => {
    const { user, queryClient } = renderApp(`/recovery-cases/${CASE_ID}`, {
      signedInAs: OTHER_ADMIN,
    });
    await user.click(
      await screen.findByRole('button', { name: 'Update details of the Employment credential' }),
    );
    const form = await screen.findByRole('form', { name: r.corrections.formLabel });
    // the reference is shown but fixed; the photo is not offered
    expect(within(form).getByLabelText(/Employee ID/)).toHaveAttribute('readonly');
    // Approve waits while the form is open
    expect(screen.getByRole('button', { name: r.detail.approve })).toBeDisabled();
    const name = within(form).getByLabelText(/Full name/);
    await user.clear(name);
    await user.click(within(form).getByRole('button', { name: r.corrections.save }));
    expect(await within(form).findAllByText(/This field is required/)).not.toHaveLength(0);
    await user.type(name, 'Lahiru Silva');
    const designation = within(form).getByLabelText(/Designation/);
    await user.clear(designation);
    await user.type(designation, 'Senior Logistics Coordinator');
    await user.click(within(form).getByRole('button', { name: r.corrections.save }));
    expect(await screen.findByTestId('recovery-pending-corrections')).toHaveTextContent(
      'Updated at approval: Designation',
    );
    const cached = JSON.stringify(
      queryClient
        .getQueryCache()
        .getAll()
        .map((q) => q.state.data),
    );
    expect(cached).not.toContain(FULL_NIC);

    await user.click(screen.getByRole('button', { name: r.detail.approve }));
    const dialog = await screen.findByRole('alertdialog');
    expect(
      within(dialog).getByText(/The details of 1 credential are updated too/),
    ).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: r.detail.approveConfirm }));
    await screen.findByRole('img', { name: /Offer QR code/ });
    expect(requests.find((q) => q.path === '/approve')!.body).toEqual({
      corrections: [
        { credentialId: CREDENTIAL_ID, claims: { designation: 'Senior Logistics Coordinator' } },
      ],
    });
    const timeline = screen.getByTestId('recovery-timeline');
    expect(
      await within(timeline).findByText(/Credential 7b1e2f3a.*: Designation/),
    ).toBeInTheDocument();
  });

  it('a correction undone or unchanged sends nothing', async () => {
    const { user } = renderApp(`/recovery-cases/${CASE_ID}`, { signedInAs: OTHER_ADMIN });
    await user.click(await screen.findByRole('button', { name: /Update details/ }));
    const form = await screen.findByRole('form', { name: r.corrections.formLabel });
    const designation = within(form).getByLabelText(/Designation/);
    await user.clear(designation);
    await user.type(designation, 'Manager');
    await user.click(within(form).getByRole('button', { name: r.corrections.save }));
    await user.click(await screen.findByRole('button', { name: r.detail.correctionsUndo }));
    expect(screen.queryByTestId('recovery-pending-corrections')).toBeNull();
    // open and close without saving
    await user.click(screen.getByRole('button', { name: /Update details/ }));
    await user.click(await screen.findByRole('button', { name: r.corrections.cancel }));
    await user.click(screen.getByRole('button', { name: r.detail.approve }));
    await user.click(await screen.findByRole('button', { name: r.detail.approveConfirm }));
    await screen.findByRole('img', { name: /Offer QR code/ });
    expect(requests.find((q) => q.path === '/approve')!.body).toBeNull();
  });

  it('the server refuses a correction (CORRECTION_INVALID): explained, marked on the credential and in its form', async () => {
    server.use(
      http.post(`${API}/recovery-cases/:caseId/approve`, () =>
        HttpResponse.json(
          errorBody('CORRECTION_INVALID', 'x', [
            {
              credentialId: CREDENTIAL_ID,
              path: 'claims.designation',
              code: 'maxLength',
              message: 'too long',
            },
            { credentialId: 'x', path: 7 },
            'junk',
          ]),
          { status: 422 },
        ),
      ),
    );
    const { user } = renderApp(`/recovery-cases/${CASE_ID}`, { signedInAs: OTHER_ADMIN });
    await user.click(await screen.findByRole('button', { name: /Update details/ }));
    const form = await screen.findByRole('form', { name: r.corrections.formLabel });
    const designation = within(form).getByLabelText(/Designation/);
    await user.clear(designation);
    await user.type(designation, 'Manager');
    await user.click(within(form).getByRole('button', { name: r.corrections.save }));
    await user.click(screen.getByRole('button', { name: r.detail.approve }));
    await user.click(await screen.findByRole('button', { name: r.detail.approveConfirm }));
    expect(await screen.findByText(r.detail.errors.CORRECTION_INVALID)).toBeInTheDocument();
    expect(screen.getByText(/Not accepted: Designation/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Update details/ }));
    const again = await screen.findByRole('form', { name: r.corrections.formLabel });
    expect(within(again).getByLabelText(/Designation/)).toHaveValue('Manager');
    expect(within(again).getByLabelText(/Designation/)).toHaveAccessibleDescription(/./);
  });

  it('the claims cannot be read (case no longer open): explained', async () => {
    server.use(
      http.get(`${API}/recovery-cases/:caseId/credentials/:credentialId/claims`, () =>
        HttpResponse.json(errorBody('RECOVERY_CASE_NOT_OPEN', 'x'), { status: 409 }),
      ),
    );
    const { user } = renderApp(`/recovery-cases/${CASE_ID}`, { signedInAs: OTHER_ADMIN });
    await user.click(await screen.findByRole('button', { name: /Update details/ }));
    expect(await screen.findByText(r.detail.errors.RECOVERY_CASE_NOT_OPEN)).toBeInTheDocument();
    expect(screen.queryByRole('form', { name: r.corrections.formLabel })).toBeNull();
  });

  it('completed: the new credential’s issue time, the NEW key fingerprint and the supersession link', async () => {
    current = aCase({
      status: 'completed',
      approvedBy: { id: OTHER_ADMIN.id, displayName: OTHER_ADMIN.displayName },
      approvedAt: '2026-12-14T05:12:00.000Z',
      completedAt: '2026-12-14T05:14:00.000Z',
      credentials: [
        approvedCredential({
          offer: { offerId: 'o1', status: 'redeemed', expiresAt: '2026-12-14T05:17:00.000Z' },
          offerState: 'redeemed',
          redeemedAt: '2026-12-14T05:14:00.000Z',
          replacement: {
            credentialId: REPLACEMENT_ID,
            status: 'valid',
            issuedAt: '2026-12-14T05:14:00.000Z',
            keyFingerprint: 'Ab3dEf9h',
          },
          replacedBy: REPLACEMENT_ID,
        }),
      ],
    });
    renderApp(`/recovery-cases/${CASE_ID}`, { signedInAs: OFFICER });
    expect(await screen.findByTestId('recovery-key-fingerprint')).toHaveTextContent('Ab3dEf9h');
    expect(screen.getByTestId('recovery-offer-state')).toHaveTextContent(
      /Collected by the new wallet/,
    );
    expect(screen.getByTestId('recovery-replaced-by')).toHaveTextContent(
      '7b1e2f3a is replaced by 7b1e2f3a',
    );
    expect(screen.getByText(/^Issued /)).toBeInTheDocument();
    expect(screen.getAllByText(r.detail.completedLabel).length).toBeGreaterThan(1);
    expect(screen.queryByRole('button', { name: r.detail.approve })).toBeNull();
  });

  it('an ended offer can be refreshed by an administrator', async () => {
    current = aCase({
      status: 'approved',
      credentials: [
        approvedCredential({
          offer: { offerId: 'o1', status: 'expired', expiresAt: '2026-12-14T05:17:00.000Z' },
          offerState: 'expired',
        }),
      ],
    });
    const { user } = renderApp(`/recovery-cases/${CASE_ID}`, { signedInAs: OTHER_ADMIN });
    expect(await screen.findByTestId('recovery-offer-state')).toHaveTextContent(
      r.detail.offerStates.expired,
    );
    await user.click(await screen.findByRole('button', { name: r.detail.refreshOffer }));
    expect(await screen.findByRole('img', { name: /Offer QR code/ })).toBeInTheDocument();
    expect(await screen.findByText(r.detail.refreshed)).toBeInTheDocument();
  });

  it('officers cannot refresh an ended offer', async () => {
    current = aCase({
      status: 'approved',
      credentials: [approvedCredential({ offerState: 'expired' })],
    });
    renderApp(`/recovery-cases/${CASE_ID}`, { signedInAs: OFFICER });
    await screen.findByTestId('recovery-offer-state');
    expect(screen.queryByRole('button', { name: r.detail.refreshOffer })).toBeNull();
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

  it('the timeline lists what happened, by whom, with corrected field names only', async () => {
    events = [
      ...events,
      {
        eventType: 'details_corrected',
        staff: null,
        credentialIds: [CREDENTIAL_ID],
        itemCount: null,
        changedFields: ['full_name', 'unknown_field'],
        createdAt: '2026-12-14T05:12:00.000Z',
      },
      {
        eventType: 'credentials_revoked',
        staff: { id: OTHER_ADMIN.id, displayName: OTHER_ADMIN.displayName },
        credentialIds: [CREDENTIAL_ID],
        itemCount: 1,
        changedFields: [],
        createdAt: '2026-12-14T05:12:00.000Z',
      },
    ];
    renderApp(`/recovery-cases/${CASE_ID}`, { signedInAs: OFFICER });
    const timeline = await screen.findByTestId('recovery-timeline');
    await within(timeline).findByText('Case opened · credentials: 1');
    expect(within(timeline).getByText(/Old credentials revoked: 1/)).toBeInTheDocument();
    expect(within(timeline).getByText(/Full name, unknown_field/)).toBeInTheDocument();
    expect(timeline).toHaveTextContent(OFFICER.displayName);
  });

  it('a failed timeline says so', async () => {
    server.use(
      http.get(`${API}/recovery-cases/:caseId/events`, () =>
        HttpResponse.json(errorBody('INTERNAL_ERROR', 'x'), { status: 500 }),
      ),
    );
    renderApp(`/recovery-cases/${CASE_ID}`, { signedInAs: OFFICER });
    expect(await screen.findByTestId('recovery-timeline-error')).toBeInTheDocument();
    expect(screen.queryByTestId('recovery-timeline')).toBeNull();
  });

  it('an unknown case says so', async () => {
    renderApp('/recovery-cases/9a0c3d4e-0000-4000-8000-00000000ffff', { signedInAs: OFFICER });
    expect(await screen.findByText(r.detail.notFound)).toBeInTheDocument();
  });
});

describe('edge cases', () => {
  const failing = (status = 500) =>
    HttpResponse.json(errorBody('INTERNAL_ERROR', 'Something failed'), { status });

  it('list: Load more pages through nextCursor, rows open the case, unknown staff and no holder', async () => {
    server.use(
      http.get(`${API}/recovery-cases`, ({ request }) => {
        const cursor = new URL(request.url).searchParams.get('cursor');
        listed.push(new URL(request.url).searchParams);
        const row = (id: string, changes: Record<string, unknown> = {}) => ({
          id,
          status: 'approved',
          identityCheckMethod: 'other',
          openedBy: null,
          openedAt: '2026-12-14T04:00:00.000Z',
          expiresAt: '2026-12-21T04:00:00.000Z',
          credentialCount: 1,
          holders: [],
          ...changes,
        });
        return HttpResponse.json({
          cases: cursor
            ? [row(CASE_ID, { status: 'opened' })]
            : [row('9a0c3d4e-0000-4000-8000-0000000000aa')],
          nextCursor: cursor ? null : 'next-page',
          counts: { awaiting_approval: 1, waiting_for_holder: 1, completed: 0, closed: 0 },
        });
      }),
    );
    const { user, location } = renderApp('/recovery-cases?queue=closed', { signedInAs: OFFICER });
    const table = await screen.findByRole('table', { name: r.list.caption });
    expect(await within(table).findAllByText(r.unknownStaff)).not.toHaveLength(0);
    await user.click(screen.getByRole('button', { name: r.list.loadMore }));
    await waitFor(() => expect(within(table).getAllByRole('row')).toHaveLength(3));
    expect(listed.at(-1)!.get('cursor')).toBe('next-page');
    expect(screen.queryByRole('button', { name: r.list.loadMore })).toBeNull();
    await user.click(screen.getByRole('button', { name: /^All/ }));
    await waitFor(() => expect(location()).toBe('/recovery-cases'));
    // A new queue starts again at the first page: one row.
    await waitFor(() =>
      expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(2),
    );
    await user.click(within(screen.getByRole('table')).getAllByRole('row')[1]!);
    await waitFor(() =>
      expect(location()).toBe('/recovery-cases/9a0c3d4e-0000-4000-8000-0000000000aa'),
    );
  });

  it('list: a failed list says so', async () => {
    server.use(http.get(`${API}/recovery-cases`, () => failing()));
    renderApp('/recovery-cases', { signedInAs: OFFICER });
    expect(await screen.findByText(en.errors.generic)).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('open: a failed holder search says so', async () => {
    server.use(http.get(`${API}/holders`, () => failing()));
    const { user } = renderApp('/recovery-cases/new', { signedInAs: OFFICER });
    await user.type(await screen.findByLabelText(r.open.holderSearchLabel), 'Lahiru{Enter}');
    expect(await screen.findByText(en.errors.generic)).toBeInTheDocument();
  });

  it('open: a failed credential list says so', async () => {
    const { user } = renderApp('/recovery-cases/new', { signedInAs: OFFICER });
    server.use(
      http.get(`${API}/recovery-cases/holders/:holderId/credentials`, () => failing()),
      http.post(`${API}/recovery-cases`, () => failing()),
    );
    await user.type(await screen.findByLabelText(r.open.holderSearchLabel), 'Lahiru{Enter}');
    await user.click(await screen.findByRole('button', { name: 'Choose Lahiru Silva' }));
    expect(await screen.findAllByText(en.errors.generic)).not.toHaveLength(0);
  });

  it('open: unticked then ticked again, without a code: the request has no code', async () => {
    const { user, location } = renderApp('/recovery-cases/new', { signedInAs: OFFICER });
    await user.type(await screen.findByLabelText(r.open.holderSearchLabel), 'Lahiru{Enter}');
    await user.click(await screen.findByRole('button', { name: 'Choose Lahiru Silva' }));
    const boxes = await screen.findAllByRole('checkbox');
    await user.click(boxes[1]!);
    await user.click(boxes[1]!);
    expect(screen.getByText('2 credentials selected')).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText(new RegExp(r.open.methodLabel)), 'other');
    await user.type(screen.getByLabelText(new RegExp(r.open.referenceLabel)), 'DESK-7');
    await user.click(screen.getByRole('button', { name: r.open.submit }));
    await waitFor(() => expect(location()).toBe(`/recovery-cases/${CASE_ID}`));
    expect(requests.find((q) => q.path === '/recovery-cases')!.body).toEqual({
      credentialIds: [CREDENTIAL_ID, SECOND_ID],
      identityCheckMethod: 'other',
      identityCheckReference: 'DESK-7',
    });
  });

  it('case: no holder, no request, unknown staff and status, Go back in both dialogs, a general action error', async () => {
    current = aCase({
      holders: [],
      recoveryRequest: null,
      openedBy: null,
      credentials: [aCredential({ oldStatus: 'archived', revokedAt: '2026-12-14T05:00:00.000Z' })],
    });
    server.use(http.post(`${API}/recovery-cases/:caseId/cancel`, () => failing()));
    const { user } = renderApp(`/recovery-cases/${CASE_ID}`, { signedInAs: OTHER_ADMIN });
    expect(await screen.findByText(r.detail.holderNone)).toBeInTheDocument();
    expect(screen.getByText(r.detail.requestNone)).toBeInTheDocument();
    expect(screen.getByText('archived')).toBeInTheDocument();
    expect(screen.getAllByText(new RegExp(r.unknownStaff)).length).toBeGreaterThan(0);
    await user.click(screen.getByRole('button', { name: r.detail.approve }));
    await user.click(await screen.findByRole('button', { name: r.detail.keep }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    await user.click(screen.getByRole('button', { name: r.detail.cancel }));
    await user.click(await screen.findByRole('button', { name: r.detail.keep }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    await user.click(screen.getByRole('button', { name: r.detail.cancel }));
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', {
        name: r.detail.cancelConfirm,
      }),
    );
    expect(await screen.findByText(en.errors.generic)).toBeInTheDocument();
  });

  it('case: an approved case without a request and an unknown approver; a failed load', async () => {
    current = aCase({
      status: 'approved',
      approvedBy: null,
      approvedAt: '2026-12-14T05:12:00.000Z',
      recoveryRequest: null,
      holders: [{ ...aCase().holders[0]!, idNumberLast4: null }],
      credentials: [approvedCredential({ revocationReason: null })],
    });
    renderApp(`/recovery-cases/${CASE_ID}`, { signedInAs: OFFICER });
    expect(await screen.findByTestId('recovery-offer-state')).toHaveTextContent(/Waiting/);
    expect(screen.getByText(/Revoked .*:/)).toBeInTheDocument();
  });

  it('case: a server error loading it is shown', async () => {
    server.use(http.get(`${API}/recovery-cases/:caseId`, () => failing()));
    renderApp(`/recovery-cases/${CASE_ID}`, { signedInAs: OFFICER });
    expect(await screen.findByText(en.errors.generic)).toBeInTheDocument();
  });

  it('corrections: a select field, and a server issue cleared by typing', async () => {
    server.use(
      http.post(`${API}/recovery-cases/:caseId/approve`, () =>
        HttpResponse.json(
          errorBody('CORRECTION_INVALID', 'x', [
            {
              credentialId: CREDENTIAL_ID,
              path: 'claims.designation',
              code: 'invalid',
              message: 'no',
            },
          ]),
          { status: 422 },
        ),
      ),
    );
    const { user } = renderApp(`/recovery-cases/${CASE_ID}`, { signedInAs: OTHER_ADMIN });
    await user.click(await screen.findByRole('button', { name: /Update details/ }));
    let form = await screen.findByRole('form', { name: r.corrections.formLabel });
    await user.selectOptions(within(form).getByLabelText(/Employment type/), 'permanent');
    await user.click(within(form).getByRole('button', { name: r.corrections.save }));
    expect(await screen.findByTestId('recovery-pending-corrections')).toHaveTextContent(
      'Employment type',
    );
    await user.click(screen.getByRole('button', { name: r.detail.approve }));
    await user.click(await screen.findByRole('button', { name: r.detail.approveConfirm }));
    await screen.findByText(r.detail.errors.CORRECTION_INVALID);
    await user.click(screen.getByRole('button', { name: /Update details/ }));
    form = await screen.findByRole('form', { name: r.corrections.formLabel });
    const designation = within(form).getByLabelText(/Designation/);
    expect(designation).toHaveAccessibleDescription(/./);
    await user.type(designation, 'x');
    await waitFor(() => expect(designation).not.toHaveAccessibleDescription(/invalid|no/i));
  });

  it('corrections of a bank customer: the optional residential address follows the schema', async () => {
    const KASUN = {
      full_name: 'Kasun Bandara',
      id_document_type: 'passport',
      id_document_number: 'N1234567',
      id_document_expiry: '2030-01-31',
      date_of_birth: '1990-05-01',
      age_over_18: true,
      nationality: 'LK',
      permanent_address: {
        line1: 'No. 12, Temple Road',
        city: 'Kandy',
        district: 'Kandy',
        postal_code: '20000',
        country: 'LK',
      },
      mobile_number: '+94771234567',
    };
    current = aCase({
      openedBy: { id: '55555555-5555-4555-8555-555555555555', displayName: 'Bank Officer' },
      holders: [
        {
          id: HOLDER_IDS.kasun,
          fullName: 'Kasun Bandara',
          externalRef: 'CUS-000123',
          recordType: 'customer',
          idNumberLast4: '4567',
        },
      ],
      credentials: [aCredential({ credentialType: 'KYCCredential' })],
    });
    server.use(
      http.get(`${API}/recovery-cases/:caseId/credentials/:credentialId/claims`, ({ params }) =>
        HttpResponse.json({
          credentialId: params.credentialId,
          credentialType: 'KYCCredential',
          claims: KASUN,
        }),
      ),
    );
    const { user } = renderApp(`/recovery-cases/${CASE_ID}`, { signedInAs: BANK_ADMIN });
    await user.click(await screen.findByRole('button', { name: /Update details/ }));
    const form = await screen.findByRole('form', { name: r.corrections.formLabel });
    const toggle = within(form).getByRole('checkbox', {
      name: en.holders.register.residentialToggle,
    });
    await user.click(toggle);
    await user.click(within(form).getByRole('button', { name: r.corrections.save }));
    expect(await within(form).findAllByText(/This field is required/)).not.toHaveLength(0);
    await user.click(toggle);
    await user.click(within(form).getByRole('button', { name: r.corrections.save }));
    await waitFor(() =>
      expect(screen.queryByRole('form', { name: r.corrections.formLabel })).toBeNull(),
    );
    expect(screen.queryByTestId('recovery-pending-corrections')).toBeNull();
  });

  it('timeline: an unreadable time is shown as sent; a correction without a credential id', async () => {
    events = [
      {
        eventType: 'details_corrected',
        staff: null,
        credentialIds: [],
        itemCount: null,
        changedFields: ['designation'],
        createdAt: 'not-a-time',
      },
    ];
    renderApp(`/recovery-cases/${CASE_ID}`, { signedInAs: OFFICER });
    const timeline = await screen.findByTestId('recovery-timeline');
    expect(timeline).toHaveTextContent('not-a-time');
    expect(timeline).toHaveTextContent('Designation');
  });
});
