/**
 * The current statuses of credentials, asked from their issuer (docs/api/status-api.md, Decision 033).
 * One issuer per call: an issuer only ever learns about its own credentials. The answer is a JWS of the
 * issuer and is believed only if every check here passes; a problem is a StatusError, never a status.
 *
 * Nothing here logs or stores; no error quotes an address, an id or an answer. Only
 * src/credentials/refresh-statuses.ts calls it.
 */
import { bytesToBase64Url, verifyJwt, type IssuerPublicJwk } from '@univault/crypto-core';
import { z } from 'zod';
import { privateHttpOffersAllowed } from '../config/app-info';
import { BACKEND_STATUSES, CLOCK_TOLERANCE_MS } from '../credentials/status';
import { secureRandomBytes } from '../lib/crypto-setup';
import { loadIssuerKeys, loadStatusEndpoint, type FetchOptions } from '../offers/issuer-metadata';
import { safeFetch } from '../offers/safe-fetch';

/** The issuer's limit per request. */
export const MAX_IDS_PER_REQUEST = 50;
/** 128 bits of the wallet's CSPRNG per request. */
const NONCE_BYTES = 16;
/**
 * How far the two clocks may be apart. Generous, because the nonce proves that the answer was made for this
 * request; the clock only bounds how wrong `serverTime` can be.
 */
export const STATUS_CLOCK_TOLERANCE_SECONDS = CLOCK_TOLERANCE_MS / 1000;
/** `typ` of the answer: an issuer signs credentials with the same key, and those are no answer. */
export const STATUS_RESPONSE_TYP = 'univault-status+jwt';

export type StatusProblem =
  /** No ids, a malformed or a repeated one: a mistake of the caller, nothing was sent. */
  | 'invalid-ids'
  /** No usable answer (offline, timeout, a proxy's error page). Worth another try later. */
  | 'network'
  /** 429. Worth another try later. */
  | 'rate-limited'
  /** 503: the issuer cannot sign at the moment. Worth another try later. */
  | 'unavailable'
  /** The issuer's address or metadata cannot be used, or it has no status endpoint. */
  | 'unsupported'
  /** Any other HTTP status. */
  | 'refused'
  /** Larger than an answer can be. */
  | 'too-large'
  /** Not a status answer: not a JWS, another `typ` or algorithm, or members missing. */
  | 'malformed'
  /** Signed with a key that the issuer does not publish. */
  | 'unknown-key'
  | 'bad-signature'
  /** The answer is another issuer's. */
  | 'wrong-issuer'
  /** Not made for this request: a replayed answer, or one without the nonce. */
  | 'wrong-nonce'
  /** By its `iat`, more than 10 minutes in the future: one of the clocks is wrong. */
  | 'from-future'
  /** `iat` or `exp` more than 10 minutes ago: one of the clocks is wrong. */
  | 'expired'
  /** An id that was asked for is not in the answer. */
  | 'missing-ids'
  /** An id that was not asked for, or one twice. */
  | 'unexpected-ids';

const MESSAGE = 'The credential statuses could not be checked';

/** Fixed message and no cause: an error may be logged. */
export class StatusError extends Error {
  constructor(readonly problem: StatusProblem) {
    super(MESSAGE);
    this.name = 'StatusError';
  }
}

/** The backend's statuses; `unknown`: the issuer has no such credential, or never issued it. */
export const ISSUER_STATUSES = [...BACKEND_STATUSES, 'unknown'] as const;
export type IssuerStatus = (typeof ISSUER_STATUSES)[number];

export interface FetchedStatuses {
  /** When the issuer made the (oldest) answer, by its clock. ISO 8601. */
  serverTime: string;
  /** One per id, in the order asked for. */
  statuses: { credentialId: string; status: IssuerStatus }[];
}

export interface StatusOptions {
  /** Ends the request (the wallet was locked): then `network`. */
  signal?: AbortSignal | undefined;
  /** The phone's clock, ms since 1970. */
  now?: () => number;
}

const uuid = z.uuid();
/** An id that an issuer can be asked about (the samples of Diagnostics have others). */
export const isCredentialId = (id: string): boolean => uuid.safeParse(id).success;

const answerSchema = z.object({
  iss: z.string(),
  iat: z.number().int().positive().max(1e11),
  exp: z.number().int().positive().max(1e11),
  nonce: z.unknown().optional(), // a missing one is a wrong one
  statuses: z
    .array(z.object({ credentialId: z.string(), status: z.enum(ISSUER_STATUSES) }))
    .max(MAX_IDS_PER_REQUEST),
});

/**
 * Asks the issuer for the statuses of these credentials of it, 50 at a time. All or nothing: the first
 * problem ends it with a StatusError (or with SecureRandomUnavailableError: then no status is asked for).
 */
export async function fetchStatuses(
  issuerIdentifier: string,
  ids: readonly string[],
  { signal, now = Date.now }: StatusOptions = {},
): Promise<FetchedStatuses> {
  const different = new Set(ids.map((id) => id.toLowerCase()));
  if (ids.length === 0 || different.size !== ids.length) throw new StatusError('invalid-ids');
  if (!ids.every(isCredentialId)) throw new StatusError('invalid-ids');

  const options: FetchOptions = { allowPrivateHttp: privateHttpOffersAllowed(), signal };
  const found = await loadStatusEndpoint(issuerIdentifier, options);
  if (!found.ok) throw new StatusError(found.reason);
  // from jwt-vc-issuer, the same keys that verify the issuer's credentials; read anew every time
  const loaded = await loadIssuerKeys({ credentialIssuer: issuerIdentifier }, options);
  if (!loaded.ok) throw new StatusError(loaded.reason);

  const statuses: FetchedStatuses['statuses'] = [];
  let oldest = Infinity;
  for (let start = 0; start < ids.length; start += MAX_IDS_PER_REQUEST) {
    const chunk = ids.slice(start, start + MAX_IDS_PER_REQUEST);
    // a new one for every request; it exists only here, until its answer was checked
    const nonce = bytesToBase64Url(secureRandomBytes(NONCE_BYTES));
    const token = await request(found.endpoint, chunk, nonce, options);
    const answer = verify(token, loaded.keys, issuerIdentifier, nonce, now());
    oldest = Math.min(oldest, answer.iat);
    statuses.push(...matched(chunk, answer.statuses));
  }
  return { serverTime: new Date(oldest * 1000).toISOString(), statuses };
}

async function request(
  endpoint: string,
  credentialIds: readonly string[],
  nonce: string,
  options: FetchOptions,
): Promise<string> {
  const response = await safeFetch(endpoint, {
    ...options,
    method: 'POST',
    accept: 'jwt',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ nonce, credentialIds }),
  });
  if (!response.ok) {
    throw new StatusError(response.reason === 'too-large' ? 'too-large' : 'network');
  }
  if (response.status === 429) throw new StatusError('rate-limited');
  if (response.status === 503) throw new StatusError('unavailable');
  if (response.status !== 200) throw new StatusError('refused');
  return response.text;
}

/** Signature, type, issuer, nonce and time. */
function verify(
  token: string,
  keys: readonly IssuerPublicJwk[],
  issuerIdentifier: string,
  nonce: string,
  now: number,
): z.infer<typeof answerSchema> {
  const verified = verifyJwt(token, keys, STATUS_RESPONSE_TYP);
  if (!verified.valid) {
    if (verified.error === 'KEY_ID_MISMATCH') throw new StatusError('unknown-key');
    throw new StatusError(verified.error === 'INVALID_SIGNATURE' ? 'bad-signature' : 'malformed');
  }
  const parsed = answerSchema.safeParse(verified.payload);
  if (!parsed.success) throw new StatusError('malformed');
  const { iss, iat, exp } = parsed.data;
  if (iss !== issuerIdentifier) throw new StatusError('wrong-issuer');
  if (parsed.data.nonce !== nonce) throw new StatusError('wrong-nonce');
  const seconds = now / 1000;
  if (iat > seconds + STATUS_CLOCK_TOLERANCE_SECONDS) throw new StatusError('from-future');
  const earliest = seconds - STATUS_CLOCK_TOLERANCE_SECONDS;
  if (iat < earliest || exp < earliest) throw new StatusError('expired');
  return parsed.data;
}

/** Exactly the ids that were asked for, each once; in that order. */
function matched(
  asked: readonly string[],
  answered: FetchedStatuses['statuses'],
): FetchedStatuses['statuses'] {
  const byId = new Map(answered.map((entry) => [entry.credentialId, entry]));
  const known = new Set(asked);
  if (byId.size !== answered.length || answered.some((entry) => !known.has(entry.credentialId)))
    throw new StatusError('unexpected-ids');
  return asked.map((credentialId) => {
    const entry = byId.get(credentialId);
    if (!entry) throw new StatusError('missing-ids');
    return { credentialId, status: entry.status };
  });
}
