/**
 * Signing of OpenID4VP request objects with a verifier's key (Decision 039). No endpoint yet: the verification
 * request uses it. OpenID4VP 1.0: §5 (typ `oauth-authz-req+jwt`), §5.8 (aud), §5.9.2 (pre-registered client),
 * §5.10.1 (client_id inside and outside must be identical).
 */
import { createEs256Jwt } from '@univault/crypto-core/node';
import { and, eq } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { organisations } from '../db/schema.js';
import { verifierKeyOwner, type KeyStore } from '../keys/key-store.js';
import { verifierIdentifier } from '../lib/issuer-identifier.js';
import { verifierNotFound } from './verifier-keys.service.js';

/** OpenID4VP 1.0 §5 (RFC 9101 §10.8). */
export const REQUEST_OBJECT_TYP = 'oauth-authz-req+jwt';
/** OpenID4VP 1.0 §5.8: the wallet's metadata is not discovered. */
export const SELF_ISSUED_AUDIENCE = 'https://self-issued.me/v2';

/** What the signer sets itself: a caller can neither choose nor repeat it. */
const OWN_CLAIMS = ['client_id', 'aud', 'iat', 'exp', 'iss'] as const;

export function createRequestObjectSigner(
  db: Pick<Db, 'select'>,
  options: {
    keyStore: KeyStore;
    publicBaseUrl: string;
    lifetimeSeconds: number;
    now: () => Date;
  },
) {
  return {
    /**
     * A compact JWS over `payload`, signed with the ACTIVE key of this verifier (kid in the header).
     * `verifierId` is the organisation id. 404 unless it verifies; KeyStoreError (503) without a usable key.
     */
    async signRequestObject(verifierId: string, payload: Record<string, unknown>): Promise<string> {
      if (OWN_CLAIMS.some((name) => Object.hasOwn(payload, name))) {
        throw new Error(`The request must not set ${OWN_CLAIMS.join(', ')}`);
      }
      const [organisation] = await db
        .select({ id: organisations.id })
        .from(organisations)
        .where(and(eq(organisations.id, verifierId), eq(organisations.canVerify, true)));
      if (!organisation) throw verifierNotFound();
      const key = await options.keyStore.getSigningKey(verifierKeyOwner(organisation.id));
      const iat = Math.floor(options.now().getTime() / 1000);
      return createEs256Jwt(
        {
          ...payload,
          client_id: verifierIdentifier(options.publicBaseUrl, organisation.id),
          aud: SELF_ISSUED_AUDIENCE,
          iat,
          exp: iat + options.lifetimeSeconds,
        },
        REQUEST_OBJECT_TYP,
        key,
      );
    },
  };
}
