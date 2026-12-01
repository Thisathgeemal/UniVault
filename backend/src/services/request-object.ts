/**
 * Signing of OpenID4VP request objects with a verifier's key, with the platform's attestation of that key in the
 * header (Decisions 039 and 041). OpenID4VP 1.0: §5 (typ `oauth-authz-req+jwt`), §5.8 (aud), §5.9.3 and §12 (client
 * identifier prefix `verifier_attestation`), §5.10.1 (client_id inside and outside must be identical).
 */
import { createEs256Jwt } from '@univault/crypto-core/node';
import { eq } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { verifierKeys } from '../db/schema.js';
import { PLATFORM_KEY_OWNER, verifierKeyOwner, type KeyStore } from '../keys/key-store.js';
import { platformIdentifier, verifierClientId } from '../lib/issuer-identifier.js';
import { toPublicEcJwk } from './verifier-keys.service.js';
import type { VerifierMetadataService } from './verifier-metadata.service.js';

/** OpenID4VP 1.0 §5 (RFC 9101 §10.8). */
export const REQUEST_OBJECT_TYP = 'oauth-authz-req+jwt';
/** OpenID4VP 1.0 §12. */
export const VERIFIER_ATTESTATION_TYP = 'verifier-attestation+jwt';
/** OpenID4VP 1.0 §5.8: the wallet's metadata is not discovered. */
export const SELF_ISSUED_AUDIENCE = 'https://self-issued.me/v2';

/** What the signer sets itself: a caller can neither choose nor repeat it. */
const OWN_CLAIMS = ['client_id', 'aud', 'iat', 'exp', 'iss'] as const;

export type RequestObjectSigner = ReturnType<typeof createRequestObjectSigner>;

export function createRequestObjectSigner(
  db: Pick<Db, 'select'>,
  options: {
    keyStore: KeyStore;
    metadata: Pick<VerifierMetadataService, 'metadata'>;
    publicBaseUrl: string;
    now: () => Date;
  },
) {
  return {
    /**
     * A compact JWS over `payload`, signed with the ACTIVE key of this verifier (kid in the header), with the
     * platform's attestation of that key in the `jwt` header. The attestation names `response_uri` as the only
     * address for the answer and ends with the request. `verifierId` is the organisation id. 404 unless it
     * verifies; KeyStoreError (503) without a usable key of the verifier or the platform.
     */
    async signRequestObject(
      verifierId: string,
      payload: Record<string, unknown> & { response_uri: string },
      expiresAt: Date,
    ): Promise<string> {
      if (OWN_CLAIMS.some((name) => Object.hasOwn(payload, name))) {
        throw new Error(`The request must not set ${OWN_CLAIMS.join(', ')}`);
      }
      const iat = Math.floor(options.now().getTime() / 1000);
      const exp = Math.floor(expiresAt.getTime() / 1000);
      // also the check that it verifies
      const {
        verifier_id: sub,
        jwks: _published,
        ...profile
      } = await options.metadata.metadata(verifierId);
      const key = await options.keyStore.getSigningKey(verifierKeyOwner(verifierId));
      const platformKey = await options.keyStore.getSigningKey(PLATFORM_KEY_OWNER);
      // of the key that signs, whatever is published meanwhile
      const [row] = await db
        .select({ publicJwk: verifierKeys.publicJwk })
        .from(verifierKeys)
        .where(eq(verifierKeys.kid, key.kid));
      const attestation = createEs256Jwt(
        {
          iss: platformIdentifier(options.publicBaseUrl),
          sub,
          iat,
          exp,
          cnf: { jwk: toPublicEcJwk(row!.publicJwk) },
          redirect_uris: [payload.response_uri],
          ...profile,
        },
        VERIFIER_ATTESTATION_TYP,
        platformKey,
      );
      return createEs256Jwt(
        {
          ...payload,
          client_id: verifierClientId(options.publicBaseUrl, verifierId),
          aud: SELF_ISSUED_AUDIENCE,
          iat,
          exp,
        },
        REQUEST_OBJECT_TYP,
        key,
        { jwt: attestation },
      );
    },
  };
}
