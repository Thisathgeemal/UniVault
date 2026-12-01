/**
 * Access tokens for portal staff: short-lived JWTs (HS256, signed with JWT_SECRET).
 *
 * The token says who the staff member is, which organisation they belong to and which portal they
 * signed in to (the audience, Decision 037): a token for one portal is refused by the routes of the
 * other. It is sent as "Authorization: Bearer <token>". Role, capabilities and active status are
 * re-read from the database on every request (see middleware.ts), so disabling a user or changing
 * their role takes effect immediately.
 */
import { randomUUID } from 'node:crypto';
import { errors, jwtVerify, SignJWT } from 'jose';

export const TOKEN_ISSUER = 'univault-backend';

export const PORTALS = ['issuer', 'verifier'] as const;
export type Portal = (typeof PORTALS)[number];

export const TOKEN_AUDIENCES = {
  issuer: 'univault-issuer-portal',
  verifier: 'univault-verifier-portal',
} as const satisfies Record<Portal, string>;

const ALG = 'HS256';

export interface StaffTokenClaims {
  /** Staff member ID (JWT `sub`). */
  staffId: string;
  organisationId: string;
  portal: Portal;
}

export class TokenError extends Error {
  constructor(
    public readonly reason: 'expired' | 'invalid',
    message: string,
  ) {
    super(message);
    this.name = 'TokenError';
  }
}

export interface TokenService {
  /** `role` is for information: it is never read back from a token. */
  issue(claims: StaffTokenClaims & { role: string }): Promise<{ token: string; expiresIn: number }>;
  /** Accepts a token for one of `portals` only. */
  verify(token: string, portals: readonly Portal[]): Promise<StaffTokenClaims>;
}

export function createTokenService(secret: string, expiresInSeconds: number): TokenService {
  const key = new TextEncoder().encode(secret);
  return {
    async issue({ staffId, organisationId, portal, role }) {
      const token = await new SignJWT({ organisation_id: organisationId, role })
        .setProtectedHeader({ alg: ALG, typ: 'JWT' })
        .setSubject(staffId)
        .setIssuer(TOKEN_ISSUER)
        .setAudience(TOKEN_AUDIENCES[portal])
        .setIssuedAt()
        .setExpirationTime(`${expiresInSeconds}s`)
        .setJti(randomUUID())
        .sign(key);
      return { token, expiresIn: expiresInSeconds };
    },

    async verify(token, portals) {
      try {
        const { payload } = await jwtVerify(token, key, {
          algorithms: [ALG], // rejects "none" and algorithm substitution
          issuer: TOKEN_ISSUER,
          audience: portals.map((portal) => TOKEN_AUDIENCES[portal]),
          clockTolerance: 30,
        });
        const { sub, aud, organisation_id: organisationId } = payload;
        // One audience, exactly: a list of both portals is not a token of this server
        const portal = portals.find((p) => TOKEN_AUDIENCES[p] === aud);
        if (!portal || typeof sub !== 'string' || typeof organisationId !== 'string') {
          throw new TokenError('invalid', 'Token is missing required claims');
        }
        return { staffId: sub, organisationId, portal };
      } catch (err) {
        if (err instanceof TokenError) throw err;
        if (err instanceof errors.JWTExpired) throw new TokenError('expired', 'Token has expired');
        throw new TokenError('invalid', 'Token is invalid');
      }
    },
  };
}
