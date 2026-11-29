/**
 * The state of the wallet's security data. The gate (src/onboarding/gate.ts), the start-up
 * (app/_layout.tsx) and SetupProvider only ever use this file. RULE: a new PIN is never offered
 * while wallet data exists.
 *
 * | PIN verifier        | Key index              | Status                                         |
 * | ------------------- | ---------------------- | ---------------------------------------------- |
 * | cannot be read NOW  | or cannot be read now  | unavailable: try again, nothing is deleted     |
 * | damaged             | any                    | damaged: Recovery                              |
 * | any                 | damaged                | damaged: Recovery                              |
 * | none                | has keys               | damaged: the verifier is gone (Android answers |
 * |                     |                        | null for an item it cannot decrypt)            |
 * | none                | no keys                | fresh: onboarding and a first PIN              |
 * | valid               | installation key       | complete: the tabs                             |
 * | valid               | no keys                | key-missing: setup asks for the PIN and creates|
 * |                     |                        | the installation key                           |
 * | valid               | only credential keys   | damaged: the installation key is gone          |
 *
 * The credential vault (src/vault/vault.ts) counts too: its files without a usable key, or vault
 * data (files or key) without a PIN verifier or without holder keys, are damaged. Left-over temporary
 * vault files are deleted here.
 *
 * "unavailable" wins over everything: as long as one item cannot be read nothing is concluded.
 * How a failed read is judged: src/security/secure-items.ts.
 *
 * Async (secure-store reads): the root layout awaits it under the splash screen, so the tabs never
 * flash before the answer is known. Never rejects.
 */
import { inspectKeys } from '../security/keys';
import { readPinVerifierState, savePin } from '../security/pin';
import { inspectVault } from '../vault/vault';

export type SecurityStatus = 'fresh' | 'key-missing' | 'complete' | 'damaged' | 'unavailable';

export async function readSecurityStatus(): Promise<SecurityStatus> {
  const verifier = await readPinVerifierState();
  const index = await inspectKeys();
  const vault = await inspectVault();
  const states = [verifier, index.state, vault.state];
  if (states.includes('unavailable')) return 'unavailable';
  if (index.state !== 'ok' || vault.state !== 'ok' || verifier === 'damaged') return 'damaged';
  const hasData = index.keys.length > 0 || vault.hasData;
  if (verifier === 'none') return hasData ? 'damaged' : 'fresh';
  if (index.keys.length === 0) return hasData ? 'damaged' : 'key-missing';
  return index.keys.some((key) => key.purpose === 'installation') ? 'complete' : 'damaged';
}

/**
 * Setup's PIN save: stores the first PIN only on a fresh wallet. Any other status is returned and
 * nothing is written, so no path can put a new PIN in front of existing keys. Throws PinStoreError.
 */
export async function createFirstPin(pin: string): Promise<SecurityStatus> {
  const status = await readSecurityStatus();
  if (status === 'fresh') await savePin(pin);
  return status;
}
