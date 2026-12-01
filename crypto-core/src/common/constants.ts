/** Hash algorithm for disclosure digests (`_sd_alg`). */
export const SD_HASH_ALG = 'sha-256' as const;

/** JOSE `typ` header for SD-JWT VC credentials. */
export const SD_JWT_VC_TYP = 'dc+sd-jwt' as const;

/** Salt size in bytes (128 bits, as recommended by the SD-JWT specification). */
export const SALT_BYTES = 16;

/**
 * Envelope claims that must always stay visible and can never be selectively
 * disclosable (docs/schemas/credential-schemas.md §3). The first eight may never be in a
 * disclosure by draft-ietf-oauth-sd-jwt-vc-27 §2.2.2.3; `sub` and `iat` may, but not here.
 */
export const NON_DISCLOSABLE_CLAIMS: readonly string[] = [
  'iss',
  'nbf',
  'exp',
  'cnf',
  'vct',
  'vct#integrity',
  'aka_vcts',
  'status',
  'aud',
  'iat',
  'jti',
  'sub',
  'issuer_name',
  'schema_version',
  'kyc_verification_date',
];

/** Holder (wallet) signature algorithm: key proofs and key-binding JWTs (Decision 007). */
export const HOLDER_KEY_ALG = 'ES256' as const;

/** JOSE `typ` of a key-binding JWT (RFC 9901 §4.3). */
export const KB_JWT_TYP = 'kb+jwt' as const;

/** Issuer signature algorithm. */
export const ISSUER_KEY_ALG = 'RS256' as const;

/** RSA public key in JWK form, as published to verifiers. */
export interface IssuerPublicJwk {
  kty: 'RSA';
  n: string;
  e: string;
  kid: string;
  alg: typeof ISSUER_KEY_ALG;
  use: 'sig';
}

/** Signature algorithm of verifiers and of the platform (Decision 039). */
export const VERIFIER_KEY_ALG = 'ES256' as const;

/** EC P-256 public key in JWK form, as published for a verifier or the platform. */
export interface EcPublicJwk {
  kty: 'EC';
  crv: 'P-256';
  x: string;
  y: string;
  kid: string;
  alg: typeof VERIFIER_KEY_ALG;
  use: 'sig';
}
