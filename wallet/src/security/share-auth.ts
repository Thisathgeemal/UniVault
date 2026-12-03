/**
 * authenticateForShare(): THE authorisation of one disclosure (Decision 048, docs/security/wallet-authentication.md §12).
 *
 *   const authenticateForShare = useAuthenticateForShare();
 *   const result = await authenticateForShare(request, { details: 5 });
 *   // { ok: true, proof, method, biometricsInvalidated } | { ok: false, reason }
 *
 * EVERY call asks the holder again (authenticate(): the biometric first when it is on and strong, the PIN otherwise or
 * after Cancel; wrong PINs count against the same attempt limit as the app unlock). There is no "recently
 * authenticated" window and the app unlock is never accepted: the only way to an AuthProof is a check made for this
 * share. The OS prompt says "Share N details with <verifier>". A success that comes after the request's end (minus
 * REQUEST_EXPIRY_MARGIN_MS) is `expired`: no proof is made. The proof (src/security/auth-proof.ts) names the request's
 * nonce, lasts AUTH_PROOF_TTL_MS (30 s) and allows one key-binding signature per credential query.
 *
 * Results hold reason codes only: never a PIN, a secret or the proof's use in a log.
 */
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { REQUEST_EXPIRY_MARGIN_MS } from '../verifier/pending-request';
import type { VerificationRequest } from '../verifier/verification-request';
import { mintAuthProof, type AuthProof } from './auth-proof';
import { useAuthenticate, type AuthFailure, type AuthMethod } from './authenticate';

export type ShareAuthFailure = AuthFailure | 'expired';

export type ShareAuthResult =
  | { ok: true; proof: AuthProof; method: AuthMethod; biometricsInvalidated: boolean }
  | { ok: false; reason: ShareAuthFailure };

export type AuthenticateForShare = (
  request: Pick<VerificationRequest, 'nonce' | 'endsAt' | 'identity' | 'queries'>,
  options: { details: number; now?: () => number },
) => Promise<ShareAuthResult>;

export function useAuthenticateForShare(): AuthenticateForShare {
  const { t, i18n } = useTranslation();
  const authenticate = useAuthenticate();
  return useCallback<AuthenticateForShare>(
    async (request, { details, now = () => Date.now() }) => {
      const { displayName, displayNameSi } = request.identity;
      const verifier = i18n.language === 'si' && displayNameSi ? displayNameSi : displayName;
      const result = await authenticate({
        reason: t('share.authPrompt', { count: details, verifier }),
      });
      if (!result.ok) return result;
      const at = now();
      if (at >= request.endsAt - REQUEST_EXPIRY_MARGIN_MS) return { ok: false, reason: 'expired' };
      return {
        ok: true,
        proof: mintAuthProof({
          nonce: request.nonce,
          signatures: request.queries.length,
          now: at,
        }),
        method: result.method,
        biometricsInvalidated: result.biometricsInvalidated === true,
      };
    },
    [authenticate, i18n, t],
  );
}
