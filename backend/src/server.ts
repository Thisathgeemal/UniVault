/**
 * Entry point: loads backend/.env, validates configuration, starts the HTTP
 * server and shuts it down cleanly on Ctrl+C or a stop signal.
 *
 *   npm run dev    – development (restarts on file changes)
 *   npm start      – production (after npm run build)
 */
import 'dotenv/config';
import type { Server } from 'node:http';
import { createApp } from './app.js';
import { ConfigError, loadConfig, type AppConfig } from './config/env.js';
import { createDatabase } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import { attachStatusEvents } from './events/events-server.js';
import { createInProcessStatusEvents } from './events/status-events.js';
import { keyStoreFromConfig } from './keys/key-store.js';
import { checkIssuerKeysAtStartup } from './keys/startup-check.js';
import { createLogger } from './lib/logger.js';
import { startDisclosurePurge } from './services/disclosure-purge.js';
import { createAiClient } from './services/ai-client.js';
import { createAnomalyScoring } from './services/anomaly-scoring.js';
import { purgeVerificationEvents } from './services/verification-events.js';
import { purgeCredentialActivity } from './services/credential-activity.js';
import { purgeExpiredDisclosures } from './services/verification-results.service.js';
import { purgeRecoveryRequests } from './services/recovery-requests.service.js';

function readConfig(): AppConfig {
  try {
    return loadConfig();
  } catch (err) {
    if (err instanceof ConfigError) {
      console.error(`\n${err.message}\n\nCheck backend/.env against backend/.env.example.\n`);
      process.exit(1);
    }
    throw err;
  }
}

const config = readConfig();
const logger = createLogger(config);
if (config.JWT_SECRET_IS_EPHEMERAL) {
  logger.warn(
    'JWT_SECRET is not set – using a temporary secret; staff will be signed out on every restart',
  );
}

const database = await createDatabase(config.DATABASE_URL);
if (config.DB_AUTO_MIGRATE) {
  const migrations = await runMigrations(database);
  if (migrations.applied.length)
    logger.info({ applied: migrations.applied }, 'Database migrations applied');
}
logger.info(`Database connected (${database.driver})`);
{
  // Disclosed claims of verifications past their retention (Decision 043; also deleted lazily on every read). Without
  // migrations the table may not be there yet: then there is nothing to delete
  const purged = await purgeExpiredDisclosures(database.db, new Date()).catch(() => null);
  if (purged) logger.info({ purged }, 'Expired verification disclosures deleted');
  // and verification events past VERIFICATION_EVENT_RETENTION_DAYS (Decision 062), checkpoints kept
  const cutoff = new Date(Date.now() - config.VERIFICATION_EVENT_RETENTION_DAYS * 86_400_000);
  const events = await purgeVerificationEvents(database.db, cutoff).catch(() => null);
  if (events) logger.info({ purged: events }, 'Verification events past their retention deleted');
  // and credential activity older than 24 hours (Decision 071)
  const activity = await purgeCredentialActivity(database.db, new Date()).catch(() => null);
  if (activity)
    logger.info({ purged: activity }, 'Credential activity older than 24 hours deleted');
  // and recovery requests past their time (Decision 091)
  const requests = await purgeRecoveryRequests(database.db, new Date()).catch(() => null);
  if (requests) logger.info({ expired: requests }, 'Recovery requests past their time expired');
}

// Issuer signing keys: load and check every active key before accepting requests (Decision 014).
// Strict (always in production): any failure stops the server here, before listening.
const keyStore = keyStoreFromConfig(database.db, config);
const keyCheck = await checkIssuerKeysAtStartup(keyStore, {
  strict: config.ISSUER_KEYS_STRICT_STARTUP,
  production: config.NODE_ENV === 'production',
  logger,
});
if (!keyCheck.ok) {
  await database.close();
  // Let the log line reach stdout before exiting
  await new Promise((resolve) => setTimeout(resolve, 50));
  process.exit(1);
}

// The scheduled purge (Decision 054): hourly by default, in addition to the start-up and lazy purges
const disclosurePurge = startDisclosurePurge({
  db: database.db,
  intervalMinutes: config.VERIFICATION_PURGE_INTERVAL_MINUTES,
  eventRetentionDays: config.VERIFICATION_EVENT_RETENTION_DAYS,
  logger,
});

// The AI anomaly service (Decisions 082-084): advisory scoring, never blocks start-up (the first health probe runs in the
// background) and never changes a verification outcome. Off: results are stored as Not Scored (disabled)
const anomalyScoring =
  config.AI_SCORING_ENABLED && config.AI_SERVICE_URL && config.AI_SERVICE_TOKEN
    ? createAnomalyScoring({
        db: database.db,
        client: createAiClient({
          url: config.AI_SERVICE_URL,
          token: config.AI_SERVICE_TOKEN,
          timeoutMs: config.AI_SERVICE_TIMEOUT_MS,
          failureThreshold: config.AI_CIRCUIT_FAILURE_THRESHOLD,
          openMs: config.AI_CIRCUIT_OPEN_MS,
          logger,
        }),
        logger,
        now: () => new Date(),
        probeIntervalMs: config.AI_HEALTH_PROBE_INTERVAL_MS,
      })
    : undefined;
logger.info(
  anomalyScoring
    ? {
        ai: 'enabled',
        // the host only: never a path, query or userinfo of the URL, never the token
        host: new URL(config.AI_SERVICE_URL!).host,
        timeoutMs: config.AI_SERVICE_TIMEOUT_MS,
        circuit: {
          failures: config.AI_CIRCUIT_FAILURE_THRESHOLD,
          openMs: config.AI_CIRCUIT_OPEN_MS,
        },
      }
    : { ai: 'disabled' },
  anomalyScoring
    ? 'AI anomaly scoring enabled (advisory)'
    : 'AI anomaly scoring disabled: verification results are stored as Not Scored (disabled)',
);

const statusEvents = createInProcessStatusEvents();
const app = createApp(config, logger, {
  database,
  keyStore,
  statusEvents,
  ...(anomalyScoring ? { anomalyScoring } : {}),
});

const server: Server = app.listen(config.PORT, () => {
  logger.info(
    { port: config.PORT, corsOrigins: config.CORS_ORIGINS },
    `UniVault backend listening on http://localhost:${config.PORT}/api/v1`,
  );
});

// The wallets' live status channel (Decision 034): WebSocket upgrades on the same port
const eventsServer = attachStatusEvents(server, {
  db: database.db,
  events: statusEvents,
  publicBaseUrl: config.PUBLIC_BASE_URL,
  logger,
  limits: {
    connectionsPerIp: config.EVENTS_MAX_CONNECTIONS_PER_IP,
    connections: config.EVENTS_MAX_CONNECTIONS,
    attempts: {
      max: config.STATUS_RATE_LIMIT_MAX,
      windowMinutes: config.STATUS_RATE_LIMIT_WINDOW_MINUTES,
    },
  },
});

server.on('error', (err: NodeJS.ErrnoException) => {
  if (err.code === 'EADDRINUSE') {
    logger.fatal(`Port ${config.PORT} is already in use – stop the other process or change PORT`);
  } else {
    logger.fatal({ err }, 'Server failed to start');
  }
  process.exit(1);
});

function shutdown(signal: string): void {
  logger.info(`${signal} received – shutting down`);
  // server.close() waits for open sockets, so the WebSockets are closed too
  void eventsServer.close();
  server.close(() => {
    // the purge first: a run in progress finishes before the database closes
    void disclosurePurge
      .stop()
      // background scores in progress finish (their transactions) before the database closes
      .then(() => anomalyScoring?.stop())
      .then(() => database.close())
      .finally(() => {
        logger.info('Server stopped');
        process.exit(0);
      });
  });
  // Force exit if connections do not close in time
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
