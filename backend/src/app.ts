/**
 * Express application factory. Building the app in a function (instead of at
 * import time) lets tests create it with any configuration and no open port.
 *
 * Middleware order:
 *   request ID + logging → security headers → CORS (open for the public status routes, allow-list
 *   for everything else) → batch status (own body parser) → OpenID4VCI (own body parsers and error format) → JSON body parsing →
 *   /api/v1 routes → 404 → central error handler
 */
import { randomUUID } from 'node:crypto';
import cors, { type CorsOptions } from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import type { Logger } from 'pino';
import { pinoHttp } from 'pino-http';
import { createAuthService } from './auth/auth-service.js';
import { createAuthMiddleware } from './auth/middleware.js';
import { createTokenService } from './auth/tokens.js';
import type { AppConfig } from './config/env.js';
import type { Database } from './db/client.js';
import { createNotificationStats, type NotificationStats } from './events/notification-stats.js';
import { createStatusAnnouncer } from './events/status-announcer.js';
import type { StatusEventPublisher } from './events/status-events.js';
import { keyStoreFromConfig, VERIFICATION_DATA_KEY, type KeyStore } from './keys/key-store.js';
import { createNetworkHinter, NETWORK_HINT_DATA_KEY } from './services/verification-events.js';
import { AppError } from './lib/errors.js';
import { createErrorHandler, notFoundHandler } from './middleware/error-handler.js';
import { apiRouter } from './routes/index.js';
import {
  isIssuerStatusPath,
  ISSUER_STATUS_ROUTE_TEMPLATE,
  issuerStatusRouter,
} from './routes/issuer-status.routes.js';
import { verifierMetadataRouter } from './routes/verifier-metadata.routes.js';
import { isWalletEndpoint, openId4VciRouter } from './routes/openid4vci.routes.js';
import { STATUS_ROUTE_TEMPLATE } from './routes/status.routes.js';
import { verificationRouteTemplate, verificationsRouter } from './routes/verifications.routes.js';
import { loadCredentialSchemas } from './services/credential-schemas.js';
import { createCredentialOffersService } from './services/credential-offers.service.js';
import { createCredentialStatusService } from './services/credential-status.js';
import { createCredentialsService } from './services/credentials.service.js';
import { createDashboardService } from './services/dashboard.service.js';
import { createHoldersService } from './services/holders.service.js';
import { createIssuerKeysService } from './services/issuer-keys.service.js';
import { createOpenId4VciMetadataService } from './services/openid4vci-metadata.service.js';
import { createOpenId4VciService } from './services/openid4vci.service.js';
import { createRecoveryCasesService } from './services/recovery-cases.service.js';
import {
  createRecoveryRequestsService,
  RECOVERY_MAILBOX_DATA_KEY,
} from './services/recovery-requests.service.js';
import { createRequestObjectSigner } from './services/request-object.js';
import { createStatusResponseService } from './services/status-response.js';
import { createTemplatesService } from './services/templates.service.js';
import type { PresentationDeps } from './services/presentation-verification.js';
import { createVerificationResultsService } from './services/verification-results.service.js';
import { createVerificationSessionsService } from './services/verification-sessions.service.js';
import { disabledAnomalyScoring, type AnomalyScoring } from './services/anomaly-scoring.js';
import { createVerifierKeysService } from './services/verifier-keys.service.js';
import { createVerifierMetadataService } from './services/verifier-metadata.service.js';
import { createVerifierProfileService } from './services/verifier-profile.service.js';

export const API_PREFIX = '/api/v1';
export const APP_VERSION = '0.1.0';
const REQUEST_ID_PATTERN = /^[A-Za-z0-9-]{8,64}$/;

export interface AppDependencies {
  database?: Database;
  /** Clock for credential expiry and status (tests set the time); defaults to the real time. */
  now?: () => Date;
  /**
   * The issuer key store (the only owner of private keys). server.ts passes the one it checked
   * at start-up; tests may inject one. Default: built from the configuration.
   */
  keyStore?: KeyStore;
  /** Told of status changes; server.ts passes the one its WebSocket channel listens to. */
  statusEvents?: StatusEventPublisher;
  /** What staff may know about notifications (Decision 036); a test may pass its own. */
  notificationStats?: NotificationStats;
  /**
   * The anomaly scoring of verification events (Decisions 082-084): server.ts builds it from the AI_* settings. Default:
   * disabled (results Not Scored, /health ai.status 'disabled').
   */
  anomalyScoring?: AnomalyScoring;
  /** Tests only: other lookups for verifyPresentationForSession() and its time limit (verification-sessions.service.ts). */
  verification?: {
    presentationDeps?: Partial<PresentationDeps>;
    timeoutMs?: number;
  };
}

/** Paths of the public status route, which has its own CORS policy. */
const STATUS_PATH = `${API_PREFIX}/status`;
const isStatusPath = (path: string) => path === STATUS_PATH || path.startsWith(`${STATUS_PATH}/`);
const isPublicStatusPath = (path: string) => isStatusPath(path) || isIssuerStatusPath(path);

/** What logs show of a URL: never a credential id, and no query string of a wallet endpoint. */
function loggedUrl(url: string): string {
  const path = url.split('?')[0]!;
  if (isStatusPath(path)) return STATUS_ROUTE_TEMPLATE;
  if (isIssuerStatusPath(path)) return ISSUER_STATUS_ROUTE_TEMPLATE;
  const verification = verificationRouteTemplate(path);
  if (verification) return verification;
  return isWalletEndpoint(path) ? path : url;
}

export function createApp(config: AppConfig, logger: Logger, deps: AppDependencies = {}): Express {
  const app = express();
  app.disable('x-powered-by');

  // 1. Request ID + request logging. A safe incoming X-Request-ID is reused
  //    (so a portal and the backend share one ID), otherwise a new one is made.
  app.use(
    pinoHttp({
      logger,
      genReqId: (req, res) => {
        const incoming = req.headers['x-request-id'];
        const id =
          typeof incoming === 'string' && REQUEST_ID_PATTERN.test(incoming)
            ? incoming
            : randomUUID();
        res.setHeader('X-Request-ID', id);
        return id;
      },
      // The public status routes log at debug (CORS preflights included), so credential IDs
      // in its URL are never written at info level; a 429 there is still a warning
      customLogLevel: (req, res, err) => {
        if (err || res.statusCode >= 500) return 'error';
        const path = ((req as { originalUrl?: string }).originalUrl ?? req.url ?? '').split(
          '?',
        )[0]!;
        if (isPublicStatusPath(path) && res.statusCode !== 429) return 'debug';
        return res.statusCode >= 400 ? 'warn' : 'info';
      },
      // Keep request logs short: method, URL and status are enough. A status request logs the
      // route template, not its URL, so no credential id is written by the request logger or
      // by any req.log line bound to the request (the 429 warning included). A wallet endpoint
      // is logged without its query string: a code sent there by mistake is not written either
      serializers: {
        req: (req: { id: string; method: string; url: string }) => ({
          id: req.id,
          method: req.method,
          url: loggedUrl(req.url ?? ''),
        }),
        res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
      },
    }),
  );

  // 2. Security headers (X-Content-Type-Options, frame protection, etc.)
  app.use(helmet());

  // 3. CORS
  //    a) GET /api/v1/status/* is public: any origin may read it (no cookies or credentials;
  //       Access-Control-Allow-Origin: *). Verifier web apps call it from their own origin.
  //       POST /api/v1/issuers/:id/status (wallets) likewise; its JSON body needs Content-Type.
  const openCors = (method: 'GET' | 'POST', headers: string[]) =>
    cors({
      origin: '*',
      methods: [method],
      allowedHeaders: ['X-Request-ID', ...headers],
      exposedHeaders: ['X-Request-ID'],
      credentials: false,
      maxAge: 600,
    });
  app.use(STATUS_PATH, openCors('GET', []));
  const issuerStatusCors = openCors('POST', ['Content-Type']);
  //    b) Everything else: only the issuer and verifier portals listed in CORS_ORIGINS may call
  //       the API from a browser. Requests without an Origin header (the mobile wallet, curl)
  //       are allowed.
  const corsOptions: CorsOptions = {
    origin: (origin, callback) => {
      if (!origin || config.CORS_ORIGINS.includes(origin)) callback(null, true);
      else
        callback(new AppError(403, 'CORS_ORIGIN_NOT_ALLOWED', `Origin ${origin} is not allowed`));
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-ID'],
    exposedHeaders: ['X-Request-ID'],
    maxAge: 600,
  };
  const allowListCors = cors(corsOptions);
  app.use((req, res, next) => {
    if (isStatusPath(req.path)) next();
    else if (isIssuerStatusPath(req.path)) issuerStatusCors(req, res, next);
    else allowListCors(req, res, next);
  });

  // 4. Services
  const tokens = createTokenService(config.JWT_SECRET, config.JWT_EXPIRES_IN_SECONDS);
  const authService = deps.database
    ? createAuthService(deps.database.db, tokens, {
        maxFailedAttempts: config.LOGIN_MAX_FAILED_ATTEMPTS,
        lockoutMinutes: config.LOGIN_LOCKOUT_MINUTES,
      })
    : undefined;
  const auth = createAuthMiddleware({ tokens, ...(authService ? { authService } : {}) });
  const keyStore =
    deps.keyStore ?? (deps.database ? keyStoreFromConfig(deps.database.db, config) : undefined);
  const issuerKeys =
    deps.database && keyStore
      ? createIssuerKeysService(deps.database.db, {
          keyStore,
          publicBaseUrl: config.PUBLIC_BASE_URL,
        })
      : undefined;
  // Credential schemas are loaded at start-up: a missing or broken schema stops the server early
  const schemas = loadCredentialSchemas(config.CREDENTIAL_SCHEMAS_DIR);
  const now = deps.now ?? (() => new Date());
  const anomalyScoring = deps.anomalyScoring ?? disabledAnomalyScoring(now);
  const holders = deps.database ? createHoldersService(deps.database.db, schemas, now) : undefined;
  const notificationStats = deps.notificationStats ?? createNotificationStats();
  const credentials =
    deps.database && keyStore
      ? createCredentialsService(deps.database.db, schemas, {
          keyStore,
          publicBaseUrl: config.PUBLIC_BASE_URL,
          now,
          ...(deps.statusEvents
            ? {
                events: createStatusAnnouncer({
                  publisher: deps.statusEvents,
                  stats: notificationStats,
                  logger: logger.child({ component: 'status-events' }),
                }),
              }
            : {}),
        })
      : undefined;
  const credentialStatus = deps.database
    ? createCredentialStatusService(deps.database.db, { now })
    : undefined;
  const statusResponses =
    deps.database && keyStore && credentialStatus
      ? createStatusResponseService(deps.database.db, {
          status: credentialStatus,
          keyStore,
          publicBaseUrl: config.PUBLIC_BASE_URL,
          now,
        })
      : undefined;
  const dashboard = deps.database ? createDashboardService(deps.database.db, { now }) : undefined;
  const verifierProfiles = deps.database
    ? createVerifierProfileService(deps.database.db, {
        publicBaseUrl: config.PUBLIC_BASE_URL,
        now,
      })
    : undefined;
  const templates = deps.database
    ? createTemplatesService(deps.database.db, schemas, { now })
    : undefined;
  const verifierKeys =
    deps.database && keyStore
      ? createVerifierKeysService(deps.database.db, { keyStore })
      : undefined;
  const verifierMetadata =
    deps.database && keyStore && verifierKeys
      ? createVerifierMetadataService(deps.database.db, {
          keys: verifierKeys,
          keyStore,
          publicBaseUrl: config.PUBLIC_BASE_URL,
          now,
        })
      : undefined;
  const verificationSessions =
    deps.database && keyStore && templates && verifierMetadata && credentialStatus
      ? createVerificationSessionsService(deps.database.db, {
          templates,
          signer: createRequestObjectSigner(deps.database.db, {
            keyStore,
            metadata: verifierMetadata,
            publicBaseUrl: config.PUBLIC_BASE_URL,
            now,
          }),
          keyStore,
          credentialStatus,
          publicBaseUrl: config.PUBLIC_BASE_URL,
          ttlSeconds: config.VERIFICATION_SESSION_TTL_SECONDS,
          statusMaxAgeSeconds: config.STATUS_MAX_AGE_SECONDS,
          retentionHours: config.VERIFICATION_RESULT_RETENTION_HOURS,
          now,
          anomalyScoring,
          ...(deps.verification?.presentationDeps
            ? { presentationDeps: deps.verification.presentationDeps }
            : {}),
          ...(deps.verification?.timeoutMs === undefined
            ? {}
            : { verificationTimeoutMs: deps.verification.timeoutMs }),
          // an event written on its own failed (Decision 062): the type and the error's class, never data
          onEventFailure: (eventType, error) =>
            logger.warn(
              {
                eventType,
                errorClass: error instanceof Error ? error.constructor.name : typeof error,
              },
              'Verification event not recorded',
            ),
        })
      : undefined;
  // network hints (Decision 063): keyed with a day key of the key store's NETWORK_HINT_DATA_KEY; none without a key store
  const networkHint = keyStore
    ? createNetworkHinter(() => keyStore.getDataKey(NETWORK_HINT_DATA_KEY))
    : undefined;
  const verificationResults =
    deps.database && templates && verificationSessions
      ? createVerificationResultsService(deps.database.db, {
          templates,
          currentStatus: (staff, sessionId) => verificationSessions.currentState(staff, sessionId),
          dataKey: () => keyStore!.getDataKey(VERIFICATION_DATA_KEY),
          dataKeyByKid: (kid) => keyStore!.findDataKey(VERIFICATION_DATA_KEY, kid),
          now,
        })
      : undefined;
  const credentialOffers = deps.database
    ? createCredentialOffersService(deps.database.db, {
        ttlSeconds: config.CREDENTIAL_OFFER_TTL_SECONDS,
        publicBaseUrl: config.PUBLIC_BASE_URL,
        now,
      })
    : undefined;
  // The recovery request mailbox of a new phone (Decision 091): offers attached encrypted with a data key
  const recoveryRequests =
    deps.database && credentialOffers
      ? createRecoveryRequestsService(deps.database.db, {
          offers: credentialOffers,
          publicBaseUrl: config.PUBLIC_BASE_URL,
          ttlHours: config.RECOVERY_REQUEST_TTL_HOURS,
          now,
          ...(keyStore ? { dataKey: () => keyStore.getDataKey(RECOVERY_MAILBOX_DATA_KEY) } : {}),
          onWarning: (message, errorClass) => logger.warn({ errorClass }, message),
        })
      : undefined;
  // Lost-device recovery (Decisions 085-087): its approval revokes, deactivates and offers in one transaction
  const recoveryCases =
    deps.database && credentials && credentialOffers
      ? createRecoveryCasesService(deps.database.db, {
          credentials,
          offers: credentialOffers,
          ttlHours: config.RECOVERY_CASE_TTL_HOURS,
          now,
          ...(recoveryRequests ? { requests: recoveryRequests } : {}),
        })
      : undefined;
  // DEV ONLY (remove in Sprint 2 with wallet redemption): one warning when the app is built,
  // so an enabled simulated-redemption route is never silent
  const devSimulateRedemption =
    config.NODE_ENV !== 'production' && config.DEV_SIMULATE_REDEMPTION && credentials !== undefined;
  if (devSimulateRedemption) {
    logger.warn(
      {
        routes: [
          `${API_PREFIX}/dev/credentials/:credentialId/simulate-redemption`,
          `${API_PREFIX}/dev/credentials/:credentialId/simulate-expiry`,
        ],
      },
      'DEV_SIMULATE_REDEMPTION=true – development-only simulated redemption and expiry routes are enabled (remove in Sprint 2)',
    );
  }
  // 5. Routes: wallets first (they parse their own bodies), then JSON parsing for the API
  const issuanceMetadata = deps.database
    ? createOpenId4VciMetadataService(deps.database.db, schemas, {
        publicBaseUrl: config.PUBLIC_BASE_URL,
      })
    : undefined;
  const issuance =
    deps.database && credentials && credentialOffers
      ? createOpenId4VciService(deps.database.db, {
          publicBaseUrl: config.PUBLIC_BASE_URL,
          offers: credentialOffers,
          credentials,
          now,
          ...(recoveryCases ? { onFirstDelivery: recoveryCases.recordRedemption } : {}),
        })
      : undefined;
  app.use(
    openId4VciRouter({
      rateLimit: {
        max: config.ISSUANCE_RATE_LIMIT_MAX,
        windowMinutes: config.ISSUANCE_RATE_LIMIT_WINDOW_MINUTES,
      },
      ...(issuanceMetadata ? { metadata: issuanceMetadata } : {}),
      ...(issuance ? { issuance } : {}),
    }),
  );
  app.use(
    issuerStatusRouter({
      rateLimit: {
        max: config.STATUS_RATE_LIMIT_MAX,
        windowMinutes: config.STATUS_RATE_LIMIT_WINDOW_MINUTES,
      },
      ...(statusResponses ? { responses: statusResponses } : {}),
    }),
  );
  app.use(verifierMetadataRouter(verifierMetadata ? { metadata: verifierMetadata } : {}));
  app.use(
    verificationsRouter({
      rateLimit: {
        max: config.VERIFICATION_RATE_LIMIT_MAX,
        windowMinutes: config.VERIFICATION_RATE_LIMIT_WINDOW_MINUTES,
      },
      serverTiming: config.VERIFICATION_SERVER_TIMING,
      ...(verificationSessions ? { sessions: verificationSessions } : {}),
      ...(networkHint ? { networkHint } : {}),
      now,
    }),
  );
  app.use(express.json({ limit: config.REQUEST_BODY_LIMIT }));
  app.use(
    API_PREFIX,
    apiRouter({
      now,
      notificationStats,
      anomalyScoring,
      version: APP_VERSION,
      environment: config.NODE_ENV,
      auth,
      loginRateLimit: {
        max: config.LOGIN_RATE_LIMIT_MAX,
        windowMinutes: config.LOGIN_RATE_LIMIT_WINDOW_MINUTES,
      },
      ...(deps.database ? { database: deps.database } : {}),
      ...(keyStore ? { keyStore } : {}),
      ...(authService ? { authService } : {}),
      ...(issuerKeys ? { issuerKeys } : {}),
      ...(holders ? { holders } : {}),
      ...(credentials ? { credentials } : {}),
      ...(credentialOffers ? { credentialOffers } : {}),
      ...(recoveryCases ? { recoveryCases } : {}),
      ...(recoveryRequests ? { recoveryRequests } : {}),
      ...(credentialStatus ? { credentialStatus } : {}),
      ...(dashboard ? { dashboard } : {}),
      publicBaseUrl: config.PUBLIC_BASE_URL,
      ...(verifierKeys ? { verifierKeys } : {}),
      ...(verifierProfiles ? { verifierProfiles } : {}),
      ...(templates ? { templates } : {}),
      ...(verificationSessions ? { verificationSessions } : {}),
      ...(verificationResults ? { verificationResults } : {}),
      statusRateLimit: {
        max: config.STATUS_RATE_LIMIT_MAX,
        windowMinutes: config.STATUS_RATE_LIMIT_WINDOW_MINUTES,
      },
      recoveryRateLimit: {
        max: config.RECOVERY_RATE_LIMIT_MAX,
        windowMinutes: config.RECOVERY_RATE_LIMIT_WINDOW_MINUTES,
      },
      recoveryRequestRateLimit: {
        max: config.RECOVERY_REQUEST_RATE_LIMIT_MAX,
        windowMinutes: config.RECOVERY_REQUEST_RATE_LIMIT_WINDOW_MINUTES,
      },
      devSimulateRedemption,
      verifierStatusRateLimitMax: config.VERIFIER_STATUS_RATE_LIMIT_MAX,
    }),
  );

  // 6. Unknown routes and all errors
  app.use(notFoundHandler);
  app.use(createErrorHandler({ exposeInternalErrors: config.NODE_ENV === 'development' }));

  return app;
}
