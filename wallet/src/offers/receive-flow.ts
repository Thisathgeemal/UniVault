/**
 * THE RECEIVE FLOW (OpenID4VCI 1.0, pre-authorised code; docs/frontend/mobile-wallet.md):
 *
 *   startReceiving(offer)  → metadata → 'review'
 *   acceptOffer()          → key → token → nonce → proof → credential → verify → vault → 'success'
 *   endReceiving()         Decline, or the screen was left
 *   abortReceiving()       the wallet was locked
 *   redeemOffer(offer)     the same steps for ONE offer without the screen's state: a recovery's restore (Decision 091)
 *
 * - The offer's code, the access token, the nonces and the proofs are in memory only, in one session,
 *   and are dropped when it ends (success, error, decline, lock). The state for the screen holds none of
 *   them. Nothing is logged; errors are a reason code.
 * - Nothing is stored unless verifyReceivedCredential() accepted it.
 * - ONE KEY (Decision 031): the key made for the credential signs the DPoP proofs (RFC 9449, src/offers/dpop.ts)
 *   of the token and credential requests and the key proof, and is the key in the credential.
 * - The key made for the credential is deleted on every failure. It is kept only with a saved credential.
 * - The caller asks the holder first: authenticate() before acceptOffer().
 */
import { privateHttpOffersAllowed } from '../config/app-info';
import { delay, PROCESSING_MIN_MS } from '../lib/timing';
import { labelsToStore } from '../credentials/claim-labels';
import type { CredentialTypeKey } from '../credentials/types';
import {
  createKey,
  deleteKey,
  getPublicJwk,
  signJwt,
  type HolderPublicJwk,
} from '../security/keys';
import { VaultLockedError } from '../vault/errors';
import { put } from '../vault/vault';
import {
  loadIssuerKeys,
  loadIssuerPlan,
  localised,
  type FetchOptions,
  type IssuerPlan,
} from './issuer-metadata';
import { createDpopSession, type DpopSession } from './dpop';
import { PRE_AUTHORIZED_GRANT, type CredentialOffer } from './parse-offer';
import { safeFetch, type SafeResponse } from './safe-fetch';
import { verifyReceivedCredential, type VerifiedCredential } from './verify-credential';

/** Before the one repetition of a credential request whose answer was lost. */
export const LOST_RETRY_DELAY_MS = 1000;

/** A credential with an embedded portrait (40 KB, base64 twice) fits. */
export const MAX_CREDENTIAL_BYTES = 256 * 1024;

export type ReceiveProblem =
  /** The code is expired, used or cancelled. */
  | 'used'
  /** The organisation could not be reached and the code was not used. */
  | 'network'
  /** The connection was lost after the code was used: the credential may have been issued. */
  | 'lost'
  /** The organisation refused. */
  | 'failed'
  /** It arrived, but could not be verified. */
  | 'unverified'
  /** It was verified, but could not be stored. */
  | 'not-saved'
  /** This wallet cannot use the offer. */
  | 'unsupported'
  /** The wallet was locked meanwhile. */
  | 'interrupted';

/** Decrypted values: dropped with the state on every lock and when the screen is left. */
export interface ReceivedCredential extends VerifiedCredential {
  vaultId: string;
  type: CredentialTypeKey;
}

export type ReceiveState =
  | { step: 'none' }
  | { step: 'loading' }
  | { step: 'review'; plan: IssuerPlan }
  | { step: 'working' }
  | { step: 'success'; plan: IssuerPlan; received: ReceivedCredential }
  | { step: 'error'; reason: ReceiveProblem; canRetry: boolean };

interface Session {
  /** null once the code was used, or cannot be used any more. */
  offer: CredentialOffer | null;
  plan: IssuerPlan | null;
  controller: AbortController;
}

const NONE: ReceiveState = { step: 'none' };

let session: Session | null = null;
let state: ReceiveState = NONE;
const listeners = new Set<() => void>();

function setState(next: ReceiveState): void {
  state = next;
  for (const listener of [...listeners]) listener();
}

/** For useSyncExternalStore. */
export const getReceiveState = (): ReceiveState => state;
export function subscribeReceive(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Stops what runs and forgets the session's secrets. */
function close(): void {
  if (session) session.offer = null;
  session?.controller.abort();
  session = null;
}

/** Decline, or the screen was left: everything is forgotten. */
export function endReceiving(): void {
  close();
  if (state !== NONE) setState(NONE);
}

/** On every lock. A credential that was being added is not; the holder is told after the unlock. */
export function abortReceiving(): void {
  const working = state.step === 'working';
  endReceiving();
  if (working) setState({ step: 'error', reason: 'interrupted', canRetry: false });
}

const optionsOf = (current: Session): FetchOptions => ({
  allowPrivateHttp: privateHttpOffersAllowed(),
  signal: current.controller.signal,
});

function fail(current: Session, reason: ReceiveProblem, canRetry = false): void {
  if (session !== current) return; // ended meanwhile
  if (!canRetry) close();
  setState({ step: 'error', reason, canRetry });
}

/** Starts with an offer (from takePendingOffer()): reads the issuer's metadata for the review. */
export function startReceiving(offer: CredentialOffer): void {
  close();
  session = { offer, plan: null, controller: new AbortController() };
  void loadPlan(session);
}

async function loadPlan(current: Session): Promise<void> {
  setState({ step: 'loading' });
  const result = await loadIssuerPlan(current.offer!, optionsOf(current));
  if (session !== current) return;
  if (!result.ok) {
    fail(current, result.reason, result.reason === 'network');
    return;
  }
  current.plan = result.plan;
  setState({ step: 'review', plan: result.plan });
}

/** After 'network': reads the metadata again, or goes on from the token step (the code is unused). */
export function retryReceiving(): void {
  if (!session || state.step !== 'error' || !state.canRetry) return;
  if (session.plan) void add(session, session.plan);
  else void loadPlan(session);
}

/** The holder accepted and authenticate() succeeded. */
export function acceptOffer(): void {
  if (!session?.plan || state.step !== 'review') return;
  void add(session, session.plan);
}

// ---------------------------------------------------------------------------------------------

/** Why adding stopped; no message, no cause (either could quote a secret). */
class Stop extends Error {
  constructor(
    readonly reason: ReceiveProblem,
    readonly canRetry = false,
  ) {
    super(reason);
  }
}

async function add(current: Session, plan: IssuerPlan): Promise<void> {
  setState({ step: 'working' });
  const shown = delay(PROCESSING_MIN_MS); // the progress screen never flickers
  let next: () => void;
  try {
    const received = await receive(current, plan);
    next = () => {
      const wasInterrupted = state.step === 'error' && state.reason === 'interrupted';
      if (session === current) {
        close();
        setState({ step: 'success', plan, received });
      } else if (!session && wasInterrupted) {
        setState(NONE); // locked in the instant of saving: it is in the list, so nothing was lost
      }
    };
  } catch (error) {
    const stop = error instanceof Stop ? error : new Stop('failed');
    next = () => fail(current, stop.reason, stop.canRetry);
  }
  if (session === current) await shown;
  next();
}

/** Runs the protocol. Rejects with Stop; the new key is gone then. */
async function receive(
  current: Session,
  plan: IssuerPlan,
  running: () => boolean = () => session === current,
): Promise<ReceivedCredential> {
  const assertRunning = () => {
    if (!running()) throw new Stop('interrupted');
  };
  const options = optionsOf(current);
  let kid: string | null = null;
  try {
    // before the code is used: a credential that cannot be checked is not asked for
    const issuerKeys = await loadIssuerKeys(plan, options);
    assertRunning();
    if (!issuerKeys.ok) throw new Stop(issuerKeys.reason, issuerKeys.reason === 'network');

    kid = (await createKey('credential')).kid;
    const holderKey = await getPublicJwk(kid);
    assertRunning();

    const dpop = createDpopSession(kid, holderKey);
    const token = await requestToken(current, plan, options, dpop);
    current.offer = null; // used
    assertRunning();

    const sdJwt = await requestCredential(plan, options, token, kid, holderKey, dpop);
    assertRunning();

    const verified = await verifyReceivedCredential(sdJwt, {
      issuer: plan.credentialIssuer,
      vct: plan.vct,
      keys: issuerKeys.keys,
      holderKey,
      now: Date.now() / 1000,
    });
    assertRunning();
    if (!verified) throw new Stop('unverified');

    const vaultId = await save(plan, sdJwt, kid, verified);
    kid = null; // it belongs to a stored credential now
    return { ...verified, vaultId, type: plan.type };
  } finally {
    if (kid !== null) await deleteKey(kid).catch(() => undefined); // else at a later start
  }
}

export type RedeemResult =
  | { ok: true; received: ReceivedCredential; plan: IssuerPlan }
  | { ok: false; reason: ReceiveProblem };

/**
 * Receives ONE offer with the normal steps (metadata, a NEW key, DPoP token, nonce, proof, credential, verification,
 * vault), outside the receive screen's state: a recovery's restore of several credentials (Decision 091). The caller
 * asked the holder first (authenticate()). `signal` stops it (a lock, leaving): the key is deleted then. Never throws.
 */
export async function redeemOffer(
  offer: CredentialOffer,
  signal: AbortSignal,
): Promise<RedeemResult> {
  const own: Session = { offer, plan: null, controller: new AbortController() };
  const stop = () => own.controller.abort();
  if (signal.aborted) stop();
  signal.addEventListener('abort', stop);
  try {
    const loaded = await loadIssuerPlan(offer, optionsOf(own));
    if (own.controller.signal.aborted) return { ok: false, reason: 'interrupted' };
    if (!loaded.ok) return { ok: false, reason: loaded.reason };
    own.plan = loaded.plan;
    const received = await receive(own, loaded.plan, () => !own.controller.signal.aborted);
    return { ok: true, received, plan: loaded.plan };
  } catch (error) {
    return { ok: false, reason: error instanceof Stop ? error.reason : 'failed' };
  } finally {
    own.offer = null;
    signal.removeEventListener('abort', stop);
  }
}

const ok = (response: SafeResponse): response is Extract<SafeResponse, { ok: true }> =>
  response.ok && response.status === 200;

/** The members of a JSON object; {} for anything else. */
function members(json: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(json);
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
const textOf = (value: unknown): string | null =>
  typeof value === 'string' && value.length > 0 && value.length <= 4096 ? value : null;
/** An access token is sent as a header: only the characters RFC 9449 section 7.1 allows. */
const isToken68 = (value: string | null): value is string =>
  value !== null && /^[A-Za-z0-9._~+/-]+=*$/.test(value);

interface AccessToken {
  value: string;
  /** ms since 1970; null if the issuer did not say. */
  expiresAt: number | null;
}

/** The pre-authorised code, with a DPoP proof, for an access token bound to its key (§6). */
async function requestToken(
  current: Session,
  plan: IssuerPlan,
  options: FetchOptions,
  dpop: DpopSession,
): Promise<AccessToken> {
  const asked = Date.now();
  const form = [
    ['grant_type', PRE_AUTHORIZED_GRANT],
    ['pre-authorized_code', current.offer!.preAuthorizedCode],
  ];
  // a use_dpop_nonce answer is repeated inside: the code is not used by it (RFC 9449 section 8)
  const response = await dpop.post('token', plan.tokenEndpoint, {
    ...options,
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.map((pair) => pair.map((part) => encodeURIComponent(part!)).join('=')).join('&'),
  });
  // no answer, or a server that is down: the code is most likely unused (else: invalid_grant next time)
  if (!response.ok) throw new Stop('network', true);
  if (response.status === 429 || response.status >= 500) throw new Stop('network', true);
  const answer = members(response.text);
  if (!ok(response)) throw new Stop(answer.error === 'invalid_grant' ? 'used' : 'failed');
  const token = textOf(answer.access_token);
  const type = String(answer.token_type).toLowerCase();
  // RFC 9449 section 5: another token type is not sender-constrained, so it is discarded
  if (!isToken68(token) || type !== 'dpop') throw new Stop('failed');
  const { expires_in: seconds } = answer;
  return { value: token, expiresAt: typeof seconds === 'number' ? asked + seconds * 1000 : null };
}

/** Waits, but not longer than the session: a lock ends it at once, so that the key is deleted at once. */
const pause = (ms: number, signal: AbortSignal | undefined): Promise<void> =>
  Promise.race([
    delay(ms),
    new Promise<void>((resolve) => signal?.addEventListener('abort', () => resolve())),
  ]);

/** A fresh c_nonce (§7). The code is used by now: no connection here ends the attempt. */
async function requestNonce(
  plan: IssuerPlan,
  options: FetchOptions,
  dpop: DpopSession,
): Promise<string> {
  // §7.1: not a protected resource, so without token and proof; §7.2: a DPoP nonce may come along
  const response = await safeFetch(plan.nonceEndpoint, { ...options, method: 'POST' });
  dpop.learn('credential', response);
  if (!response.ok) throw new Stop('lost');
  const nonce = ok(response) ? textOf(members(response.text).c_nonce) : null;
  if (nonce === null) throw new Stop('failed');
  return nonce;
}

/**
 * Nonce, key proof and credential request (§8) with the same key. Once more, with a fresh nonce and fresh
 * proofs, if the proof or nonce was refused; and once more if the answer was lost while the token is
 * valid: the issuer then delivers the same credential again (Decision 032).
 */
async function requestCredential(
  plan: IssuerPlan,
  options: FetchOptions,
  token: AccessToken,
  kid: string,
  { kty, crv, x, y }: HolderPublicJwk,
  dpop: DpopSession,
): Promise<string> {
  let refused = 0;
  let lost = 0;
  for (;;) {
    const nonce = await requestNonce(plan, options, dpop);
    // Appendix F.1: the key as `jwk` (so no kid), and no iss (anonymous access)
    const proof = await signJwt(
      kid,
      { typ: 'openid4vci-proof+jwt', jwk: { kty, crv, x, y } },
      { aud: plan.credentialIssuer, iat: Math.floor(Date.now() / 1000), nonce },
    );
    const response = await dpop.post(
      'credential',
      plan.credentialEndpoint,
      {
        ...options,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          credential_configuration_id: plan.configurationId,
          proofs: { jwt: [proof] },
        }),
        maxBytes: MAX_CREDENTIAL_BYTES,
      },
      token.value,
    );
    if (!response.ok) {
      lost += 1;
      const expired = token.expiresAt !== null && Date.now() >= token.expiresAt;
      const final = lost > 1 || expired || response.reason !== 'fetch-failed';
      if (final || options.signal?.aborted) throw new Stop('lost');
      await pause(LOST_RETRY_DELAY_MS, options.signal);
      if (options.signal?.aborted) throw new Stop('lost'); // locked or left meanwhile
      continue;
    }
    const answer = members(response.text);
    if (ok(response)) return readCredential(answer);
    const again = answer.error === 'invalid_proof' || answer.error === 'invalid_nonce';
    refused += 1;
    if (!again || refused > 1) throw new Stop('failed');
  }
}

/** `{ credentials: [{ credential: "<SD-JWT>" }] }` (§8.3); exactly one was asked for. */
function readCredential({ credentials }: Record<string, unknown>): string {
  const entries: unknown[] = Array.isArray(credentials) ? credentials : [];
  const entry = entries[0] as { credential?: unknown } | null | undefined;
  if (entries.length !== 1 || typeof entry?.credential !== 'string') throw new Stop('unverified');
  return entry.credential;
}

/** Stores a VERIFIED credential. */
async function save(
  plan: IssuerPlan,
  sdJwt: string,
  holderKid: string,
  verified: VerifiedCredential,
): Promise<string> {
  const now = new Date().toISOString();
  try {
    return await put(
      {
        sdJwt,
        holderKid,
        credentialId: verified.credentialId,
        credentialType: plan.type,
        issuer: {
          id: plan.credentialIssuer,
          name: verified.issuerName ?? (localised(plan.issuerDisplay, 'en') || plan.issuerHost),
        },
        holderDisplayName: verified.holderName ?? '–',
        issuedAt: verified.issuedAt,
        expiresAt: verified.expiresAt,
        receivedAt: now,
        claimLabels: labelsToStore(plan.claims),
      },
      { value: 'valid', checkedAt: now }, // the issuer has just signed it
    );
  } catch (error) {
    throw new Stop(error instanceof VaultLockedError ? 'interrupted' : 'not-saved');
  }
}
