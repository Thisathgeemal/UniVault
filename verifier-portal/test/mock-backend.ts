/** A small verifier backend (MSW): two organisations, admin and officer, tokens of both portals. */
import { DEFAULT_API_BASE_URL } from '@univault/portal-core';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import type { HistoryEntry, VerifierProfile } from '../src/api/profile.js';
import type { RequestTemplate } from '../src/api/templates.js';
import type { Staff } from '../src/portal.js';

export const API = DEFAULT_API_BASE_URL;
export const GOOD_PASSWORD = 'correct horse battery';

const AGENCY = { id: 'agency-a', name: 'Lanka Talent Bridge Recruitment (Demo)' };
export const ADMIN: Staff = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'admin@lanka-talent-bridge.example',
  displayName: 'Lanka Talent Bridge Recruitment (Demo) Admin',
  role: 'admin',
  organisation: AGENCY,
};
export const OFFICER: Staff = {
  id: '22222222-2222-4222-8222-222222222222',
  email: 'officer@lanka-talent-bridge.example',
  displayName: 'Lanka Talent Bridge Recruitment (Demo) Officer',
  role: 'officer',
  organisation: AGENCY,
};
/** Signs in to the issuer portal only: the backend answers as for a wrong password. */
export const ISSUER_ONLY_EMAIL = 'admin@serendib-trading.example';

export const PROFILE: VerifierProfile = {
  organisation: AGENCY,
  displayName: 'Lanka Talent Bridge (Demo)',
  displayNameSi: 'ලංකා ටැලන්ට් බ්‍රිජ් (ආදර්ශන)',
  legalName: 'Lanka Talent Bridge Recruitment (Private) Limited (Demo)',
  businessRegistrationNo: 'PV DEMO-0101',
  website: 'https://lanka-talent-bridge.example/',
  host: 'lanka-talent-bridge.example',
  privacyPolicyUrl: 'https://lanka-talent-bridge.example/privacy',
  purpose: 'To check where you work before a job interview.',
  contactEmail: 'verify@lanka-talent-bridge.example',
  verificationStatus: 'verified',
  verifiedAt: '2026-11-24T10:00:00.000Z',
  updatedAt: '2026-11-24T10:00:00.000Z',
};
let profile: VerifierProfile = PROFILE;
export const setProfile = (changes: object) => {
  profile = { ...PROFILE, ...changes };
};
export const HISTORY: HistoryEntry[] = [
  { type: 'unverified', at: '2026-11-26T10:00:00.000Z' },
  {
    type: 'changed',
    fields: ['displayName', 'contactEmail'],
    staffName: 'Nimali Admin',
    at: '2026-11-25T10:00:00.000Z',
  },
  { type: 'verified', at: '2026-11-24T10:00:00.000Z' },
];
let history = HISTORY;
export const setHistory = (entries: HistoryEntry[]) => {
  history = entries;
};
export const KID = 'K'.repeat(43);
const key = (kid: string, status: 'active' | 'retired') => ({
  kid,
  alg: 'ES256',
  status,
  createdAt: '2026-11-24T10:00:00.000Z',
  retiredAt: status === 'retired' ? '2026-11-25T10:00:00.000Z' : null,
});
let keys = [key(KID, 'active')];
export const setKeys = (list: typeof keys) => {
  keys = list;
};

const KYC = {
  vct: 'urn:univault:vct:KYCCredential:1',
  name: { en: 'KYC credential', si: 'KYC අක්තපත්‍රය' },
};
const EMPLOYMENT = {
  vct: 'urn:univault:vct:EmploymentCredential:1',
  name: { en: 'Employment credential', si: 'රැකියා අක්තපත්‍රය' },
};
/** As the backend sends them, shortened; the optional attribute is made up (no template has one yet). */
export const TEMPLATES: RequestTemplate[] = [
  {
    id: 'employment-verification',
    version: 1,
    name: { en: 'Employment verification', si: 'රැකියා සත්‍යාපනය' },
    purpose: { en: 'To check where a person works.', si: 'සේවය කරන ස්ථානය පරීක්ෂා කිරීමට.' },
    credentialTypes: [EMPLOYMENT],
    attributes: [
      {
        path: ['full_name'],
        label: { en: 'Full name', si: 'සම්පූර්ණ නම' },
        required: true,
        reason: { en: 'To know whose employment it is.', si: 'පුද්ගලයා කවුදැයි දැන ගැනීමට.' },
      },
      {
        path: ['work_location'],
        label: { en: 'Work location', si: 'සේවා ස්ථානය' },
        required: false,
        reason: { en: 'To know the branch.', si: 'ශාඛාව දැන ගැනීමට.' },
      },
    ],
    acceptedIssuers: 'any',
    issuerLabel: { en: 'Employer', si: 'සේවා යෝජකයා' },
    dcql: { credentials: [{ id: 'employment-verification', format: 'dc+sd-jwt' }] },
    enabled: true,
    history: [
      { enabled: true, staffName: ADMIN.displayName, at: '2026-12-01T10:00:00.000Z' },
      { enabled: false, staffName: 'Nimali Admin', at: '2026-11-30T10:00:00.000Z' },
      { enabled: true, staffName: null, at: 'not a date' },
    ],
  },
  {
    id: 'age-verification',
    version: 1,
    name: { en: 'Age verification (18+)', si: 'වයස සත්‍යාපනය (18+)' },
    purpose: { en: 'To check the age.', si: 'වයස පරීක්ෂා කිරීමට.' },
    credentialTypes: [KYC, EMPLOYMENT],
    attributes: [
      {
        path: ['age_over_18'],
        label: { en: 'Over 18', si: 'වයස අවුරුදු 18ට වැඩි' },
        required: true,
        reason: { en: 'The only thing that has to be known.', si: 'දැනගත යුතු එකම දේ.' },
      },
    ],
    acceptedIssuers: ['bank-a', 'bank-b'],
    dcql: { credentials: [{ id: 'age-verification', format: 'dc+sd-jwt' }] },
    enabled: false,
    history: [],
  },
];
let templates = TEMPLATES;
export const setTemplates = (list: RequestTemplate[]) => {
  templates = list;
};

/** Verification sessions, with a server clock of their own (a wrong PC clock must not matter). */
export const SESSION_TTL_SECONDS = 300;
export interface MockSession {
  sessionId: string;
  templateId: string;
  status: string;
  expiresAt: string;
  qrContent: string;
}
export const sessions: MockSession[] = [];
let serverOffsetMs = 0;
export const setServerOffset = (ms: number) => {
  serverOffsetMs = ms;
};
const serverNow = () => Date.now() + serverOffsetMs;
const shownSession = ({ qrContent: _once, ...session }: MockSession) => ({
  ...session,
  status:
    ['pending', 'request_fetched'].includes(session.status) &&
    serverNow() >= Date.parse(session.expiresAt)
      ? 'expired'
      : session.status,
  serverTime: new Date(serverNow()).toISOString(),
});

export const errorBody = (code: string, message: string, details?: unknown) => ({
  error: {
    code,
    message,
    requestId: 'req-test-0001',
    ...(details === undefined ? {} : { details }),
  },
});

/** As the backend sends it: roles are named per portal (Decision 037). */
const sent = <T extends { role: Staff['role'] }>(staff: T) => ({
  ...staff,
  role: `verifier_${staff.role}`,
  portal: 'verifier',
});

const base64url = (value: object) => btoa(JSON.stringify(value)).replace(/=+$/, '');
const tokens = new Map<string, object>();
function token(staff: object): string {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const value = `${base64url({ alg: 'HS256' })}.${base64url({ exp, n: tokens.size })}.x`;
  tokens.set(value, staff);
  return value;
}
export const issued = (staff: Staff) => token(sent(staff));
/** A token of the issuer portal, as a person with a role in both has one. /auth/me accepts it. */
export const issuerToken = () => token({ ...ADMIN, role: 'issuer_admin', portal: 'issuer' });

export const requests: {
  method: string;
  path: string;
  authorization: string | null;
  body: unknown;
}[] = [];
async function record(request: Request) {
  const text = await request.clone().text();
  requests.push({
    method: request.method,
    path: request.url.slice(API.length),
    authorization: request.headers.get('Authorization'),
    body: text ? (JSON.parse(text) as unknown) : null,
  });
}
const sessionOf = (request: Request) =>
  tokens.get(request.headers.get('Authorization')?.replace(/^Bearer /, '') ?? '') as
    { role: string; portal: string } | undefined;
const invalidToken = () =>
  HttpResponse.json(errorBody('INVALID_TOKEN', 'Invalid authentication token'), { status: 401 });

export const server = setupServer(
  http.post(`${API}/auth/login`, async ({ request }) => {
    await record(request);
    const body = (await request.json()) as { email: string; password: string; portal: string };
    const staff = [ADMIN, OFFICER].find((s) => s.email === body.email);
    if (!staff || body.password !== GOOD_PASSWORD || body.portal !== 'verifier')
      return HttpResponse.json(errorBody('INVALID_CREDENTIALS', 'Invalid email or password'), {
        status: 401,
      });
    return HttpResponse.json({
      accessToken: issued(staff),
      tokenType: 'Bearer',
      expiresIn: 3600,
      staff: sent(staff),
    });
  }),
  http.get(`${API}/auth/me`, async ({ request }) => {
    await record(request);
    const staff = sessionOf(request);
    return staff ? HttpResponse.json({ staff }) : invalidToken();
  }),
  http.post(`${API}/auth/logout`, async ({ request }) => {
    await record(request);
    return new HttpResponse(null, { status: 204 });
  }),
  http.get(`${API}/verifier/profile`, async ({ request }) => {
    await record(request);
    if (sessionOf(request)?.portal !== 'verifier') return invalidToken();
    return HttpResponse.json({ profile });
  }),
  http.patch(`${API}/verifier/profile`, async ({ request }) => {
    await record(request);
    const changes = (await request.json()) as Partial<VerifierProfile>;
    const identity = ['displayName', 'displayNameSi', 'legalName', 'website'];
    profile = { ...profile, ...changes };
    if (Object.keys(changes).some((field) => identity.includes(field)))
      profile = { ...profile, verificationStatus: 'unverified', verifiedAt: null };
    history = [
      {
        type: 'changed',
        fields: Object.keys(changes) as never,
        staffName: ADMIN.displayName,
        at: '2026-12-01T10:00:00.000Z',
      },
      ...history,
    ];
    return HttpResponse.json({ profile });
  }),
  http.get(`${API}/verifier/profile/history`, async ({ request }) => {
    await record(request);
    return HttpResponse.json({ history });
  }),
  http.get(`${API}/verifier/keys`, async ({ request }) => {
    await record(request);
    return HttpResponse.json({ verifierId: 'https://u.example/api/v1/verifiers/agency-a', keys });
  }),
  http.post(`${API}/verifier/keys`, async ({ request }) => {
    await record(request);
    const kid = 'N'.repeat(43);
    keys = [key(kid, 'active'), ...keys.map((k) => key(k.kid, 'retired'))];
    return HttpResponse.json(
      { kid, alg: 'ES256', createdAt: '2026-12-01T10:00:00.000Z', retiredKid: KID },
      { status: 201 },
    );
  }),
  http.get(`${API}/verifier/templates`, async ({ request }) => {
    await record(request);
    if (sessionOf(request)?.portal !== 'verifier') return invalidToken();
    return HttpResponse.json({ templates });
  }),
  http.patch(`${API}/verifier/templates/:id`, async ({ request, params }) => {
    await record(request);
    if (sessionOf(request)?.role !== 'verifier_admin')
      return HttpResponse.json(errorBody('FORBIDDEN', 'No'), { status: 403 });
    const body = (await request.json()) as { enabled: boolean };
    const change = { ...body, staffName: ADMIN.displayName, at: '2026-12-01T11:00:00.000Z' };
    templates = templates.map((x) =>
      x.id === params.id ? { ...x, ...body, history: [change, ...x.history] } : x,
    );
    return HttpResponse.json({ template: templates.find((x) => x.id === params.id) });
  }),
  http.post(`${API}/verifier/sessions`, async ({ request }) => {
    await record(request);
    if (sessionOf(request)?.portal !== 'verifier') return invalidToken();
    const { templateId } = (await request.json()) as { templateId: string };
    const n = sessions.length + 1;
    const clientId = encodeURIComponent(
      'verifier_attestation:https://u.example/api/v1/verifiers/agency-a',
    );
    const requestUri = encodeURIComponent(
      `https://u.example/api/v1/verifications/${String(n).repeat(43)}/request`,
    );
    const session: MockSession = {
      sessionId: `00000000-0000-4000-8000-00000000000${n}`,
      templateId,
      status: 'pending',
      expiresAt: new Date(serverNow() + SESSION_TTL_SECONDS * 1000).toISOString(),
      qrContent: `openid4vp://?client_id=${clientId}&request_uri=${requestUri}`,
    };
    sessions.push(session);
    return HttpResponse.json(
      { ...shownSession(session), qrContent: session.qrContent },
      { status: 201 },
    );
  }),
  http.get(`${API}/verifier/sessions/:id`, async ({ request, params }) => {
    await record(request);
    const session = sessions.find((s) => s.sessionId === params.id);
    return HttpResponse.json(shownSession(session!));
  }),
  http.post(`${API}/verifier/sessions/:id/cancel`, async ({ request, params }) => {
    await record(request);
    const session = sessions.find((s) => s.sessionId === params.id)!;
    const { status } = shownSession(session);
    if (!['pending', 'request_fetched'].includes(status))
      return HttpResponse.json(errorBody('VERIFICATION_SESSION_NOT_ACTIVE', 'x', { status }), {
        status: 409,
      });
    session.status = 'cancelled';
    return HttpResponse.json(shownSession(session));
  }),
  http.get(`${API}/verifier/staff`, async ({ request }) => {
    await record(request);
    const staff = sessionOf(request);
    if (staff?.portal !== 'verifier') return invalidToken();
    if (staff.role !== 'verifier_admin')
      return HttpResponse.json(errorBody('FORBIDDEN', 'No'), { status: 403 });
    return HttpResponse.json({
      staff: [ADMIN, OFFICER].map(({ id, email, displayName, role }) => ({
        ...sent({ id, email, displayName, role }),
        isActive: true,
        lastLoginAt: null,
        lockedUntil: null,
      })),
    });
  }),
);

export function resetMockBackend() {
  tokens.clear();
  requests.length = 0;
  profile = PROFILE;
  history = HISTORY;
  templates = TEMPLATES;
  sessions.length = 0;
  serverOffsetMs = 0;
  keys = [key(KID, 'active')];
}
