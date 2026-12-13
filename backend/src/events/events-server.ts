/**
 * The live status channel for wallets: a WebSocket at <issuer identifier>/events (Decision 034,
 * docs/api/status-events-api.md).
 *
 *   server → { type: 'challenge', nonce }
 *   wallet → { type: 'subscribe', subscriptions: [{ credentialId, proof }] }     once, within 10 s
 *   server → { type: 'subscribed', accepted, rejected[, deactivated] }
 *   server → { type: 'status-changed', credentialId }                            from then on
 *   wallet → { type: 'ping' }   server → { type: 'pong' }                        every 30 s, once subscribed
 *
 * - PUSH TRIGGERS PULL: an event is a hint without content; the wallet then asks for the signed status.
 * - A subscription needs a proof of the credential's holder key; everything else is "rejected",
 *   identically, so that nobody learns whether a credential exists.
 * - A proof by a key that a recovery case DEACTIVATED (Decision 086) is refused too, and its credential id is
 *   listed in `deactivated`: only the holder of that key can learn it (the proof shows it holds the key), so the
 *   old phone can say "this device was reported lost" (Decision 087). The member is absent when the list is empty.
 * - Attached to the HTTP server, next to Express: an upgrade request never reaches the app.
 * - Credential ids are logged at debug only; nonces, proofs, messages and IP addresses never.
 */
import { randomBytes } from 'node:crypto';
import { STATUS_CODES, type IncomingMessage, type Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { and, eq, inArray, isNotNull, ne } from 'drizzle-orm';
import { ipKeyGenerator, MemoryStore } from 'express-rate-limit';
import type { Logger } from 'pino';
import { WebSocket, WebSocketServer, type RawData } from 'ws';
import { z } from 'zod';
import type { Db } from '../db/client.js';
import { credentialRecords, holderKeyDeactivations, issuers } from '../db/schema.js';
import { issuerIdentifier } from '../lib/issuer-identifier.js';
import type { StatusEvents } from './status-events.js';
import { verifySubscription } from './subscription-proof.js';

const EVENTS_PATH = /^\/api\/v1\/issuers\/([a-z0-9-]{3,40})\/events$/;

export const MAX_SUBSCRIPTIONS = 50;
/** 50 proofs of about 0.7 KB. */
const MAX_MESSAGE_BYTES = 64 * 1024;
const MISSED_PONGS = 2;
const CLOSE_WAIT_MS = 2_000;

/** WebSocket close codes (RFC 6455 section 7.4.1). */
const GOING_AWAY = 1001;
const POLICY_VIOLATION = 1008;
const INTERNAL_ERROR = 1011;

/** Every wait of the channel; tests shorten them. */
export const EVENT_TIMINGS = {
  /** A connection without an accepted subscription is closed after this. */
  subscribeMs: 10_000,
  /** How long the challenge may be answered. */
  nonceMs: 60_000,
  pingMs: 30_000,
  /** A wallet pings every 30 s; one that does it more often than this is cut off. */
  minClientPingMs: 5_000,
};

const pingSchema = z.strictObject({ type: z.literal('ping') });

const subscribeSchema = z.object({
  type: z.literal('subscribe'),
  // what is wrong with one entry is that entry's rejection, not the message's
  subscriptions: z.array(z.unknown()).min(1).max(MAX_SUBSCRIPTIONS),
});

export interface StatusEventsServerOptions {
  db: Db;
  events: StatusEvents;
  publicBaseUrl: string;
  logger: Logger;
  limits: {
    connectionsPerIp: number;
    connections: number;
    /** New connections per IP per window: every one can cost 50 signature checks and a query. */
    attempts: { max: number; windowMinutes: number };
  };
  now?: () => Date;
  timings?: Partial<typeof EVENT_TIMINGS>;
}

export interface StatusEventsServer {
  connections(): number;
  /** Refuses new connections, closes all (1001) and resolves when they are gone (at most 2 s). */
  close(): Promise<void>;
}

/** The issuer of a request for the channel. */
const eventsIssuer = (request: IncomingMessage): string | undefined =>
  EVENTS_PATH.exec((request.url ?? '').split('?')[0]!)?.[1];

/** Answers an upgrade request with an HTTP error. */
function refuse(socket: Duplex, status: number): void {
  socket.once('finish', () => socket.destroy());
  socket.end(
    `HTTP/1.1 ${status} ${STATUS_CODES[status]}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`,
  );
}

export function attachStatusEvents(
  server: Server,
  options: StatusEventsServerOptions,
): StatusEventsServer {
  const { db, events, limits } = options;
  const logger = options.logger.child({ component: 'status-events' });
  const now = options.now ?? (() => new Date());
  const timings = { ...EVENT_TIMINGS, ...options.timings };
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_MESSAGE_BYTES,
    perMessageDeflate: false, // messages are tiny; compression is memory per connection
    // how long a client may take to answer a close (@types/ws does not have it yet)
    ...({ closeTimeout: CLOSE_WAIT_MS } as object),
  });
  let closing = false;

  // --- Limits ------------------------------------------------------------------------------------
  let open = 0;
  const perIp = new Map<string, number>();
  const attempts = new MemoryStore();
  attempts.init({ windowMs: limits.attempts.windowMinutes * 60_000 } as never);

  /** Counts the socket until it closes; false = too many. */
  function reserve(socket: Duplex, ip: string): boolean {
    const mine = perIp.get(ip) ?? 0;
    if (mine >= limits.connectionsPerIp || open >= limits.connections) return false;
    open += 1;
    perIp.set(ip, mine + 1);
    socket.once('close', () => {
      open -= 1;
      const left = (perIp.get(ip) ?? 1) - 1;
      if (left > 0) perIp.set(ip, left);
      else perIp.delete(ip);
    });
    return true;
  }

  // --- Upgrade -----------------------------------------------------------------------------------
  async function upgrade(request: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
    const issuerId = eventsIssuer(request);
    if (issuerId === undefined) return refuse(socket, 404);
    if (closing) return refuse(socket, 503);
    const address = request.socket.remoteAddress;
    if (!address) return refuse(socket, 400); // gone already
    const ip = ipKeyGenerator(address.replace(/^::ffff:/, ''));
    if (!reserve(socket, ip)) return tooMany(socket, issuerId);
    const { totalHits } = await attempts.increment(ip);
    if (totalHits > limits.attempts.max) return tooMany(socket, issuerId);
    const [issuer] = await db
      .select({ id: issuers.id })
      .from(issuers)
      .where(eq(issuers.id, issuerId));
    if (!issuer) return refuse(socket, 404);
    if (closing) return refuse(socket, 503);
    wss.handleUpgrade(request, socket, head, (ws) => connected(ws, issuer.id));
  }
  function tooMany(socket: Duplex, issuerId: string): void {
    logger.warn({ issuerId }, 'Too many status event connections'); // never the address
    refuse(socket, 429);
  }

  const onUpgrade = (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    socket.on('error', () => undefined); // a reset before or during the handshake
    upgrade(request, socket, head).catch((err: unknown) => {
      logger.error({ errorName: err instanceof Error ? err.name : typeof err }, 'Upgrade failed');
      refuse(socket, 500);
    });
  };
  server.on('upgrade', onUpgrade);
  // With an 'upgrade' listener Node hands it EVERY request that asks for an upgrade (curl's h2c, for
  // example). Where Node has this (24 and later), only those for the channel; the app answers the rest
  Object.assign(server, {
    shouldUpgradeCallback: (request: IncomingMessage) => eventsIssuer(request) !== undefined,
  });

  // --- Totals ------------------------------------------------------------------------------------
  // Of the whole server, for its operator, in the debug log only and never with an id or an issuer. Nothing outside
  // this function can read them: staff must not (Decision 036)
  const totals = { deliveriesAttempted: 0, deliveryFailures: 0 };
  let logged = '';
  function logTotals(): void {
    const current = { ...totals, connections: wss.clients.size };
    const text = JSON.stringify(current);
    if (text === logged) return;
    logged = text;
    logger.debug(current, 'Status channel totals');
  }

  // --- One connection ----------------------------------------------------------------------------
  const missedPongs = new WeakMap<WebSocket, number>();

  function connected(ws: WebSocket, issuerId: string): void {
    const nonce = randomBytes(32).toString('base64url');
    const expiresAt = now().getTime() + timings.nonceMs;
    const unsubscribe: (() => void)[] = [];
    let answered = false;
    let live = false;
    let lastPing = -Infinity;

    missedPongs.set(ws, 0);
    const deadline = setTimeout(
      () => ws.close(POLICY_VIOLATION, 'no subscription'),
      timings.subscribeMs,
    );
    ws.on('pong', () => missedPongs.set(ws, 0));
    ws.on('error', () => undefined); // a protocol error; 'close' follows
    ws.on('close', () => {
      clearTimeout(deadline);
      for (const end of unsubscribe) end();
      logger.debug({ issuerId }, 'Status event connection closed');
    });

    const changed = (credentialId: string) => {
      totals.deliveriesAttempted += 1;
      // a connection that is closing, or breaks while it is written to, reports it here
      ws.send(JSON.stringify({ type: 'status-changed', credentialId }), (err) => {
        if (err) totals.deliveryFailures += 1;
        else logger.debug({ issuerId, credentialId }, 'Status event sent');
      });
    };

    async function subscribe(data: RawData, isBinary: boolean): Promise<void> {
      const message = subscribeSchema.safeParse(isBinary ? null : parseJson(data));
      if (!message.success) return ws.close(POLICY_VIOLATION, 'invalid message');
      const { subscriptions } = message.data;
      const at = now();
      const fresh = at.getTime() < expiresAt;
      const checked = await Promise.all(
        subscriptions.map((entry) =>
          fresh
            ? verifySubscription(entry, {
                audience: issuerIdentifier(options.publicBaseUrl, issuerId),
                nonce,
                now: at,
              })
            : null,
        ),
      );
      const { accepted, deactivated } = await allowed(
        issuerId,
        checked.filter((entry) => entry !== null),
      );
      // closed meanwhile, by the wallet or by the deadline
      if (ws.readyState !== WebSocket.OPEN) return;
      for (const id of accepted) unsubscribe.push(events.subscribe(id, changed));
      const rejected = subscriptions.length - accepted.size - deactivated.length;
      ws.send(
        JSON.stringify({
          type: 'subscribed',
          accepted: accepted.size,
          rejected,
          ...(deactivated.length > 0 ? { deactivated } : {}),
        }),
      );
      logger.debug(
        { issuerId, credentialIds: [...accepted], rejected, deactivated: deactivated.length },
        'Status subscription',
      );
      live = accepted.size > 0;
      if (live) clearTimeout(deadline);
      else ws.close(POLICY_VIOLATION, 'no subscription');
    }

    ws.on('message', (data, isBinary) => {
      // the nonce is single use: one subscribe message per connection. After it only pings, and only once
      // something is subscribed: a ping before that closes the connection like any other message
      if (answered) {
        const at = performance.now();
        const ping = live && !isBinary && pingSchema.safeParse(parseJson(data)).success;
        if (!ping || at - lastPing < timings.minClientPingMs) {
          return ws.close(POLICY_VIOLATION, 'unexpected message');
        }
        lastPing = at;
        return ws.send('{"type":"pong"}');
      }
      answered = true;
      subscribe(data, isBinary).catch((err: unknown) => {
        logger.error(
          { issuerId, errorName: err instanceof Error ? err.name : typeof err },
          'Status subscription failed',
        );
        ws.close(INTERNAL_ERROR);
      });
    });
    ws.send(JSON.stringify({ type: 'challenge', nonce }));
    logger.debug({ issuerId }, 'Status event connection opened');
  }

  /**
   * The credentials that may be subscribed to: of this issuer, signed (not pending, nor revoked while
   * pending), and bound to the key of the proof, unless that key was deactivated by this issuer's recovery case
   * (then `deactivated`, in the order asked). Two queries for all, whatever the ids are.
   */
  async function allowed(
    issuerId: string,
    entries: { credentialId: string; thumbprint: string }[],
  ): Promise<{ accepted: Set<string>; deactivated: string[] }> {
    if (entries.length === 0) return { accepted: new Set(), deactivated: [] };
    const rows = await db
      .select({ id: credentialRecords.id, thumbprint: credentialRecords.holderKeyThumbprint })
      .from(credentialRecords)
      .where(
        and(
          eq(credentialRecords.issuerId, issuerId),
          inArray(
            credentialRecords.id,
            entries.map(({ credentialId }) => credentialId),
          ),
          ne(credentialRecords.status, 'pending'),
          isNotNull(credentialRecords.issuedAt),
        ),
      );
    const bound = new Map(rows.map((row) => [row.id, row.thumbprint]));
    const proven = entries.filter(
      ({ credentialId, thumbprint }) => bound.get(credentialId) === thumbprint,
    );
    const off =
      proven.length === 0
        ? new Set<string>()
        : new Set(
            (
              await db
                .select({ thumbprint: holderKeyDeactivations.keyThumbprint })
                .from(holderKeyDeactivations)
                .where(
                  and(
                    eq(holderKeyDeactivations.orgId, issuerId),
                    inArray(
                      holderKeyDeactivations.keyThumbprint,
                      proven.map(({ thumbprint }) => thumbprint),
                    ),
                  ),
                )
            ).map((row) => row.thumbprint),
          );
    const deactivated = [
      ...new Set(proven.filter(({ thumbprint }) => off.has(thumbprint)).map((e) => e.credentialId)),
    ];
    return {
      accepted: new Set(
        proven.filter(({ thumbprint }) => !off.has(thumbprint)).map((e) => e.credentialId),
      ),
      deactivated,
    };
  }

  // --- Heartbeat and shutdown --------------------------------------------------------------------
  const heartbeat = setInterval(() => {
    logTotals();
    for (const ws of wss.clients) {
      const missed = missedPongs.get(ws) ?? 0;
      if (missed >= MISSED_PONGS) {
        ws.terminate();
        continue;
      }
      missedPongs.set(ws, missed + 1); // until the pong
      ws.ping();
    }
  }, timings.pingMs);
  heartbeat.unref();

  return {
    connections: () => wss.clients.size,
    async close() {
      closing = true;
      clearInterval(heartbeat);
      attempts.shutdown();
      const clients = [...wss.clients];
      const gone = clients.map((ws) => new Promise((resolve) => ws.once('close', resolve)));
      for (const ws of clients) ws.close(GOING_AWAY, 'server shutting down');
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        Promise.all(gone),
        new Promise((resolve) => (timer = setTimeout(resolve, CLOSE_WAIT_MS))),
      ]);
      clearTimeout(timer);
      for (const ws of clients) ws.terminate();
      wss.close();
    },
  };
}

function parseJson(data: RawData): unknown {
  try {
    return JSON.parse((data as Buffer).toString('utf8')) as unknown;
  } catch {
    return null;
  }
}
