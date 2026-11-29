/**
 * THE HOOK FOR THE RECEIVE FLOW. The offer summary's Continue takes the pending offer (it is then no
 * longer stored anywhere) and calls receiveCredential(). The next task implements it: issuer metadata,
 * token request, a holder key of its own (createKey('credential')), the proof, vault.put().
 */
import type { CredentialOffer } from './parse-offer';

export type ReceiveResult = { status: 'not-available' };

export async function receiveCredential(_offer: CredentialOffer): Promise<ReceiveResult> {
  return { status: 'not-available' };
}
