/**
 * Route protection, one set of guards per portal (Decision 037):
 *
 *   auth.issuer    issuer portal routes: token audience univault-issuer-portal, an issuer role and
 *                  an organisation that issues. The staff member is req.auth
 *   auth.verifier  verifier portal routes (/api/v1/verifier): audience univault-verifier-portal, a
 *                  verifier role and an organisation that verifies. The staff member is req.verifier
 *   auth.any       /auth/me and /auth/logout: a token of either portal. The staff member is req.session
 *
 *   router.get('/holders', auth.requireAuth, handler)                     – any staff of that portal
 *   router.post('/:id/revoke', auth.requireAuth, auth.requireRole('issuer_admin'), handler)
 *   router.post('/issuers/:issuerId/keys', auth.requireAuth, auth.requireOwnIssuer, handler)
 *
 * requireAuth verifies the Bearer token AND reloads the staff member and the organisation from the
 * database, so a disabled account, a changed role or a withdrawn capability takes effect immediately.
 * req.auth and req.verifier have different types: an issuer handler cannot run for a verifier session.
 */
import type { Request, RequestHandler } from 'express';
import { AppError } from '../lib/errors.js';
import type {
  AuthService,
  IssuerRole,
  IssuerSession,
  StaffSession,
  VerifierRole,
  VerifierSession,
} from './auth-service.js';
import { PORTALS, TokenError, type Portal, type TokenService } from './tokens.js';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /** Set by the issuer portal's requireAuth. */
      auth?: IssuerSession;
      /** Set by the verifier portal's requireAuth. */
      verifier?: VerifierSession;
      /** Set by the requireAuth of /auth/me and /auth/logout (either portal). */
      session?: StaffSession;
    }
  }
}

/** Guards of the issuer portal's routes. */
export interface AuthMiddleware {
  requireAuth: RequestHandler;
  requireRole: (...roles: IssuerRole[]) => RequestHandler;
  /** Route param :issuerId must be the logged-in staff member's own issuer. */
  requireOwnIssuer: RequestHandler;
}

/** Guards of the verifier portal's routes. Their paths have no organisation id at all. */
export interface VerifierAuthMiddleware {
  requireAuth: RequestHandler;
  requireRole: (...roles: VerifierRole[]) => RequestHandler;
}

export interface PortalAuthMiddleware {
  issuer: AuthMiddleware;
  verifier: VerifierAuthMiddleware;
  any: { requireAuth: RequestHandler };
}

const unauthenticated = (message: string, code = 'UNAUTHENTICATED') =>
  new AppError(401, code, message);

/** 'issuer_admin' → 'admin': within its portal a role needs no prefix. */
const shortRole = (role: string) => role.slice(role.indexOf('_') + 1);

export function createAuthMiddleware(deps: {
  tokens: TokenService;
  authService?: AuthService;
}): PortalAuthMiddleware {
  /** The session of the request's Bearer token, which must be for one of `portals`. */
  const authenticate =
    (portals: readonly Portal[], accept: (req: Request, staff: StaffSession) => void) =>
    async (...[req, res]: Parameters<RequestHandler>) => {
      const header = req.headers.authorization;
      const match =
        typeof header === 'string' ? /^Bearer ([A-Za-z0-9._~+/-]+=*)$/.exec(header) : null;
      if (!match?.[1]) {
        res.setHeader(
          'WWW-Authenticate',
          `Bearer realm="univault-${portals.length === 1 ? portals[0] : 'staff'}-portal"`,
        );
        throw unauthenticated('Authentication required: send "Authorization: Bearer <token>"');
      }

      let claims;
      try {
        claims = await deps.tokens.verify(match[1], portals);
      } catch (err) {
        res.setHeader('WWW-Authenticate', 'Bearer error="invalid_token"');
        if (err instanceof TokenError && err.reason === 'expired') {
          throw unauthenticated('Your session has expired. Please log in again.', 'TOKEN_EXPIRED');
        }
        throw unauthenticated('Invalid authentication token', 'INVALID_TOKEN');
      }

      if (!deps.authService) {
        throw new AppError(503, 'AUTH_UNAVAILABLE', 'Authentication service is not available');
      }
      // Role, capabilities and status come from the database, not from the token
      const staff = await deps.authService.findActiveStaff(claims.staffId, claims.portal);
      if (!staff || staff.organisation.id !== claims.organisationId) {
        throw unauthenticated('This account is no longer active', 'INVALID_TOKEN');
      }
      accept(req, staff);
    };

  const requireRole =
    (staffOf: (req: Request) => StaffSession | undefined) =>
    (...roles: string[]) =>
      guard((req) => {
        const staff = staffOf(req);
        if (!staff) throw unauthenticated('Authentication required');
        if (!roles.includes(staff.role)) {
          throw new AppError(
            403,
            'FORBIDDEN',
            `This action requires the ${roles.map(shortRole).join(' or ')} role`,
          );
        }
      });

  return {
    issuer: {
      requireAuth: guard(
        authenticate(['issuer'], (req, staff) => {
          if (staff.portal === 'issuer') req.auth = staff;
        }),
      ),
      requireRole: requireRole((req) => req.auth),
      requireOwnIssuer: guard((req) => {
        if (!req.auth) throw unauthenticated('Authentication required');
        if (req.params.issuerId !== req.auth.issuer.id) {
          throw new AppError(403, 'FORBIDDEN', 'You can only access your own organisation');
        }
      }),
    },
    verifier: {
      requireAuth: guard(
        authenticate(['verifier'], (req, staff) => {
          if (staff.portal === 'verifier') req.verifier = staff;
        }),
      ),
      requireRole: requireRole((req) => req.verifier),
    },
    any: {
      requireAuth: guard(
        authenticate(PORTALS, (req, staff) => {
          req.session = staff;
        }),
      ),
    },
  };
}

/** A guard `throws` to refuse and returns to let the request through. */
function guard(
  check: (...args: Parameters<RequestHandler>) => void | Promise<void>,
): RequestHandler {
  return async (req, res, next) => {
    try {
      await check(req, res, next);
    } catch (err) {
      next(err);
      return;
    }
    next();
  };
}
