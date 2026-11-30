import express, {
  Router,
  type ErrorRequestHandler,
  type Request,
  type RequestHandler,
} from 'express';
import { rateLimit } from 'express-rate-limit';
import { KeyStoreError } from '../keys/key-store.js';
import { AppError } from '../lib/errors.js';
import { OAuthError } from '../lib/oauth-error.js';
import { validate } from '../middleware/validate.js';
import {
  bearerRefused,
  dpopChallenge,
  invalidToken,
  type OpenId4VciService,
} from '../services/openid4vci.service.js';
import type { OpenId4VciMetadataService } from '../services/openid4vci-metadata.service.js';
import { JWKS_CACHE_SECONDS } from './issuers.routes.js';
import { issuerIdParams } from './schemas.js';

const ISSUERS = '/api/v1/issuers';
const TOKEN_BODY_LIMIT = '8kb';
const CREDENTIAL_BODY_LIMIT = '16kb';

/** The wallet endpoints (any case, as Express matches them): logged without a query string. */
const WALLET_ENDPOINT = /^\/api\/v1\/issuers\/[^/]+\/(token|nonce|credential)\/?$/i;
export const isWalletEndpoint = (path: string) => WALLET_ENDPOINT.test(path);

/**
 * OpenID4VCI 1.0 for wallets (docs/api/openid4vci-api.md). No staff login. Mounted at the root,
 * BEFORE the JSON parser: it parses its own bodies, and the POST errors are in OAuth format.
 *
 *   GET  /.well-known/openid-credential-issuer/api/v1/issuers/:issuerId     issuer metadata
 *   GET  /.well-known/oauth-authorization-server/api/v1/issuers/:issuerId   token endpoint
 *   GET  /.well-known/jwt-vc-issuer/api/v1/issuers/:issuerId                SD-JWT VC keys
 *   POST /api/v1/issuers/:issuerId/token        pre-authorised code + DPoP proof → access token
 *   POST /api/v1/issuers/:issuerId/nonce        c_nonce (and a DPoP nonce)
 *   POST /api/v1/issuers/:issuerId/credential   DPoP access token + DPoP proof + key proof → credential
 */
export function openId4VciRouter(deps: {
  metadata?: OpenId4VciMetadataService;
  issuance?: OpenId4VciService;
  rateLimit: { max: number; windowMinutes: number };
}): Router {
  const router = Router();

  const metadata = () => {
    if (!deps.metadata) throw new AppError(503, 'SERVICE_UNAVAILABLE', 'Metadata is not available');
    return deps.metadata;
  };
  const issuance = () => {
    if (!deps.issuance)
      throw new OAuthError(503, 'temporarily_unavailable', 'Issuance is not available');
    return deps.issuance;
  };

  const wellKnown: Record<string, (issuerId: string) => Promise<object>> = {
    'openid-credential-issuer': (id) => metadata().credentialIssuer(id),
    'oauth-authorization-server': (id) => metadata().authorizationServer(id),
    'jwt-vc-issuer': (id) => metadata().jwtVcIssuer(id),
  };
  for (const [name, build] of Object.entries(wellKnown)) {
    router.get(
      `/.well-known/${name}${ISSUERS}/:issuerId`,
      validate({ params: issuerIdParams }),
      async (req, res) => {
        const document = await build(String(req.params.issuerId));
        res.set('Cache-Control', `public, max-age=${JWKS_CACHE_SECONDS}`).json(document);
      },
    );
  }

  const noStore: RequestHandler = (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  };
  /** One counter per endpoint and IP address. */
  const limiter = () =>
    rateLimit({
      windowMs: deps.rateLimit.windowMinutes * 60_000,
      limit: deps.rateLimit.max,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      handler: (_req, _res, next) =>
        next(new OAuthError(429, 'temporarily_unavailable', 'Too many requests. Try again later')),
    });

  router.post(
    `${ISSUERS}/:issuerId/token`,
    noStore,
    limiter(),
    express.urlencoded({ extended: false, limit: TOKEN_BODY_LIMIT }),
    async (req, res) => {
      const issuerId = String(req.params.issuerId);
      const result = await issuance().redeemCode(issuerId, req.get('DPoP'), req.body, (rejected) =>
        req.log?.warn({ ...rejected, issuerId }, 'Pre-authorised code refused'),
      );
      req.log?.info(
        { offerId: result.offerId, credentialId: result.credentialId, issuerId },
        'Pre-authorised code redeemed',
      );
      res.json(result.response);
    },
  );
  router.use(`${ISSUERS}/:issuerId/token`, oauthErrors('invalid_request'));

  router.post(`${ISSUERS}/:issuerId/nonce`, noStore, limiter(), async (req, res) => {
    const { response, dpopNonce } = await issuance().createNonce(String(req.params.issuerId));
    res.set('DPoP-Nonce', dpopNonce).json(response);
  });
  router.use(`${ISSUERS}/:issuerId/nonce`, oauthErrors('invalid_request'));

  router.post(
    `${ISSUERS}/:issuerId/credential`,
    noStore,
    limiter(),
    // Before the body is read: nothing is parsed for a caller without a token
    (req, _res, next) => next(authorizationProblem(req)),
    express.json({ limit: CREDENTIAL_BODY_LIMIT }),
    async (req, res) => {
      const issuerId = String(req.params.issuerId);
      const token = accessToken('DPoP', req.headers.authorization) ?? '';
      const result = await issuance().issueCredential(issuerId, token, req.get('DPoP'), req.body);
      req.log?.info(
        {
          offerId: result.offerId,
          credentialId: result.credentialId,
          issuerId,
          delivery: result.delivery,
        },
        result.delivery === 1
          ? 'Credential issued to a wallet'
          : 'Credential delivered to a wallet again',
      );
      res.json(result.response);
    },
  );
  router.use(`${ISSUERS}/:issuerId/credential`, oauthErrors('invalid_credential_request'));

  return router;
}

/** The token68 of an Authorization header with this scheme (RFC 9449 §7.1, RFC 6750 §2.1). */
function accessToken(scheme: 'DPoP' | 'Bearer', header: string | undefined): string | undefined {
  return new RegExp(`^${scheme} +([A-Za-z0-9._~+/-]+=*) *$`, 'i').exec(header ?? '')?.[1];
}

/** What is wrong with the Authorization header of a credential request; undefined: nothing. */
function authorizationProblem(req: Request): OAuthError | undefined {
  // Node keeps the first of several Authorization headers: never choose one of them silently
  if ((req.headersDistinct.authorization ?? []).length > 1) {
    const description = 'Multiple methods used to include the access token';
    return new OAuthError(
      400,
      'invalid_request',
      description,
      dpopChallenge('invalid_request', description),
    );
  }
  const header = req.headers.authorization;
  if (accessToken('DPoP', header)) return undefined;
  if (accessToken('Bearer', header)) return bearerRefused();
  // RFC 6750 §3.1, RFC 9449 §7.2: no token, so the challenge has no error code
  const { status, error, message } = invalidToken();
  return new OAuthError(status, error, message, dpopChallenge());
}

/** Answers every error in OAuth format; `badBody` is the code for a body that cannot be parsed. */
function oauthErrors(badBody: string): ErrorRequestHandler {
  return (err: unknown, req, res, _next) => {
    const answer = toOAuthError(err, badBody);
    if (answer.status >= 500) {
      // Never the error object: a database error's text holds the query's parameters
      req.log?.error(
        {
          error: answer.error,
          ...(err instanceof KeyStoreError
            ? { keyStore: { code: err.code, issuerId: err.issuerId, kid: err.kid } }
            : { errorName: err instanceof Error ? err.name : typeof err, frames: frames(err) }),
        },
        'Wallet issuance failed',
      );
    } else {
      req.log?.warn({ error: answer.error, status: answer.status }, answer.message);
    }
    if (answer.dpopNonce) res.set('DPoP-Nonce', answer.dpopNonce);
    if (answer.challenge) res.set('WWW-Authenticate', answer.challenge);
    res.status(answer.status).json({ error: answer.error, error_description: answer.message });
  };
}

function toOAuthError(err: unknown, badBody: string): OAuthError {
  if (err instanceof OAuthError) return err;
  const status = (err as { status?: unknown } | null)?.status;
  // Body parser errors (malformed, too large, unknown encoding or charset) carry a 4xx status
  if (!(err instanceof AppError) && typeof status === 'number' && status >= 400 && status < 500) {
    return new OAuthError(status === 413 ? 413 : 400, badBody, 'The request body is not readable');
  }
  if (
    err instanceof KeyStoreError ||
    (err instanceof AppError && err.code === 'ISSUER_KEY_MISSING')
  ) {
    return new OAuthError(503, 'temporarily_unavailable', 'The issuer cannot sign at the moment');
  }
  return new OAuthError(500, 'server_error', 'An unexpected error occurred');
}

/** Where an error happened: the stack without its message. */
const frames = (err: unknown) =>
  err instanceof Error
    ? (err.stack ?? '')
        .split('\n')
        .filter((line) => /^\s+at /.test(line))
        .slice(0, 8)
    : [];
