/**
 * Public metadata of each issuer organisation for wallets and verifiers (Decision 029). Built
 * from the issuer row and the schema files; no claim values, no keys, no holder data.
 */
import { eq } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { issuers } from '../db/schema.js';
import { issuerEventsUrl, issuerIdentifier, issuerJwksUri } from '../lib/issuer-identifier.js';
import { PRE_AUTHORIZED_CODE_GRANT } from './credential-offers.service.js';
import { PROOF_ALG } from './credential-proof.js';
import type { CredentialSchemas, LocalisedText } from './credential-schemas.js';
import { DPOP_ALG } from './dpop-proof.js';
import { ISSUER_RECORD_TYPES } from './holders.service.js';
import { issuerNotFound } from './issuer-keys.service.js';

/** `display` array in the languages the text exists in (en first). */
const display = (text: LocalisedText) =>
  Object.entries(text).map(([locale, name]) => ({ name, locale }));

export type OpenId4VciMetadataService = ReturnType<typeof createOpenId4VciMetadataService>;

export function createOpenId4VciMetadataService(
  db: Db,
  schemas: CredentialSchemas,
  options: { publicBaseUrl: string },
) {
  const requireIssuer = async (issuerId: string) => {
    const [issuer] = await db.select().from(issuers).where(eq(issuers.id, issuerId));
    if (!issuer) throw issuerNotFound(issuerId);
    return { issuer, identifier: issuerIdentifier(options.publicBaseUrl, issuer.id) };
  };

  return {
    /** Credential Issuer Metadata (OpenID4VCI 1.0 §12.2.4, SD-JWT VC profile Appendix A.3). */
    async credentialIssuer(issuerId: string) {
      const { issuer, identifier } = await requireIssuer(issuerId);
      const type = ISSUER_RECORD_TYPES[issuer.issuerType].credentialType;
      const { vct, fields } = schemas.describe(type);
      const names = schemas.metadata(type).display;
      return {
        credential_issuer: identifier,
        credential_endpoint: `${identifier}/credential`,
        nonce_endpoint: `${identifier}/nonce`,
        // UniVault's own parameter (§12.2.4 allows additional ones, wallets ignore unknown ones):
        // where a wallet asks for the statuses of its credentials (docs/api/status-api.md)
        univault_status_endpoint: `${identifier}/status`,
        // ... and where it is told that one changed (docs/api/status-events-api.md)
        univault_events_endpoint: issuerEventsUrl(options.publicBaseUrl, issuer.id),
        // The issuer record has one name; a Sinhala one is added when the record gets it
        display: [{ name: issuer.name, locale: 'en' }],
        credential_configurations_supported: {
          [type]: {
            format: 'dc+sd-jwt',
            // §12.2.4: without scope a configuration could only be requested with
            // authorization_details. The token response names the same scope
            scope: type,
            vct,
            cryptographic_binding_methods_supported: ['jwk'],
            credential_signing_alg_values_supported: ['RS256'],
            proof_types_supported: { jwt: { proof_signing_alg_values_supported: [PROOF_ALG] } },
            credential_metadata: {
              display: display(names.name),
              claims: fields.map((field) => ({
                path: [field.name],
                mandatory: field.required,
                display: display(names.claims[field.name] ?? { en: field.name }),
              })),
            },
          },
        },
      };
    },

    /**
     * OAuth authorization server metadata (RFC 8414). The issuer metadata has no
     * authorization_servers, so the issuer is its own authorization server (§12.2.4, §12.3).
     */
    async authorizationServer(issuerId: string) {
      const { issuer, identifier } = await requireIssuer(issuerId);
      return {
        issuer: identifier,
        token_endpoint: `${identifier}/token`,
        token_endpoint_auth_methods_supported: ['none'],
        scopes_supported: [ISSUER_RECORD_TYPES[issuer.issuerType].credentialType],
        grant_types_supported: [PRE_AUTHORIZED_CODE_GRANT],
        'pre-authorized_grant_anonymous_access_supported': true,
        dpop_signing_alg_values_supported: [DPOP_ALG], // RFC 9449 §5.1
      };
    },

    /** SD-JWT VC issuer metadata: where verifiers find the keys for `iss`. */
    async jwtVcIssuer(issuerId: string) {
      const { issuer, identifier } = await requireIssuer(issuerId);
      return { issuer: identifier, jwks_uri: issuerJwksUri(options.publicBaseUrl, issuer.id) };
    },
  };
}
