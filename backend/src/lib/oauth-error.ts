/**
 * Errors of the wallet-facing OpenID4VCI endpoints. They use the OAuth format
 * { "error", "error_description" } (RFC 6749 §5.2, OpenID4VCI 1.0 §6.3 and §8.3.1), not the API's
 * { "error": { code, … } }. Descriptions are fixed ASCII texts: never a value from the request.
 */
export class OAuthError extends Error {
  constructor(
    public readonly status: number,
    public readonly error: string,
    description: string,
    /** Value of a WWW-Authenticate header (RFC 6750 §3). */
    public readonly challenge?: string,
    /** Value of a DPoP-Nonce header (RFC 9449 §8); never logged. */
    public readonly dpopNonce?: string,
  ) {
    super(description);
    this.name = 'OAuthError';
  }
}

export const oauthBadRequest = (error: string, description: string) =>
  new OAuthError(400, error, description);
