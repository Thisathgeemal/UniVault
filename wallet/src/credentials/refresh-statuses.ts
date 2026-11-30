/**
 * THE status refresh (docs/frontend/mobile-wallet.md section 28): asks every issuer for the signed statuses of
 * its credentials (src/status/status-client.ts) and stores them in the vault's index. The only caller of
 * fetchStatuses() and applyStatuses().
 *
 * - One request series per issuer, so an issuer only ever learns about its own credentials; one after
 *   another for the same issuer, so an older answer cannot overwrite a newer one.
 * - ALL OR NOTHING PER ISSUER, one save. A problem keeps the last statuses and their age; the other issuers'
 *   answers are stored all the same.
 * - checkedAt is the ISSUER's time, from its signed answer. Never the phone's.
 * - Nothing is asked while the phone is offline. Never throws, never logs.
 */
import { connectivityNow } from '../lib/connectivity';
import {
  fetchStatuses,
  isCredentialId,
  StatusError,
  type StatusProblem,
} from '../status/status-client';
import type { StatusChange } from '../vault/record';
import * as vault from '../vault/vault';
import type { StatusTarget } from '../vault/vault';

/** `unknown`: the issuer does not know a credential. `stopped`: the wallet was locked meanwhile, or the vault failed. */
export type RefreshProblem = StatusProblem | 'unknown' | 'stopped';

export interface RefreshResult {
  /** False: nothing could be asked (offline, or there is no such credential). */
  asked: boolean;
  changes: StatusChange[];
  problems: RefreshProblem[];
}

export interface RefreshOptions {
  /** Called with the changes of an issuer before the screens are told about them. */
  onChanges?: (changes: readonly StatusChange[]) => void;
}

const queues = new Map<string, Promise<unknown>>();
let controller = new AbortController();

/** Ends everything that is running: the wallet was locked, left, or went offline. */
export function abortRefreshes(): void {
  controller.abort();
  controller = new AbortController();
}

/** Of all credentials, or of these (ids of the vault). */
export async function refreshStatuses(
  ids?: readonly string[],
  { onChanges }: RefreshOptions = {},
): Promise<RefreshResult> {
  const result: RefreshResult = { asked: false, changes: [], problems: [] };
  if (connectivityNow() === 'offline') return result;
  const { signal } = controller;

  const issuers = new Map<string, StatusTarget[]>();
  try {
    for (const target of await vault.statusTargets()) {
      if ((ids && !ids.includes(target.id)) || !isCredentialId(target.credentialId)) continue;
      issuers.set(target.issuerId, [...(issuers.get(target.issuerId) ?? []), target]);
    }
  } catch {
    return { ...result, problems: ['stopped'] }; // the vault's own problems are shown by the screens
  }

  await Promise.all(
    [...issuers].map(async ([issuerId, targets]) => {
      result.asked = true;
      const run = async () => {
        try {
          const { changes, unknown } = await refreshIssuer(issuerId, targets, signal, onChanges);
          result.changes.push(...changes);
          if (unknown) result.problems.push('unknown');
        } catch (error) {
          const ended = signal.aborted || !(error instanceof StatusError);
          result.problems.push(ended ? 'stopped' : error.problem);
        }
      };
      const turn = (queues.get(issuerId) ?? Promise.resolve()).then(run);
      queues.set(issuerId, turn);
      await turn;
      if (queues.get(issuerId) === turn) queues.delete(issuerId);
    }),
  );
  return result;
}

async function refreshIssuer(
  issuerId: string,
  targets: readonly StatusTarget[],
  signal: AbortSignal,
  onChanges: RefreshOptions['onChanges'],
): Promise<{ changes: StatusChange[]; unknown: boolean }> {
  if (signal.aborted) throw new StatusError('network');
  const credentialIds = [...new Set(targets.map((target) => target.credentialId))];
  const { serverTime, statuses } = await fetchStatuses(issuerId, credentialIds, { signal });
  const known = new Map(statuses.map(({ credentialId, status }) => [credentialId, status]));
  const answers = targets.flatMap(({ id, credentialId }) => {
    const value = known.get(credentialId);
    // the issuer has no such credential (its data was lost?): nothing is known, so the last status stays
    return value === undefined || value === 'unknown'
      ? []
      : [{ id, credentialId, issuerId, value, checkedAt: serverTime }];
  });
  const changes = answers.length > 0 ? await vault.applyStatuses(answers, onChanges) : [];
  return { changes, unknown: answers.length < targets.length };
}
