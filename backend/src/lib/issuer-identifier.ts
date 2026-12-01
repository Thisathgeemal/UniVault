/**
 * The identifier of an issuer organisation (Decision 029): <PUBLIC_BASE_URL>/api/v1/issuers/<id>.
 *
 * ONE value with three uses, which must never differ: the OpenID4VCI Credential Issuer
 * Identifier (offers, metadata, the `aud` of key proofs; OpenID4VCI 1.0 §12.2.1), the OAuth
 * authorization server identifier, and the `iss` of the SD-JWT VC. Wallets compare it as a
 * plain string. Never build it anywhere else.
 */
export function issuerIdentifier(publicBaseUrl: string, issuerId: string): string {
  return `${publicBaseUrl.replace(/\/+$/, '')}/api/v1/issuers/${issuerId}`;
}

/** An issuer's live status channel (Decision 034): wss in production, as the identifier is https there. */
export function issuerEventsUrl(publicBaseUrl: string, issuerId: string): string {
  return `${issuerIdentifier(publicBaseUrl, issuerId).replace(/^http/i, 'ws')}/events`;
}

/** The issuer's SD-JWT VC metadata (which names the key set): the well-known path goes between host and path. */
export function issuerJwtVcMetadataUri(publicBaseUrl: string, issuerId: string): string {
  const { origin, pathname } = new URL(issuerIdentifier(publicBaseUrl, issuerId));
  return `${origin}/.well-known/jwt-vc-issuer${pathname}`;
}

/** An issuer's published key set (the existing JWKS route). */
export function issuerJwksUri(publicBaseUrl: string, issuerId: string): string {
  return `${issuerIdentifier(publicBaseUrl, issuerId)}/keys`;
}
