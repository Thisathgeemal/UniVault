/** A small verifier backend (MSW): two organisations, admin and officer, tokens of both portals. */
import { DEFAULT_API_BASE_URL } from '@univault/portal-core';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import type { HistoryEntry, VerifierProfile } from '../src/api/profile.js';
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
  keys = [key(KID, 'active')];
}
