/**
 * Public identity of verifiers (Decision 039, docs/security/verifier-identity.md): what the platform says about a
 * verifier, plain and signed by the PLATFORM key, with the verifier's own keys inside. No personal data: no
 * staff, no contact email, no registration number.
 */
import { createEs256Jwt } from '@univault/crypto-core/node';
import { and, eq } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { organisations, verifierProfiles } from '../db/schema.js';
import { PLATFORM_KEY_OWNER, type KeyStore } from '../keys/key-store.js';
import { platformIdentifier, verifierIdentifier } from '../lib/issuer-identifier.js';
import { verifierNotFound, type VerifierKeysService } from './verifier-keys.service.js';

/** `typ` of the signed metadata (RFC 8725 §3.11). UniVault's own, not registered. */
export const VERIFIER_METADATA_TYP = 'univault-verifier+jwt';
/** How long a signed statement counts. Short: a verification that is withdrawn must end soon everywhere. */
export const VERIFIER_METADATA_LIFETIME_SECONDS = 900;

export type VerifierMetadataService = ReturnType<typeof createVerifierMetadataService>;

export function createVerifierMetadataService(
  db: Pick<Db, 'select'>,
  options: {
    keys: VerifierKeysService;
    keyStore: KeyStore;
    publicBaseUrl: string;
    now: () => Date;
  },
) {
  const metadata = async (organisationId: string) => {
    const [row] = await db
      .select({ name: organisations.name, profile: verifierProfiles })
      .from(organisations)
      .leftJoin(verifierProfiles, eq(verifierProfiles.organisationId, organisations.id))
      .where(and(eq(organisations.id, organisationId), eq(organisations.canVerify, true)));
    if (!row) throw verifierNotFound();
    const { name, profile } = row;
    return {
      verifier_id: verifierIdentifier(options.publicBaseUrl, organisationId),
      display_name: profile?.displayName ?? name,
      display_name_si: profile?.displayNameSi ?? null,
      legal_name: profile?.legalName ?? name,
      website: profile?.website ?? null,
      privacy_policy_url: profile?.privacyPolicyUrl ?? null,
      purpose: profile?.purpose ?? null,
      verification_status: profile?.verificationStatus ?? ('unverified' as const),
      jwks: await options.keys.activeJwks(organisationId),
    };
  };

  return {
    metadata,

    /** A compact JWS by the platform. KeyStoreError (503) without a usable platform key. */
    async signedMetadata(organisationId: string): Promise<string> {
      const key = await options.keyStore.getSigningKey(PLATFORM_KEY_OWNER);
      // Before the query: the statement is never claimed to be newer than it is
      const iat = Math.floor(options.now().getTime() / 1000);
      const content = await metadata(organisationId);
      return createEs256Jwt(
        {
          iss: platformIdentifier(options.publicBaseUrl),
          sub: content.verifier_id,
          iat,
          exp: iat + VERIFIER_METADATA_LIFETIME_SECONDS,
          ...content,
        },
        VERIFIER_METADATA_TYP,
        key,
      );
    },

    /** The platform and its keys, at PLATFORM_METADATA_PATH. */
    async platform() {
      return {
        platform: platformIdentifier(options.publicBaseUrl),
        jwks: await options.keys.platformJwks(),
      };
    },
  };
}
