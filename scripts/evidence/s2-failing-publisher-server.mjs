/**
 * EVIDENCE ONLY (started by s2-portal-notifications.ps1 with tsx): the real application and the real channel, with a
 * publisher that always throws. The production server has no switch for this, on purpose.
 */
import { createApp } from '../../backend/src/app.ts';
import { loadConfig } from '../../backend/src/config/env.ts';
import { createDatabase } from '../../backend/src/db/client.ts';
import { attachStatusEvents } from '../../backend/src/events/events-server.ts';
import { createInProcessStatusEvents } from '../../backend/src/events/status-events.ts';
import { keyStoreFromConfig } from '../../backend/src/keys/key-store.ts';
import { createLogger } from '../../backend/src/lib/logger.ts';

class BrokerDownError extends Error {}

const config = loadConfig();
const logger = createLogger(config);
const database = await createDatabase(config.DATABASE_URL);
const events = createInProcessStatusEvents();
const app = createApp(config, logger, {
  database,
  keyStore: keyStoreFromConfig(database.db, config),
  statusEvents: {
    publish(credentialId) {
      throw new BrokerDownError(`cannot publish ${credentialId}`);
    },
  },
});
const server = app.listen(config.PORT, () => logger.info('UniVault backend listening (evidence)'));
attachStatusEvents(server, {
  db: database.db,
  events,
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
