/**
 * One issuer's live status channel (Decision 034, docs/api/status-events-api.md): a WebSocket that says THAT a
 * status changed, never what. The only file that uses WebSocket.
 *
 * - The challenge is answered with one proof per credential, signed by THAT credential's holder key
 *   (keys.ts signJwt; no key ever leaves it). Nonces and proofs exist in memory for that one message.
 * - A message only ever makes the wallet ask for the signed status; nothing else in it is used, and one about a
 *   credential that was not subscribed is ignored.
 * - A connection can die without a word (a phone that changed networks). Once subscribed, the wallet sends
 *   { type: 'ping' } every 30 s; without the issuer's pong within 10 s the connection is given up.
 * - `subscribed` may list credentials whose holder key a recovery case DEACTIVATED (Decision 087): only this wallet can
 *   learn it (its proofs show it holds the keys). They are handed to `onAnswered` before anything else; a channel
 *   with nothing left to listen for then ends without trying again.
 * - Lost connections are tried again: 1 s, doubled up to 60 s, half of it random, so that wallets do not all
 *   come back at once. An issuer without the channel is left alone.
 * - Nothing here logs, stores or throws a value.
 */
import { z } from 'zod';
import { privateHttpOffersAllowed } from '../config/app-info';
import { loadEventsEndpoint } from '../offers/issuer-metadata';
import { getPublicJwk, signJwt } from '../security/keys';

export const SUBSCRIBE_TYP = 'univault-subscribe+jwt';
/** The server's limit per connection. */
export const MAX_SUBSCRIPTIONS = 50;
/** 50 credential ids in `deactivated` fit. */
const MAX_MESSAGE_LENGTH = 4096;
/** From opening the connection to "subscribed". */
export const SUBSCRIBE_TIMEOUT_MS = 15_000;
/** From "subscribed" or the last pong to the next ping. */
export const PING_INTERVAL_MS = 30_000;
export const PONG_TIMEOUT_MS = 10_000;
export const MIN_RECONNECT_MS = 1_000;
export const MAX_RECONNECT_MS = 60_000;
/** A connection that lasted this long starts the delays anew. */
export const STABLE_AFTER_MS = 60_000;

/** Before the next attempt: `failures` in a row, 0 for the first. Jitter, so not a secret: Math.random. */
export function reconnectDelay(failures: number, random: () => number = Math.random): number {
  const delay = Math.min(MAX_RECONNECT_MS, MIN_RECONNECT_MS * 2 ** failures);
  return Math.round(delay / 2 + (random() * delay) / 2);
}

const messageSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('challenge'), nonce: z.string().regex(/^[A-Za-z0-9_-]{22,86}$/) }),
  z.object({
    type: z.literal('subscribed'),
    accepted: z.number().int().min(0),
    rejected: z.number().int().min(0),
    deactivated: z.array(z.string().max(100)).max(MAX_SUBSCRIPTIONS).optional(),
  }),
  z.object({ type: z.literal('status-changed'), credentialId: z.string().max(100) }),
  z.object({ type: z.literal('pong') }),
]);
type Message = z.infer<typeof messageSchema>;

export interface LiveCredential {
  credentialId: string;
  holderKid: string;
}

export interface LiveChannelOptions {
  issuerId: string;
  credentials: readonly LiveCredential[];
  /** On every (re)connect: what changed before is not repeated, so pull now. */
  onSubscribed: () => void;
  onChanged: (credentialId: string) => void;
  /**
   * The issuer answered the subscription: `deactivated` = the subscribed credentials whose holder key it deactivated
   * (lost device, Decision 087), every other one was asked about. Called on every answer, before onSubscribed.
   */
  onAnswered?: (deactivated: readonly string[]) => void;
}

export interface LiveChannel {
  close: () => void;
}

export function openLiveChannel(options: LiveChannelOptions): LiveChannel {
  const credentials = options.credentials.slice(0, MAX_SUBSCRIPTIONS);
  const subscribed = new Set(credentials.map(({ credentialId }) => credentialId));
  const metadata = new AbortController();
  let closed = false;
  let failures = 0;
  let socket: WebSocket | null = null;
  /** When the current connection was subscribed. */
  let liveSince: number | null = null;
  /** The one timer: the next attempt, the deadline of this one, the next ping, or its pong's deadline. */
  let timer: ReturnType<typeof setTimeout> | undefined;

  const again = () => {
    clearTimeout(timer);
    if (closed) return;
    timer = setTimeout(() => void connect(), reconnectDelay(failures));
    failures += 1;
  };

  /** Ends the current connection, if `ws` is it, and plans the next. */
  const lost = (ws: WebSocket) => {
    if (socket !== ws) return;
    if (liveSince !== null && Date.now() - liveSince >= STABLE_AFTER_MS) failures = 0;
    socket = null;
    liveSince = null;
    detach(ws);
    again();
  };

  /** Ends `ws` for good: the channel stays closed until it is opened again. */
  const finished = (ws: WebSocket) => {
    if (socket !== ws) return;
    clearTimeout(timer);
    socket = null;
    liveSince = null;
    detach(ws);
  };

  async function connect(): Promise<void> {
    const found = await loadEventsEndpoint(options.issuerId, {
      allowPrivateHttp: privateHttpOffersAllowed(),
      signal: metadata.signal,
    });
    if (closed) return;
    if (!found.ok) {
      if (found.reason === 'network') again();
      return; // unsupported: this issuer has no channel
    }
    let ws: WebSocket;
    try {
      ws = new WebSocket(found.endpoint);
    } catch {
      return again();
    }
    socket = ws;
    let step: 'challenge' | 'signing' | 'subscribing' | 'live' = 'challenge';
    let waitingForPong = false;
    timer = setTimeout(() => lost(ws), SUBSCRIBE_TIMEOUT_MS);

    /** Subscribed, or a pong came: the connection is alive. */
    const alive = () => {
      waitingForPong = false;
      clearTimeout(timer);
      timer = setTimeout(() => {
        waitingForPong = true;
        timer = setTimeout(() => lost(ws), PONG_TIMEOUT_MS);
        try {
          ws.send('{"type":"ping"}');
        } catch {
          lost(ws);
        }
      }, PING_INTERVAL_MS);
    };

    const receive = async (message: Message): Promise<void> => {
      if (message.type === 'challenge' && step === 'challenge') {
        step = 'signing';
        const subscriptions = await proofs(options.issuerId, credentials, message.nonce);
        if (socket !== ws) return; // closed meanwhile: they are dropped
        if (subscriptions.length === 0) return lost(ws);
        step = 'subscribing';
        ws.send(JSON.stringify({ type: 'subscribe', subscriptions }));
      } else if (message.type === 'subscribed' && step === 'subscribing') {
        const deactivated = (message.deactivated ?? []).filter((id) => subscribed.has(id));
        options.onAnswered?.(deactivated);
        if (message.accepted === 0) {
          // every key deactivated: nothing to listen for, and asking again would change nothing
          if (deactivated.length > 0 && message.rejected === 0) return finished(ws);
          return lost(ws);
        }
        step = 'live';
        liveSince = Date.now();
        alive();
        options.onSubscribed();
      } else if (message.type === 'status-changed' && step === 'live') {
        if (subscribed.has(message.credentialId)) options.onChanged(message.credentialId);
      } else if (message.type === 'pong' && waitingForPong) {
        alive();
      } else {
        lost(ws); // not what the protocol says
      }
    };

    ws.onmessage = (event) => {
      const message = parse(event.data);
      if (message) receive(message).catch(() => lost(ws));
      else lost(ws);
    };
    ws.onerror = () => lost(ws);
    ws.onclose = () => lost(ws);
  }

  void connect();
  return {
    close() {
      closed = true;
      metadata.abort();
      clearTimeout(timer);
      if (socket) detach(socket);
      socket = null;
    },
  };
}

function parse(data: unknown): Message | null {
  if (typeof data !== 'string' || data.length > MAX_MESSAGE_LENGTH) return null;
  try {
    const parsed = messageSchema.safeParse(JSON.parse(data));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** Nothing of this connection is heard any more. */
function detach(ws: WebSocket): void {
  ws.onmessage = null;
  ws.onerror = null;
  ws.onclose = null;
  try {
    ws.close();
  } catch {
    // it was never open
  }
}

/** One proof per credential, by its own key; a credential whose key cannot sign is left out. */
async function proofs(
  issuerId: string,
  credentials: readonly LiveCredential[],
  nonce: string,
): Promise<{ credentialId: string; proof: string }[]> {
  const made: { credentialId: string; proof: string }[] = [];
  for (const { credentialId, holderKid } of credentials) {
    try {
      const { kty, crv, x, y } = await getPublicJwk(holderKid);
      const proof = await signJwt(
        holderKid,
        { typ: SUBSCRIBE_TYP, jwk: { kty, crv, x, y } },
        {
          aud: issuerId,
          credential_id: credentialId,
          nonce,
          iat: Math.floor(Date.now() / 1000),
        },
      );
      made.push({ credentialId, proof });
    } catch {
      // its key is gone: its status is still asked for
    }
  }
  return made;
}
