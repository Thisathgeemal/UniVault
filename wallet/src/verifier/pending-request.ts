/**
 * The verification request the holder is looking at, with its nonce: IN MEMORY ONLY. Never in route params,
 * AsyncStorage, the vault, logs or errors (test/verification-request.test.tsx searches for it). Forgotten on every lock
 * (PendingOfferLock), when the screen is left and when it is declined; whatever is still running is aborted.
 * Decline also tells the verifier (`access_denied`, OpenID4VP 1.0 §8.5) in the background: see declineRequest().
 * Share (sharePendingRequest(), with the AuthProof of authenticateForShare()) takes the request out of here at once,
 * builds the presentation in memory, sends it and drops it.
 *
 * THE VERIFICATION HISTORY (Decision 090): every request the holder ACTED on gets one entry (src/history/entry.ts),
 * written here at the point where the attempt ends:
 *   shared     sharePendingRequest() once it was sent (accepted / not accepted / delivered / unconfirmed)
 *   declined   declineRequest() (Decline on the review or on the consent)
 *   not_sent   sharePendingRequest() when nothing left the phone (network, credential invalid, app locked, other, or
 *              a 4xx at once = request expired); or, when the holder leaves / locks after a Share that did not go
 *              through (noteShareStopped(): authorisation cancelled or failed, request expired, credential no longer
 *              valid), the last such reason; a lock while the authorisation is still open = app_locked
 * A request only looked at (Back, another tab or a lock before any Share or Decline) gets no entry. Several tries on
 * one request make ONE entry: the last outcome.
 */
import { decodeSdJwt } from '@univault/crypto-core';
import { displayStatus, USABLE_STATUSES } from '../credentials/status';
import { perfAbandon, perfFinish, perfMark, perfStart } from '../perf/perf-log';
import { checkAuthProof, endAuthProof, type AuthProof } from '../security/auth-proof';
import {
  isSafeText,
  type CredentialSnapshot,
  type NewHistoryEntry,
  type NotSentReason,
} from '../history/entry';
import { VaultLockedError } from '../vault/errors';
import * as vault from '../vault/vault';
import { optionalClaims } from './dcql';
import type { RequestLink } from './parse-request';
import {
  buildPresentation,
  claimsToShare,
  sendPresentation,
  vpTokenOf,
  type ShareOutcome,
} from './share';
import {
  loadVerificationRequest,
  sendDecline,
  type RequestCheck,
  type RequestProblem,
  type VerificationRequest,
} from './verification-request';

export type PendingRequest =
  | { phase: 'checking' }
  /** `check` is for the Details of development builds only. */
  | { phase: 'problem'; problem: RequestProblem; check: RequestCheck }
  | { phase: 'ready'; request: VerificationRequest };

/**
 * A request counts as expired this long before its end (counted from the fetch with its own lifetime): an answer sent
 * in the last seconds would reach the verifier after its session ended. Expired: Continue and Share are off and nothing
 * is sent, not even a Decline.
 */
export const REQUEST_EXPIRY_MARGIN_MS = 5_000;

let pending: PendingRequest | null = null;
/**
 * The holder's Share on the shown request did not go through yet (Decision 090): `open` = an authorisation is on screen
 * (a lock now = app_locked), `reason` = why the last Share stopped (recorded if the holder leaves or locks), with the
 * credentials chosen then. Reset with the request.
 */
let attempt: {
  open: boolean;
  reason: NotSentReason | null;
  credentials: CredentialSnapshot[] | null;
} | null = null;
let link: RequestLink | null = null;
let running: AbortController | null = null;
/** Counts every replacement or clearing of the request, so a share can tell whether it may put its request back. */
let epoch = 0;
const listeners = new Set<() => void>();

function set(next: PendingRequest | null): void {
  if (next === pending) return;
  pending = next;
  for (const listener of [...listeners]) listener();
}

/** Fetches and checks the request of a scanned code; a running one is dropped. */
export function startRequest(next: RequestLink): void {
  perfStart(); // NFR-07 P1 starts (dev builds, memory only; Decision 067)
  recordAbandoned('left');
  attempt = null;
  epoch += 1;
  running?.abort();
  const controller = new AbortController();
  running = controller;
  link = next;
  set({ phase: 'checking' });
  void loadVerificationRequest(next, { signal: controller.signal }).then((result) => {
    if (controller.signal.aborted) return; // left, declined or locked meanwhile
    set(
      result.ok
        ? { phase: 'ready', request: result.request }
        : { phase: 'problem', problem: result.problem, check: result.check },
    );
  });
}

/**
 * A request was scanned but the wallet has no platform to check it against (the classifier's wallet_not_configured):
 * the request screen says so, with the failed check for development builds. Nothing is fetched.
 */
export function showNotConfigured(): void {
  recordAbandoned('left');
  attempt = null;
  epoch += 1;
  running?.abort();
  running = null;
  link = null;
  set({ phase: 'problem', problem: 'not-configured', check: 'wallet-api-base-url' });
}

/** After a problem of the network. */
export function retryRequest(): void {
  if (link) startRequest(link);
}

export const getPendingRequest = (): PendingRequest | null => pending;

/**
 * Forgets the request (leaving its screen, a lock: `cause` 'lock', a new scan). A Share that did not go through is
 * recorded first as not sent (Decision 090): with the reason it stopped for, or app_locked for a lock while the
 * authorisation was open.
 */
export function clearPendingRequest(cause: 'left' | 'lock' = 'left'): void {
  recordAbandoned(cause);
  forget();
}

/** TESTS ONLY (test/setup.ts): forgets the request of an earlier test WITHOUT recording anything. */
export function resetPendingRequestForTests(): void {
  forget();
}

function forget(): void {
  epoch += 1;
  attempt = null;
  running?.abort();
  running = null;
  link = null;
  set(null);
}

/** The history entry of a Share that did not go through, when the request is forgotten. Never throws. */
function recordAbandoned(cause: 'left' | 'lock'): void {
  const request = pending?.phase === 'ready' ? pending.request : null;
  const stopped = attempt;
  attempt = null;
  if (!request || !stopped) return;
  const reason = cause === 'lock' && stopped.open ? 'app_locked' : stopped.reason;
  // Share tapped, then the screen left before the authorisation answered: as if it had been cancelled
  void record(request, {
    kind: 'not_sent',
    notSentReason: reason ?? 'auth_cancelled',
    credentials: stopped.credentials ?? requestedCredentials(request),
  });
}

/** Share was tapped on the consent: the holder's authorisation is on screen. */
export function noteShareStarted(credentials?: readonly CredentialSnapshot[]): void {
  if (pending?.phase !== 'ready') return;
  attempt = {
    open: true,
    reason: attempt?.reason ?? null,
    credentials: credentials ? [...credentials] : (attempt?.credentials ?? null),
  };
}

/**
 * Share stopped before anything was built (the authorisation was cancelled or failed, the request expired, a chosen
 * credential became invalid): nothing is recorded yet (the holder may try again); leaving or locking records it.
 */
export function noteShareStopped(
  reason: NotSentReason,
  credentials?: readonly CredentialSnapshot[],
): void {
  if (pending?.phase !== 'ready') return;
  attempt = {
    open: false,
    reason,
    credentials: credentials ? [...credentials] : (attempt?.credentials ?? null),
  };
}

/**
 * The verifier as the platform vouched for it now: the history's snapshot. Optional texts that fail the deny-list are
 * left out.
 */
function verifierOf(request: VerificationRequest): NewHistoryEntry['verifier'] {
  const { identity } = request;
  const optional = (text: string | null, digits = true) =>
    text !== null && isSafeText(text, { digits }) ? text : null;
  return {
    displayName: identity.displayName,
    displayNameSi: optional(identity.displayNameSi),
    legalName: optional(identity.legalName),
    domain: optional(identity.host, false),
    verifiedStatus: identity.isVerified ? 'verified' : 'unverified',
  };
}

/** The types asked for (the first of each query), when no credential was chosen. */
const requestedCredentials = (request: VerificationRequest): CredentialSnapshot[] =>
  request.queries.flatMap((query) =>
    query.types.slice(0, 1).map((type) => ({ type, issuerName: null, vaultId: null })),
  );

type EntryParts = Pick<NewHistoryEntry, 'kind' | 'notSentReason' | 'credentials'> &
  Partial<Pick<NewHistoryEntry, 'outcome' | 'sharedClaimNames' | 'withheldOptionalClaimNames'>>;

/**
 * Writes one history entry for the request (deferred by the vault while it is locked). Never throws: a refused entry
 * (the deny-list, a programming error) or a vault failure loses the entry, never the holder's flow.
 */
async function record(
  request: VerificationRequest,
  entry: EntryParts,
  now: () => number = Date.now,
): Promise<void> {
  try {
    await vault.recordActivity(
      {
        kind: entry.kind,
        outcome: entry.outcome ?? null,
        notSentReason: entry.notSentReason,
        verifier: verifierOf(request),
        template: request.purpose
          ? { id: request.purpose.templateId, version: request.purpose.version }
          : null,
        // an issuer name the deny-list would refuse is left out, not the whole entry
        credentials: entry.credentials.map(({ type, issuerName, vaultId }) => ({
          type,
          issuerName: issuerName !== null && isSafeText(issuerName) ? issuerName : null,
          vaultId,
        })),
        sharedClaimNames: entry.sharedClaimNames ?? [],
        withheldOptionalClaimNames: entry.withheldOptionalClaimNames ?? [],
        // the verifier portal's reference is the session id's start: the wallet only knows the request's handle
        sessionReference: null,
      },
      { now },
    );
  } catch {
    // refused or not writable: the entry is lost (nothing of it is logged)
  }
}

/**
 * Decline: the request is forgotten AT ONCE (the holder can leave), and the verifier is told `access_denied` with the
 * request's state in the background. A failure of the network changes nothing for the holder (the verifier's session
 * then expires). Without a request that was shown, nothing is sent. Resolves when the attempt is over (for tests).
 */
export function declineRequest({
  tellVerifier = true,
}: {
  /** false once the request expired: nothing is sent, it is only forgotten (and recorded). */
  tellVerifier?: boolean;
} = {}): Promise<boolean> {
  const declined = pending?.phase === 'ready' ? pending.request : null;
  perfAbandon();
  forget(); // a Share that stopped before is superseded by the Decline
  if (!declined) return Promise.resolve(false);
  void record(declined, {
    kind: 'declined',
    notSentReason: null,
    credentials: requestedCredentials(declined),
  });
  if (!tellVerifier) return Promise.resolve(false);
  const { responseUri, state } = declined;
  return sendDecline({ responseUri, state });
}

/** The credential the holder chose for one query of the request, and the optional claims turned on (default none). */
export interface ShareChoice {
  queryId: string;
  credentialId: string;
  /** Names of optional claims the holder turned on (Decision 047); required ones are always shared. */
  optional?: readonly string[];
}

/**
 * `mismatch`: the chosen claims are not one of the query's claim sets (cannot happen with the sets dcql.ts accepts):
 * nothing was built, signed or sent.
 */
export type ShareResult = ShareOutcome | 'mismatch';

/**
 * A chosen credential is no longer usable (revoked, replaced, expired or deleted since the consent showed it): nothing
 * was built, signed or sent, no History entry; the request is back in memory (unless it was forgotten meanwhile) and
 * the consent asks for another choice. `gone` = the vault ids of those credentials.
 */
export interface CredentialsGone {
  gone: readonly string[];
}

export interface ShareSummary {
  outcome: ShareResult;
  /** The verifier's names, for "Shared with …". */
  verifierName: string;
  verifierNameSi: string | null;
}

/** The history entry's outcome of a share that was sent (null: no answer came, it may not have arrived). */
const SENT = {
  accepted: 'accepted',
  rejected: 'not_accepted',
  shared: 'delivered_unknown',
  unknown: null,
} as const;

const wasSent = (outcome: ShareResult): outcome is keyof typeof SENT =>
  Object.hasOwn(SENT, outcome);

class Mismatch extends Error {}

/** Thrown inside sharePendingRequest(): a chosen credential cannot be shared any more. */
class Gone extends Error {
  constructor(readonly ids: readonly string[]) {
    super('credential no longer usable');
  }
}

/**
 * Shares the shown request: ONLY with the AuthProof that authenticateForShare() made for THIS request (Decision 048):
 * a proof for another nonce, expired or used is refused before anything happens (null; the request stays, nothing is
 * read, built or sent), and the proof is ended when the share ends, however it ends. The request leaves this module at
 * once (a second tap, a lock or leaving cannot send it twice). For each query, the chosen credential's required claims and the optional ones
 * the holder turned on are disclosed (claimsToShare()), nothing else. Every query's claims are checked against its claim
 * sets BEFORE anything is signed (`mismatch`: nothing built or sent); then the presentations are built and sent, then
 * dropped. The outcome is recorded in the History (the names of the claims actually shared only). `offline`: the phone has no connection at all, so nothing is sent.
 * The status of every chosen credential is checked again right before anything is signed (the live channel may have
 * revoked one while the holder was confirming): one that is no longer usable gives `CredentialsGone`.
 * Never throws.
 */
export async function sharePendingRequest(
  proof: AuthProof,
  choices: readonly ShareChoice[],
  { offline = false, now = Date.now }: { offline?: boolean; now?: () => number } = {},
): Promise<ShareSummary | CredentialsGone | null> {
  const request = pending?.phase === 'ready' ? pending.request : null;
  if (!request || checkAuthProof(proof, request.nonce, now()) !== null) {
    endAuthProof(proof);
    // too late (the proof expired, or was for another request): recorded if the holder leaves now
    if (request) noteShareStopped('request_expired');
    return null;
  }
  forget();
  const cleared = epoch;
  const { identity } = request;
  const used: CredentialSnapshot[] = [];
  const names: string[] = [];
  const withheld: string[] = [];
  let outcome: ShareResult;
  let gone: readonly string[] | null = null;
  let notSent: NotSentReason = 'other';
  try {
    // 1. what each query gets, all checked before anything is signed
    const planned = [];
    const missing: string[] = [];
    for (const query of request.queries) {
      const choice = choices.find((c) => c.queryId === query.id);
      if (!choice) throw new Error('no credential');
      const record = await vault.get(choice.credentialId);
      // deleted, or no longer valid: checked again here, just before signing
      if (!record || !USABLE_STATUSES.includes(displayStatus(record, now()))) {
        missing.push(choice.credentialId);
        continue;
      }
      const { payload, disclosures } = await decodeSdJwt(record.sdJwt);
      const claimNames = claimsToShare(
        query,
        {
          disclosed: new Set(disclosures.map(({ name }) => name)),
          visible: new Set(Object.keys(payload)),
        },
        new Set(choice.optional ?? []),
      );
      if (!claimNames) throw new Mismatch();
      planned.push({ query, record, claimNames, vaultId: choice.credentialId });
    }
    if (missing.length > 0) throw new Gone(missing);
    // 2. built, then sent
    const presentations = new Map<string, string>();
    perfMark('buildStart'); // NFR-07 P3
    for (const { query, record, claimNames, vaultId } of planned) {
      used.push({ type: record.credentialType, issuerName: record.issuer.name, vaultId });
      names.push(...claimNames);
      withheld.push(...optionalClaims(query).filter((name) => !claimNames.includes(name)));
      presentations.set(
        query.id,
        await buildPresentation({
          sdJwt: record.sdJwt,
          holderKid: record.holderKid,
          claimNames,
          clientId: request.clientId,
          nonce: request.nonce,
          now: now(),
          proof,
        }),
      );
    }
    perfMark('buildEnd');
    if (offline) {
      outcome = 'not-sent';
      notSent = 'network';
    } else {
      perfMark('postStart'); // NFR-07 P4: the POST until the verifier's answer is read
      outcome = await sendPresentation(request, vpTokenOf(presentations));
      perfMark('postEnd');
    }
  } catch (error) {
    if (error instanceof Gone) {
      // nothing built or sent (the proof is ended below); back on the consent unless a lock or leaving forgot it
      if (epoch === cleared) set({ phase: 'ready', request });
      gone = error.ids;
    }
    // a key, the vault or crypto-core refused: nothing left the phone (no message: it could quote)
    outcome = error instanceof Mismatch ? 'mismatch' : 'not-sent';
    if (error instanceof Mismatch) notSent = 'credential_invalid';
    else if (error instanceof VaultLockedError) notSent = 'app_locked';
    names.length = 0; // nothing was shared
    withheld.length = 0;
  } finally {
    endAuthProof(proof); // single use: nothing left of it for another share
    for (const choice of choices) vault.forget(choice.credentialId);
  }
  if (gone) {
    // the consent asks for another choice; leaving now records it (Decision 090)
    if (epoch === cleared) noteShareStopped('credential_invalid');
    return { gone };
  }
  // NFR-07 (dev builds, only if the log is on): durations, the template and the type, never anything of the request
  void perfFinish({
    outcome,
    templateId: request.purpose?.templateId ?? null,
    templateVersion: request.purpose?.version ?? null,
    credentialType: used[0]?.type ?? null,
  });
  // a lock meanwhile: the vault keeps the entry in memory and writes it after the next unlock
  const credentials = used.length > 0 ? used : requestedCredentials(request);
  await record(
    request,
    wasSent(outcome)
      ? {
          kind: 'shared',
          outcome: SENT[outcome],
          notSentReason: null,
          credentials,
          sharedClaimNames: [...new Set(names)],
          withheldOptionalClaimNames: [...new Set(withheld)],
        }
      : {
          kind: 'not_sent',
          // refused at once (4xx): expired, cancelled or already answered
          notSentReason: outcome === 'refused' ? 'request_expired' : notSent,
          credentials,
        },
    now,
  );
  return { outcome, verifierName: identity.displayName, verifierNameSi: identity.displayNameSi };
}

/** For useSyncExternalStore. */
export function subscribePendingRequest(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
