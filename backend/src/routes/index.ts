import { Router } from 'express';
import type { AuthService } from '../auth/auth-service.js';
import type { PortalAuthMiddleware } from '../auth/middleware.js';
import type { Database } from '../db/client.js';
import type { NotificationStats } from '../events/notification-stats.js';
import type { KeyStore } from '../keys/key-store.js';
import type { CredentialOffersService } from '../services/credential-offers.service.js';
import type { CredentialStatusService } from '../services/credential-status.js';
import type { CredentialsService } from '../services/credentials.service.js';
import type { DashboardService } from '../services/dashboard.service.js';
import type { HoldersService } from '../services/holders.service.js';
import type { IssuerKeysService } from '../services/issuer-keys.service.js';
import type { RecoveryCasesService } from '../services/recovery-cases.service.js';
import type { RecoveryRequestsService } from '../services/recovery-requests.service.js';
import type { AnomalyScoring } from '../services/anomaly-scoring.js';
import type { VerificationResultsService } from '../services/verification-results.service.js';
import type { VerificationSessionsService } from '../services/verification-sessions.service.js';
import type { TemplatesService } from '../services/templates.service.js';
import type { VerifierKeysService } from '../services/verifier-keys.service.js';
import type { VerifierProfileService } from '../services/verifier-profile.service.js';
import { authRouter } from './auth.routes.js';
import { credentialOffersRouter } from './credential-offers.routes.js';
import { credentialSchemasRouter } from './credential-schemas.routes.js';
import { credentialsRouter } from './credentials.routes.js';
import { dashboardRouter } from './dashboard.routes.js';
import { devRouter } from './dev.routes.js';
import { healthRouter } from './health.routes.js';
import { holdersRouter } from './holders.routes.js';
import { issuersRouter } from './issuers.routes.js';
import { recoveryCasesRouter } from './recovery-cases.routes.js';
import { staffRouter } from './staff.routes.js';
import { statusRouter } from './status.routes.js';
import { verifierRouter } from './verifier.routes.js';
import { walletRecoveryRouter } from './wallet-recovery.routes.js';

export interface ApiRouterDeps {
  version: string;
  environment: string;
  database?: Database;
  keyStore?: KeyStore;
  authService?: AuthService;
  issuerKeys?: IssuerKeysService;
  holders?: HoldersService;
  credentials?: CredentialsService;
  credentialOffers?: CredentialOffersService;
  recoveryCases?: RecoveryCasesService;
  recoveryRequests?: RecoveryRequestsService;
  credentialStatus?: CredentialStatusService;
  dashboard?: DashboardService;
  verifierProfiles?: VerifierProfileService;
  verifierKeys?: VerifierKeysService;
  templates?: TemplatesService;
  verificationSessions?: VerificationSessionsService;
  verificationResults?: VerificationResultsService;
  publicBaseUrl: string;
  auth: PortalAuthMiddleware;
  loginRateLimit: { max: number; windowMinutes: number };
  statusRateLimit: { max: number; windowMinutes: number };
  /** /recovery-cases per staff member (Decision 085). */
  recoveryRateLimit: { max: number; windowMinutes: number };
  /** /wallet/recovery-requests per IP address (Decision 091). */
  recoveryRequestRateLimit: { max: number; windowMinutes: number };
  now: () => Date;
  notificationStats: NotificationStats;
  /** For /health's ai block. */
  anomalyScoring: AnomalyScoring;
  /** Mount the development-only /dev routes (never true in production; see loadConfig). */
  devSimulateRedemption?: boolean;
  /** GET /verifier/sessions/:id/status per staff member and minute. */
  verifierStatusRateLimitMax: number;
}

/** All API routes, mounted under /api/v1 by app.ts. */
export function apiRouter(deps: ApiRouterDeps): Router {
  const router = Router();
  const { issuer } = deps.auth; // every route but /auth and /verifier is public or the issuer portal's
  router.use('/health', healthRouter(deps));
  router.use(
    '/auth',
    authRouter({
      auth: deps.auth.any,
      rateLimit: deps.loginRateLimit,
      ...(deps.authService ? { authService: deps.authService } : {}),
    }),
  );
  router.use(
    '/staff',
    staffRouter({
      auth: issuer,
      now: deps.now,
      ...(deps.database ? { db: deps.database.db } : {}),
    }),
  );
  router.use('/issuers', issuersRouter(issuer, deps.notificationStats, deps.issuerKeys));
  router.use('/holders', holdersRouter(issuer, deps.holders));
  router.use('/credentials', credentialsRouter(issuer, deps.credentials));
  router.use('/credential-schemas', credentialSchemasRouter(issuer, deps.credentials));
  router.use('/dashboard', dashboardRouter(issuer, deps.dashboard));
  router.use('/credential-offers', credentialOffersRouter(issuer, deps.credentialOffers));
  router.use(
    '/recovery-cases',
    recoveryCasesRouter({
      auth: issuer,
      rateLimit: deps.recoveryRateLimit,
      ...(deps.recoveryCases ? { cases: deps.recoveryCases } : {}),
    }),
  );
  router.use(
    '/wallet/recovery-requests',
    walletRecoveryRouter({
      rateLimit: deps.recoveryRequestRateLimit,
      ...(deps.recoveryRequests ? { requests: deps.recoveryRequests } : {}),
    }),
  );
  if (deps.devSimulateRedemption && deps.credentials) {
    router.use('/dev', devRouter(issuer, deps.credentials));
  }
  router.use(
    '/status',
    statusRouter({
      rateLimit: deps.statusRateLimit,
      ...(deps.credentialStatus ? { status: deps.credentialStatus } : {}),
    }),
  );
  router.use(
    '/verifier',
    verifierRouter({
      auth: deps.auth.verifier,
      now: deps.now,
      ...(deps.database ? { db: deps.database.db } : {}),
      publicBaseUrl: deps.publicBaseUrl,
      ...(deps.verifierKeys ? { keys: deps.verifierKeys } : {}),
      ...(deps.verifierProfiles ? { profiles: deps.verifierProfiles } : {}),
      ...(deps.templates ? { templates: deps.templates } : {}),
      ...(deps.verificationSessions ? { sessions: deps.verificationSessions } : {}),
      ...(deps.verificationResults ? { results: deps.verificationResults } : {}),
      statusRateLimit: { max: deps.verifierStatusRateLimitMax, windowMinutes: 1 },
    }),
  );
  return router;
}
