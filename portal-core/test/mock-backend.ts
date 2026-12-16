/** A small staff backend for both portals (MSW), and a minimal portal on top of the shared pieces. */
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { DEFAULT_API_BASE_URL, type Portal } from '../src/index.js';

export const API = DEFAULT_API_BASE_URL;
export const GOOD_PASSWORD = 'correct horse battery';

export const errorBody = (code: string, message: string, details?: unknown) => ({
  error: {
    code,
    message,
    requestId: 'req-test-0001',
    ...(details === undefined ? {} : { details }),
  },
});

/** A session as the backend sends it. */
export const sent = (portal: Portal, role: 'admin' | 'officer') => ({
  id: `${portal}-${role}`,
  email: `${role}@${portal}.example`,
  displayName: `The ${portal} ${role}`,
  portal,
  role: `${portal}_${role}`,
  organisation: { id: 'org-a', name: 'Organisation A' },
});
type Sent = ReturnType<typeof sent>;

const base64url = (value: object) => btoa(JSON.stringify(value)).replace(/=+$/, '');
const tokens = new Map<string, Sent>();

/** A token the server knows, expiring `seconds` from now. */
export function issued(staff: Sent, seconds = 3600): string {
  const exp = Math.floor(Date.now() / 1000) + seconds;
  const token = `${base64url({ alg: 'HS256' })}.${base64url({ sub: staff.id, exp, n: tokens.size })}.x`;
  tokens.set(token, staff);
  return token;
}

export const requests: { path: string; authorization: string | null; body: unknown }[] = [];

const record = async (request: Request) => {
  const text = await request.clone().text();
  requests.push({
    path: request.url.slice(API.length),
    authorization: request.headers.get('Authorization'),
    body: text ? (JSON.parse(text) as unknown) : null,
  });
};
const staffFor = (request: Request) =>
  tokens.get(request.headers.get('Authorization')?.replace(/^Bearer /, '') ?? '');
const invalidToken = () =>
  HttpResponse.json(errorBody('INVALID_TOKEN', 'Invalid authentication token'), { status: 401 });

const staffList = (portal: Portal, path: string) =>
  http.get(`${API}${path}`, async ({ request }) => {
    await record(request);
    const staff = staffFor(request);
    if (staff?.portal !== portal) return invalidToken();
    const member = (
      role: 'admin' | 'officer',
      more: { isActive?: boolean; lastLoginAt?: string | null; lockedUntil?: string | null },
    ) => {
      const { id, email, displayName, role: name } = sent(portal, role);
      return {
        id,
        email,
        displayName,
        role: name,
        isActive: true,
        lastLoginAt: null,
        lockedUntil: null,
        ...more,
      };
    };
    return HttpResponse.json({
      staff: [
        member('admin', { lastLoginAt: '2026-11-24T10:00:00.000Z' }),
        member('officer', { lockedUntil: '2026-11-24T10:00:00.000Z' }),
        { ...member('officer', { isActive: false }), id: 'former', displayName: 'Former member' },
      ],
    });
  });

export const server = setupServer(
  http.post(`${API}/auth/login`, async ({ request }) => {
    await record(request);
    const body = (await request.json()) as { email: string; password: string; portal: Portal };
    const staff = (['admin', 'officer'] as const)
      .map((role) => sent(body.portal, role))
      .find((s) => s.email === body.email);
    if (!staff || body.password !== GOOD_PASSWORD)
      return HttpResponse.json(errorBody('INVALID_CREDENTIALS', 'Invalid email or password'), {
        status: 401,
      });
    return HttpResponse.json({
      accessToken: issued(staff),
      tokenType: 'Bearer',
      expiresIn: 3600,
      staff,
    });
  }),
  http.get(`${API}/auth/me`, async ({ request }) => {
    await record(request);
    const staff = staffFor(request);
    return staff ? HttpResponse.json({ staff }) : invalidToken();
  }),
  http.patch(`${API}/auth/me`, async ({ request }) => {
    await record(request);
    const staff = staffFor(request);
    if (!staff) return invalidToken();
    const body = (await request.json()) as { preferredLanguage: 'en' | 'si' };
    Object.assign(staff, { preferredLanguage: body.preferredLanguage });
    return HttpResponse.json({ staff });
  }),
  http.post(`${API}/auth/logout`, async ({ request }) => {
    await record(request);
    return new HttpResponse(null, { status: 204 });
  }),
  staffList('issuer', '/staff'),
  staffList('verifier', '/verifier/staff'),
);

export function resetMockBackend() {
  tokens.clear();
  requests.length = 0;
}
