import { Router } from 'express';
import { z } from 'zod';
import type { VerifierSession } from '../auth/auth-service.js';
import type { VerifierAuthMiddleware } from '../auth/middleware.js';
import { AppError } from '../lib/errors.js';
import { getValidated, validate } from '../middleware/validate.js';
import type { VerificationSessionsService } from '../services/verification-sessions.service.js';
import { verificationSessionParams } from './schemas.js';

const outcomeBody = z.strictObject({
  outcome: z.enum(['verified', 'rejected']),
  reasonCode: z
    .string()
    .regex(/^[a-z][a-z0-9_]{1,39}$/, 'must be a short fixed code')
    .optional(),
});

/**
 * /api/v1/dev/verification-sessions – DEVELOPMENT ONLY (Decision 042). Mounted only when DEV_SIMULATE_VERIFICATION=true
 * and NODE_ENV is not production (loadConfig refuses the flag in production, and the handler refuses again). Verifier
 * portal login (either role), own organisation: another one's session is 404.
 *
 *   POST /:sessionId/simulate-outcome  { outcome: "verified" | "rejected", reasonCode? }
 *     Moves a session in response_received to verified or rejected (reason default `dev_simulated`), so that the
 *     portal's waiting screen can be shown before the backend checks presentations.
 *
 * TODO(verifyPresentation): remove this router, its mount in routes/index.ts, the start-up warning in app.ts,
 * DEV_SIMULATE_VERIFICATION (env.ts, .env.example) and test/dev-verification-routes.test.ts once
 * receiveResponse() checks the vp_token itself.
 */
export function devVerificationRouter(deps: {
  auth: VerifierAuthMiddleware;
  sessions: VerificationSessionsService;
  nodeEnv: string;
}): Router {
  const router = Router();
  router.use(deps.auth.requireAuth, (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  router.post(
    '/:sessionId/simulate-outcome',
    validate({ params: verificationSessionParams, body: outcomeBody }),
    async (req, res) => {
      if (deps.nodeEnv === 'production') throw new AppError(404, 'NOT_FOUND', 'Route not found'); // never, as it is not mounted there
      const staff = (req as { verifier?: VerifierSession }).verifier!;
      const { params, body } = getValidated<{
        params: z.infer<typeof verificationSessionParams>;
        body: z.infer<typeof outcomeBody>;
      }>(res);
      const status = await deps.sessions.simulateOutcome(
        staff,
        params.sessionId,
        body.outcome,
        body.reasonCode,
      );
      req.log?.warn(
        {
          organisationId: staff.organisation.id,
          staffId: staff.id,
          sessionId: status.id,
          to: status.state,
          reasonCode: status.outcome?.reasonCode,
          action: 'simulate-outcome',
        },
        'DEVELOPMENT: verification outcome simulated (no presentation was checked)',
      );
      res.json({ simulated: true, session: status });
    },
  );
  return router;
}
