/** A small verifier backend (MSW): two organisations, admin and officer, tokens of both portals. */
import { DEFAULT_API_BASE_URL } from '@univault/portal-core';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import type { FlaggedItem } from '../src/api/flagged.js';
import type { HistoryItem, SessionEvent } from '../src/api/history.js';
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
const OFFICER_NAME = 'Lanka Talent Bridge Recruitment (Demo) Officer';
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
/** As the backend sends them, shortened; the optional work_location is made up (the real optional claim: KYC v2's nationality). */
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
    // Decision 060: a template's own, stricter status age limit
    maxStatusAgeSeconds: 60,
    dcql: { credentials: [{ id: 'age-verification', format: 'dc+sd-jwt' }] },
    enabled: false,
    history: [],
  },
];
let templates = TEMPLATES;
export const setTemplates = (list: RequestTemplate[]) => {
  templates = list;
};

/** Verification sessions, with a server clock of their own (a wrong PC clock must not matter). Decision 042. */
export const SESSION_TTL_SECONDS = 300;
type State =
  | 'pending'
  | 'request_retrieved'
  | 'response_received'
  | 'verified'
  | 'rejected'
  | 'declined'
  | 'expired'
  | 'cancelled';
const ACTIVE: readonly State[] = ['pending', 'request_retrieved', 'response_received'];
export interface MockSession {
  sessionId: string;
  templateId: string;
  state: State;
  version: number;
  createdBy: string;
  createdAt: string;
  expiresAt: string;
  requestRetrievedAt: string | null;
  responseReceivedAt: string | null;
  completedAt: string | null;
  reasonCode: string | null;
  qrContent: string;
}
export const sessions: MockSession[] = [];
let serverOffsetMs = 0;
export const setServerOffset = (ms: number) => {
  serverOffsetMs = ms;
};
export const serverNow = () => Date.now() + serverOffsetMs;
const at = () => new Date(serverNow()).toISOString();
/** A transition as the backend makes it: version + 1, the times of the state. */
export function moveSession(index: number, state: State, reasonCode: string | null = null) {
  const session = sessions[index]!;
  session.state = state;
  session.version += 1;
  if (state === 'request_retrieved') session.requestRetrievedAt ??= at();
  if (state === 'response_received') session.responseReceivedAt = at();
  if (!ACTIVE.includes(state)) session.completedAt = at();
  if (['verified', 'rejected', 'declined'].includes(state)) session.reasonCode = reasonCode;
}
/** Lazy expiry, as the backend: stored at the first read after the end. */
function expireIfOver(session: MockSession) {
  if (ACTIVE.includes(session.state) && serverNow() >= Date.parse(session.expiresAt)) {
    session.state = 'expired';
    session.version += 1;
    session.completedAt = session.expiresAt;
  }
}
const statusOf = (session: MockSession) => ({
  id: session.sessionId,
  state: session.state,
  version: session.version,
  templateId: session.templateId,
  templateName: TEMPLATES.find((x) => x.id === session.templateId)?.name ?? null,
  createdAt: session.createdAt,
  expiresAt: session.expiresAt,
  serverTime: at(),
  requestRetrievedAt: session.requestRetrievedAt,
  responseReceivedAt: session.responseReceivedAt,
  completedAt: session.completedAt,
  outcome: ['verified', 'rejected', 'declined'].includes(session.state)
    ? { result: session.state, reasonCode: session.reasonCode }
    : null,
});
const listItemOf = (session: MockSession) => ({
  id: session.sessionId,
  state: session.state,
  version: session.version,
  templateId: session.templateId,
  templateName: TEMPLATES.find((x) => x.id === session.templateId)?.name ?? null,
  createdBy: session.createdBy,
  createdAt: session.createdAt,
  expiresAt: session.expiresAt,
  completedAt: session.completedAt,
});
/** A session made by someone else (another tab, a colleague): for the list and the live page. */
export function addSession(changes: Partial<MockSession> = {}): MockSession {
  const n = sessions.length + 1;
  const session: MockSession = {
    sessionId: `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`,
    templateId: 'employment-verification',
    state: 'pending',
    version: 1,
    createdBy: OFFICER_NAME,
    createdAt: at(),
    expiresAt: new Date(serverNow() + SESSION_TTL_SECONDS * 1000).toISOString(),
    requestRetrievedAt: null,
    responseReceivedAt: null,
    completedAt: null,
    reasonCode: null,
    qrContent: `openid4vp://?client_id=x&request_uri=${String(n).repeat(43)}`,
    ...changes,
  };
  sessions.push(session);
  return session;
}

// ---------------------------------------------------------------------------
// Verification history (Decision 045): finished sessions, newest first, and their events

export const ADMIN_NAME = 'Lanka Talent Bridge Recruitment (Demo) Admin';
/** The finished sessions the backend knows, newest first (tests add their own with historyItem()). */
export const historyItems: HistoryItem[] = [];
export const historyEvents = new Map<string, SessionEvent[]>();
let historyCount = 0;
/** A finished session; by the officer unless `by` is the admin. */
export function historyItem(changes: Partial<HistoryItem> & { by?: Staff } = {}): HistoryItem {
  historyCount += 1;
  const { by = OFFICER, ...rest } = changes;
  const id = `${String(historyCount).padStart(8, 'a')}-0000-4000-8000-${String(historyCount).padStart(12, '0')}`;
  const item: HistoryItem = {
    id,
    reference: id.slice(0, 8),
    state: 'verified',
    result: 'accepted',
    templateId: 'employment-verification',
    templateName: { en: 'Employment verification', si: 'රැකියා සත්‍යාපනය' },
    templateVersion: 1,
    credentialType: 'urn:univault:vct:EmploymentCredential:1',
    credentialTypeSource: 'presented',
    createdAt: '2026-12-01T04:29:14.000Z',
    completedAt: '2026-12-01T04:30:00.000Z',
    createdBy: { id: by.id, displayName: by.displayName },
    anomalyLabel: null,
    anomalyScore: null,
    anomalyThreshold: null,
    ...rest,
  };
  historyItems.push(item);
  return item;
}

// ---------------------------------------------------------------------------
// Flagged activity (Decision 089): suspicious events, their reviews, the summary

interface MockFlag {
  item: FlaggedItem;
  /** Whose session it is; null = an organisation-level event (administrators only). */
  by: Staff | null;
}
export const flaggedItems: MockFlag[] = [];
let flaggedCount = 0;
/** What the flagged endpoints do instead of answering (tests of the error states). */
export const flaggedFailures = {
  list: false,
  summary: false,
  review: null as number | null,
  /** A later page waits this long (the "Loading…" state of Load more). */
  laterPageDelayMs: 0,
};
/** A flag, newest first by insertion order; by the officer's session unless `by` says otherwise. */
export function flaggedItem(
  changes: Partial<FlaggedItem> & { by?: Staff | null } = {},
): FlaggedItem {
  flaggedCount += 1;
  const { by = OFFICER, ...rest } = changes;
  const id = `f1a90000-0000-4000-8000-${String(flaggedCount).padStart(12, '0')}`;
  const sessionId =
    by === null ? null : `5e550000-0000-4000-8000-${String(flaggedCount).padStart(12, '0')}`;
  const item: FlaggedItem = {
    id,
    occurredAt: '2026-12-01T16:40:00.000Z',
    type: 'session_created',
    sessionId,
    reference: sessionId?.slice(0, 8) ?? null,
    templateId: by === null ? null : 'employment-verification',
    templateName: by === null ? null : { en: 'Employment verification', si: 'රැකියා සත්‍යාපනය' },
    templateVersion: by === null ? null : 1,
    credentialType: null,
    score: 0.8123,
    threshold: 0.6421,
    modelVersion: 'iforest-v1',
    reasons: ['org_sessions_1h', 'hour_of_day', 'credential_verifications_1h'],
    scoredAt: '2026-12-01T16:40:02.000Z',
    review: { state: 'new', category: null, reviewedBy: null, reviewedAt: null, count: 0 },
    ...rest,
  };
  flaggedItems.unshift({ item, by });
  return item;
}
const REVIEW_CATEGORIES: Record<string, readonly string[]> = {
  legitimate: ['known_busy_period', 'staff_testing', 'system_issue', 'other'],
  concern: ['suspected_misuse', 'system_issue', 'other'],
};
const flagsOf = (staff: { role: string; id: string }) =>
  flaggedItems.filter(
    ({ by }) => staff.role === 'verifier_admin' || (by !== null && by.id === staff.id),
  );
const historyStatusOf = (item: HistoryItem) => ({
  id: item.id,
  state: item.state,
  version: 4,
  templateId: item.templateId,
  templateName: item.templateName,
  createdAt: item.createdAt,
  expiresAt: '2026-12-01T04:34:14.000Z',
  serverTime: at(),
  requestRetrievedAt: item.createdAt,
  responseReceivedAt: ['verified', 'rejected'].includes(item.state) ? item.completedAt : null,
  completedAt: item.completedAt,
  outcome: ['verified', 'rejected', 'declined'].includes(item.state)
    ? { result: item.state, reasonCode: null }
    : null,
});
/** The page size the backend uses unless asked otherwise. */
const HISTORY_LIMIT = 25;

const CHECKS = [
  'issuer_signature',
  'credential_integrity',
  'holder_binding',
  'revocation_status',
  'policy',
] as const;
const SUBS: Record<(typeof CHECKS)[number], string[]> = {
  issuer_signature: ['algorithm', 'issuer', 'issuer_key', 'signature'],
  credential_integrity: ['format', 'type', 'disclosures', 'vct', 'validity_period'],
  holder_binding: [
    'key_binding',
    'holder_key',
    'key_binding_header',
    'key_binding_signature',
    'key_binding_claims',
    'sd_hash',
    'audience',
    'nonce',
    'freshness',
    'holder_key_active', // the backend's own sub-check (Decision 086)
  ],
  revocation_status: ['status'],
  policy: [
    'presentations',
    'credential_type',
    'accepted_issuer',
    'required_claims',
    'no_extra_claims',
    'claim_values',
  ],
};
export type MockCheckStatus = 'passed' | 'failed' | 'not_checked';
/** A check with its sub-checks: all passed, or failed at `sub` with `reason` (the rest not checked). */
export function mockCheck(
  id: (typeof CHECKS)[number],
  status: MockCheckStatus = 'passed',
  reason: string | null = null,
) {
  let failedYet = false;
  return {
    id,
    status,
    reasonCode: status === 'failed' ? reason : null,
    subChecks: SUBS[id].map((sub, index) => {
      if (status === 'passed') return { id: sub, status: 'passed', reasonCode: null };
      if (status === 'not_checked' || failedYet)
        return { id: sub, status: 'not_checked', reasonCode: null };
      if (index === 0) {
        failedYet = true;
        return { id: sub, status: 'failed', reasonCode: reason };
      }
      return { id: sub, status: 'passed', reasonCode: null };
    }),
  };
}
/** Synthetic claims of the result tests (invented; never a real person). */
export const RESULT_CLAIMS = {
  full_name: 'Sanduni Example',
  employee_id: 'EMP-TEST-0042',
  designation: 'Test Engineer',
};
/** GET /verifier/sessions/:id/result: an accepted Employment verification unless changed. */
export function resultBody(id: string, changes: Record<string, unknown> = {}) {
  return {
    sessionId: id,
    outcome: 'accepted',
    reasonCode: null,
    checks: CHECKS.map((c) => mockCheck(c)),
    credentialType: 'urn:univault:vct:EmploymentCredential:1',
    issuer: { id: 'employer-a', name: 'Serendib Trading (Demo)', verified: true },
    template: {
      id: 'employment-verification',
      version: 1,
      name: { en: 'Employment verification', si: 'රැකියා සත්‍යාපනය' },
      claims: [
        { name: 'full_name', label: { en: 'Full name', si: 'සම්පූර්ණ නම' }, required: true },
        { name: 'employee_id', label: { en: 'Employee ID', si: 'සේවක අංකය' }, required: true },
        { name: 'designation', label: { en: 'Designation', si: 'තනතුර' }, required: true },
        { name: 'nationality', label: { en: 'Nationality', si: 'ජාතිකත්වය' }, required: false },
      ],
    },
    disclosedClaims: { ...RESULT_CLAIMS },
    disclosuresExpired: false,
    disclosuresUnavailable: false,
    verifiedAt: '2026-12-03T04:30:00.000Z',
    retentionExpiresAt: '2026-12-04T04:30:00.000Z',
    // Decision 061: the status evidence at the time of verification
    status: {
      result: 'active',
      source: 'live',
      checkedAt: '2026-12-03T04:30:00.000Z',
      ageSeconds: 0,
      maxAgeSeconds: 300,
    },
    ...changes,
  };
}
/** A rejected result (no claims): `check` failed with `reason`, the later checks not checked. */
export function rejectedBody(id: string, check: (typeof CHECKS)[number], reason: string) {
  const at = CHECKS.indexOf(check);
  return resultBody(id, {
    outcome: 'rejected',
    reasonCode: reason,
    checks: CHECKS.map((c, i) =>
      i < at
        ? mockCheck(c)
        : i === at
          ? mockCheck(c, 'failed', reason)
          : mockCheck(c, 'not_checked'),
    ),
    disclosedClaims: null,
    retentionExpiresAt: null,
  });
}
/** Answers of the result endpoint by session id (else: a default for a checked session, 409 or 404). */
export const results = new Map<string, { status: number; body: unknown }>();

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
    const staff = sessionOf(request) as { portal: string; displayName?: string } | undefined;
    if (staff?.portal !== 'verifier') return invalidToken();
    const { templateId } = (await request.json()) as { templateId: string };
    const n = sessions.length + 1;
    const clientId = encodeURIComponent(
      'verifier_attestation:https://u.example/api/v1/verifiers/agency-a',
    );
    const requestUri = encodeURIComponent(
      `https://u.example/api/v1/verifications/${String(n).repeat(43)}/request`,
    );
    const session = addSession({
      templateId,
      createdBy: staff.displayName ?? OFFICER_NAME,
      qrContent: `openid4vp://?client_id=${clientId}&request_uri=${requestUri}`,
    });
    return HttpResponse.json(
      {
        sessionId: session.sessionId,
        templateId,
        templateVersion: 1,
        status: 'pending',
        version: 1,
        createdAt: session.createdAt,
        expiresAt: session.expiresAt,
        requestRetrievedAt: null,
        responseReceivedAt: null,
        completedAt: null,
        serverTime: at(),
        qrContent: session.qrContent,
      },
      { status: 201 },
    );
  }),
  http.get(`${API}/verifier/sessions`, async ({ request }) => {
    await record(request);
    if (sessionOf(request)?.portal !== 'verifier') return invalidToken();
    const filter = new URL(request.url).searchParams.get('status') ?? 'active';
    sessions.forEach(expireIfOver);
    const since = serverNow() - 24 * 3600_000;
    const list = sessions
      .filter((x) =>
        filter === 'active'
          ? ACTIVE.includes(x.state)
          : !ACTIVE.includes(x.state) && Date.parse(x.completedAt!) >= since,
      )
      .reverse()
      .map(listItemOf);
    return HttpResponse.json({ sessions: list, serverTime: at() });
  }),
  http.get(`${API}/verifier/sessions/history`, async ({ request }) => {
    await record(request);
    const staff = sessionOf(request) as { role: string; portal: string; id: string } | undefined;
    if (staff?.portal !== 'verifier') return invalidToken();
    const query = new URL(request.url).searchParams;
    const results = query.get('result')?.split(',');
    const reference = query.get('reference');
    const template = query.get('templateId');
    const anomaly = query.get('anomaly');
    const createdBy = staff.role === 'verifier_admin' ? query.get('createdBy') : staff.id;
    const visible = historyItems.filter(
      (item) =>
        (!createdBy || item.createdBy.id === createdBy) &&
        (!results || results.includes(item.result)) &&
        (!reference || item.reference.startsWith(reference)) &&
        (!template || item.templateId === template) &&
        (!anomaly || item.anomalyLabel === anomaly),
    );
    // Decision 089: highest score first, unscored last (the backend breaks ties by id)
    if (query.get('sort') === 'anomaly_score')
      visible.sort((a, b) => (b.anomalyScore ?? -1) - (a.anomalyScore ?? -1));
    const start = Number(query.get('cursor') ?? 0);
    const limit = Number(query.get('limit') ?? HISTORY_LIMIT);
    const end = start + limit;
    return HttpResponse.json({
      items: visible.slice(start, end),
      nextCursor: end < visible.length ? String(end) : null,
      serverTime: at(),
    });
  }),
  http.get(`${API}/verifier/flagged-events`, async ({ request }) => {
    await record(request);
    const staff = sessionOf(request) as { role: string; portal: string; id: string } | undefined;
    if (staff?.portal !== 'verifier') return invalidToken();
    if (flaggedFailures.list)
      return HttpResponse.json(errorBody('INTERNAL_ERROR', 'Something went wrong'), {
        status: 500,
      });
    const query = new URL(request.url).searchParams;
    const types = query.get('type')?.split(',');
    const review = query.get('review');
    const from = query.get('from');
    const to = query.get('to');
    const visible = flagsOf(staff)
      .map(({ item }) => item)
      .filter(
        (item) =>
          (!types || types.includes(item.type)) &&
          (!review || item.review.state === review) &&
          (!from || Date.parse(item.occurredAt) >= Date.parse(from)) &&
          (!to || Date.parse(item.occurredAt) <= Date.parse(to)),
      );
    const start = Number(query.get('cursor') ?? 0);
    const end = start + Number(query.get('limit') ?? 25);
    if (start > 0 && flaggedFailures.laterPageDelayMs > 0)
      await new Promise((resolve) => setTimeout(resolve, flaggedFailures.laterPageDelayMs));
    return HttpResponse.json({
      items: visible.slice(start, end),
      nextCursor: end < visible.length ? String(end) : null,
      serverTime: at(),
    });
  }),
  http.get(`${API}/verifier/flagged-events/summary`, async ({ request }) => {
    await record(request);
    const staff = sessionOf(request) as { role: string; portal: string; id: string } | undefined;
    if (staff?.portal !== 'verifier') return invalidToken();
    if (flaggedFailures.summary)
      return HttpResponse.json(errorBody('INTERNAL_ERROR', 'Something went wrong'), {
        status: 500,
      });
    return HttpResponse.json({
      newCount: flagsOf(staff).filter(({ item }) => item.review.state === 'new').length,
    });
  }),
  http.post(`${API}/verifier/flagged-events/:id/review`, async ({ request, params }) => {
    await record(request);
    const staff = sessionOf(request) as { role: string; portal: string; id: string } | undefined;
    if (staff?.portal !== 'verifier') return invalidToken();
    if (flaggedFailures.review !== null)
      return HttpResponse.json(errorBody('FAILED', 'Refused'), {
        status: flaggedFailures.review,
      });
    const flag = flagsOf(staff).find(({ item }) => item.id === params.id);
    if (!flag)
      return HttpResponse.json(errorBody('FLAGGED_EVENT_NOT_FOUND', 'Flagged event not found'), {
        status: 404,
      });
    const body = (await request.json()) as { decision: string; category: string };
    if (!REVIEW_CATEGORIES[body.decision]?.includes(body.category))
      return HttpResponse.json(errorBody('VALIDATION_ERROR', 'Invalid'), { status: 400 });
    const reviewer = [ADMIN, OFFICER].find((s) => s.id === staff.id)!;
    flag.item = {
      ...flag.item,
      review: {
        state: body.decision === 'legitimate' ? 'reviewed_legitimate' : 'reviewed_concern',
        category: body.category as FlaggedItem['review']['category'],
        reviewedBy: reviewer.displayName,
        reviewedAt: at(),
        count: flag.item.review.count + 1,
      },
    };
    return HttpResponse.json(flag.item);
  }),
  http.get(`${API}/verifier/sessions/:id/events`, async ({ request, params }) => {
    await record(request);
    if (sessionOf(request)?.portal !== 'verifier') return invalidToken();
    const events = historyEvents.get(params.id as string);
    if (!events)
      return HttpResponse.json(
        errorBody('VERIFICATION_SESSION_NOT_FOUND', 'Verification session not found'),
        { status: 404 },
      );
    return HttpResponse.json({ items: events });
  }),
  http.get(`${API}/verifier/sessions/:id/result`, async ({ request, params }) => {
    await record(request);
    if (sessionOf(request)?.portal !== 'verifier') return invalidToken();
    const id = params.id as string;
    const set = results.get(id);
    if (set) return HttpResponse.json(set.body as object, { status: set.status });
    const state =
      historyItems.find((x) => x.id === id)?.state ??
      sessions.find((x) => x.sessionId === id)?.state;
    if (state === 'verified') return HttpResponse.json(resultBody(id));
    if (state === 'rejected')
      return HttpResponse.json(rejectedBody(id, 'revocation_status', 'credential_revoked'));
    if (state)
      return HttpResponse.json(
        errorBody('VERIFICATION_RESULT_NOT_AVAILABLE', 'This verification has no result yet', {
          status: state,
        }),
        { status: 409 },
      );
    return HttpResponse.json(
      errorBody('VERIFICATION_SESSION_NOT_FOUND', 'Verification session not found'),
      { status: 404 },
    );
  }),
  http.get(`${API}/verifier/sessions/:id/status`, async ({ request, params }) => {
    await record(request);
    if (sessionOf(request)?.portal !== 'verifier') return invalidToken();
    const finished = historyItems.find((x) => x.id === params.id);
    if (finished) return HttpResponse.json(historyStatusOf(finished));
    const session = sessions.find((x) => x.sessionId === params.id);
    if (!session)
      return HttpResponse.json(
        errorBody('VERIFICATION_SESSION_NOT_FOUND', 'Verification session not found'),
        { status: 404 },
      );
    expireIfOver(session);
    const since = new URL(request.url).searchParams.get('sinceVersion');
    if (since !== null && Number(since) === session.version)
      return new HttpResponse(null, { status: 204 });
    return HttpResponse.json(statusOf(session));
  }),
  http.post(`${API}/verifier/sessions/:id/cancel`, async ({ request, params }) => {
    await record(request);
    const session = sessions.find((x) => x.sessionId === params.id)!;
    expireIfOver(session);
    if (!ACTIVE.includes(session.state))
      return HttpResponse.json(
        errorBody('VERIFICATION_SESSION_NOT_ACTIVE', 'x', { status: session.state }),
        { status: 409 },
      );
    moveSession(sessions.indexOf(session), 'cancelled');
    return HttpResponse.json({ sessionId: session.sessionId, status: 'cancelled' });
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
  historyItems.length = 0;
  historyEvents.clear();
  results.clear();
  historyCount = 0;
  flaggedItems.length = 0;
  flaggedCount = 0;
  flaggedFailures.list = false;
  flaggedFailures.summary = false;
  flaggedFailures.review = null;
  flaggedFailures.laterPageDelayMs = 0;
  serverOffsetMs = 0;
  keys = [key(KID, 'active')];
}
