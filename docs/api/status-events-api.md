# Status Events API (live channel for wallets)

**Sprint:** 2 · **Component:** backend (`src/events/`: `events-server.ts`, `subscription-proof.ts`, `status-events.ts`; attached in `src/server.ts`)
**Requirements:** FR-BAK-01, FR-WAL-03, NFR-01, NFR-08 · **Decisions:**
[036](../dev-log/decisions.md#decision-036-issuers-are-not-told-whether-a-holders-wallet-is-online) (what staff learn),
[034](../dev-log/decisions.md#decision-034-status-notifications-authenticated-websocket-channel-while-the-wallet-is-open--signed-status-pull-expo-push-as-future-work)
**Tests:** `backend/test/status-events.test.ts`, `status-notifications.test.ts`, `issuer-portal/e2e/status-delivery.spec.ts` · **Evidence:** `scripts/evidence/s2-status-events.ps1`, `s2-portal-notifications.ps1`
**Wallet part:** [mobile-wallet.md](../frontend/mobile-wallet.md) section 28 (`wallet/src/status/`); both together: `backend/test/wallet-sync.test.ts`

## 1. Purpose

While the wallet is open it learns at once that the status of one of its credentials changed. The channel says **that** something changed, never
**what**. The wallet then asks for the signed status ([status-api.md](status-api.md) §11) and believes only that: **push triggers pull**.

## 2. Endpoint

```
wss://<host>/api/v1/issuers/<issuerId>/events          (ws:// in development)
```

`<issuer identifier>/events` with the WebSocket scheme (Decision 029), on the same port as the API. Advertised in the issuer metadata as
`univault_events_endpoint`, next to `univault_status_endpoint`: UniVault's own parameter (OpenID4VCI 1.0 section 12.2.4 allows additional ones). The identifier is
`https` in production, so the endpoint is `wss`; TLS ends where it does for the API (the host).

| Handshake                        | Answer                       |
| -------------------------------- | ---------------------------- |
| Known issuer                     | `101 Switching Protocols`    |
| Unknown or malformed issuer      | `404`                        |
| Too many connections (section 6) | `429`                        |
| Shutting down                    | `503`                        |
| Database error                   | `500`                        |
| `GET` without an upgrade         | `404 NOT_FOUND` (API format) |

No login, no cookie, no token; any origin. The authorisation is the proof of each subscription.

```mermaid
sequenceDiagram
    autonumber
    participant W as Wallet (open)
    participant I as Issuer (backend)
    participant P as Issuer portal
    W->>I: WebSocket …/issuers/:id/events
    I-->>W: { type: challenge, nonce }
    Note over W: one proof per credential, signed by that credential's holder key
    W->>I: { type: subscribe, subscriptions: [ { credentialId, proof } ] } (within 10 s)
    I->>I: proof valid? of this issuer, signed, key = cnf thumbprint?
    I-->>W: { type: subscribed, accepted: 2, rejected: 0 }
    W->>I: POST …/issuers/:id/status (signed pull: what happened before)
    P->>I: POST /credentials/:id/revoke (administrator)
    I->>I: transaction committed
    I-->>P: 200
    I-->>W: { type: status-changed, credentialId }
    W->>I: POST …/issuers/:id/status { nonce, credentialIds }
    I-->>W: JWS { iss, iat, exp, nonce, statuses: [ revoked ] }
    W->>W: verify, then show "Revoked"
    loop every 30 s
        W->>I: { type: ping }
        I-->>W: { type: pong } (10 s, else reconnect and pull)
    end
```

## 3. Messages

Text frames with one JSON object. **The wallet sends one subscribe message, then only pings.**

### 3.1 Server → wallet: challenge

```json
{ "type": "challenge", "nonce": "<43 characters>" }
```

256 random bits, for this connection only, single use, valid 60 s.

### 3.2 Wallet → server: subscribe

```json
{
  "type": "subscribe",
  "subscriptions": [{ "credentialId": "5f8c1e6d-…", "proof": "<compact JWS>" }]
}
```

1 to 50 entries, at most 64 KB, **within 10 seconds** of connecting. The proof:

```
header   { "typ": "univault-subscribe+jwt", "alg": "ES256", "jwk": { "kty": "EC", "crv": "P-256", "x": "…", "y": "…" } }
payload  { "aud": "<issuer identifier>", "credential_id": "5f8c1e6d-…", "nonce": "<the challenge>", "iat": <seconds> }
```

| Check           | Rule                                                                                                                     |
| --------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Header          | exactly this `typ` and `alg`; a public P-256 `jwk`; no `kid`, `x5c`, `x5u`, `x5t`, `x5t#S256`, `jku`, `crit`, `b64`      |
| Signature       | valid for that key                                                                                                       |
| `aud`           | the issuer identifier (`https://…`, **not** the WebSocket address), character by character                               |
| `credential_id` | the entry's `credentialId`                                                                                               |
| `nonce`         | the challenge of this connection, not older than 60 s                                                                    |
| `iat`           | within **10 minutes** of the server's clock, both ways: the nonce proves freshness, a phone's clock may be wrong         |
| Credential      | of this issuer, signed (`issued_at` set, not `pending`)                                                                  |
| Key             | RFC 7638 thumbprint of `jwk` = `credential_records.holder_key_thumbprint` (the thumbprint of `cnf`, recorded at signing) |

**Every failed check is a rejection, and all are the same.** A wrong key, a pending, unknown or foreign credential and a malformed entry cannot be told apart: same
answer, same close code, and one query for all ids whatever they are. A credential named twice counts once.

### 3.3 Server → wallet: subscribed

```json
{ "type": "subscribed", "accepted": 2, "rejected": 0 }
```

Numbers only. With `accepted: 0` the server closes the connection (1008). **The wallet then pulls once:** a change between its last pull and the subscription is not
repeated here.

**Deactivated keys (13 Dec 2026, Decisions 086, 087).** A subscription whose proof was signed by a holder key that a recovery case of
THIS issuer deactivated is not accepted, and its credential id is listed:

```json
{ "type": "subscribed", "accepted": 0, "rejected": 0, "deactivated": ["5d0c…"] }
```

`rejected` = asked − accepted − deactivated. The member is absent when the list is empty (older wallets ignore it). Only the holder
of the key can make that proof, so only it learns that its device was reported lost; the wallet shows the credential as
**Deactivated** and stops subscribing it. With nothing accepted the connection is closed as before; a wallet whose every credential
is deactivated does not reconnect. See [recovery-cases-api.md](recovery-cases-api.md).

### 3.4 Server → wallet: status-changed

```json
{ "type": "status-changed", "credentialId": "5f8c1e6d-…" }
```

Sent after a **revoke** or a **reissue** was committed, to the connections subscribed to that credential (for a reissue: the superseded one's id). Nothing else is ever
in it: no status, reason, replacement id, time or personal data.

| Change                                                                    | Event                        |
| ------------------------------------------------------------------------- | ---------------------------- |
| Revoke a signed credential (stored `valid`, also when it has expired)     | Yes, its id                  |
| Reissue or renew                                                          | Yes, the superseded one's id |
| Revoke a `pending` credential (also a replacement nobody collected)       | No: no wallet holds it       |
| Create, offer, cancel an offer, sign at redemption, deliver again, expiry | No                           |
| An action that is refused or rolled back                                  | No                           |

For a revocation the status **under the row lock** counts: a credential collected a moment before it is published.

- **Not signed, and not needed to be:** it makes the wallet ask, no more.
- **No queue, no history, no acknowledgement.** A wallet that is not connected relies on its next pull.
- **Expiry is no event:** the wallet knows the signed date.

### 3.5 Wallet → server: ping; server → wallet: pong

```json
{ "type": "ping" }
```

```json
{ "type": "pong" }
```

The wallet sends a ping 30 s after `subscribed` and after every pong. **Without a pong within 10 s it closes the connection, reconnects (backoff 1 s to 60 s) and, once subscribed
again, pulls that issuer's statuses.** Why besides the server's WebSocket pings: an app cannot see those, and a connection that died without a word (a phone that changed networks) looks
open to it. Exactly this one member, text frames only. No data: a pong says that the server is there, nothing about a credential.

A ping is allowed **only once something is subscribed**. Before that, and while the subscription is being checked, it closes the connection (1008) like any other message, so an
unauthenticated connection cannot be kept busy. More than one in 5 s also closes it.

## 4. Closing

| Code   | When                                                                                                                                                                                                      |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `1008` | nothing accepted within 10 s or at all (`no subscription`); not the expected message (`invalid message`); afterwards anything but a ping, a ping too early or more than one in 5 s (`unexpected message`) |
| `1009` | a message over 64 KB                                                                                                                                                                                      |
| `1001` | the server is shutting down                                                                                                                                                                               |
| `1011` | a server error while subscribing                                                                                                                                                                          |
| `1006` | terminated: two pongs missed                                                                                                                                                                              |

To change its subscriptions (a credential was received or removed), a wallet connects anew.

## 5. Health

- **Wallet side:** the ping of 3.5 (dead connection noticed within 40 s). **Server side** (as before): the server pings every 30 s; a connection that missed two pongs is terminated at the next round (so within 90 s).
- **Shutdown** (`SIGINT`, `SIGTERM`): new connections get `503`, open ones are closed with `1001` and terminated after 2 s, so `server.close()` can end. Nothing is waited for or
  locked: there is no state to save.

## 6. Limits

| Limit                        | Value                                                                                |
| ---------------------------- | ------------------------------------------------------------------------------------ |
| Subscriptions per connection | 50                                                                                   |
| Time to subscribe            | 10 s                                                                                 |
| Message size                 | 64 KB; a proof 2 KB                                                                  |
| Wallet pings                 | One in 5 s at most; the wallet sends one in 30 s                                     |
| Open connections per address | `EVENTS_MAX_CONNECTIONS_PER_IP` (20); IPv6 by /56                                    |
| Open connections in total    | `EVENTS_MAX_CONNECTIONS` (1000)                                                      |
| New connections per address  | `STATUS_RATE_LIMIT_MAX` (60) per `STATUS_RATE_LIMIT_WINDOW_MINUTES` (1), own counter |

## 7. Inside the server

`StatusEvents` (`src/events/status-events.ts`) is the interface between the credentials service (`publish(credentialId)`, after its transaction) and the channel (`subscribe`). The only
implementation keeps the listeners **in this process**. With several server processes an event reaches only the connections of the process that made the change: a broker (Redis, or
PostgreSQL `LISTEN/NOTIFY`, which would also see changes made outside the API) then implements the same interface.

**A publisher that fails cannot touch the staff action** (`src/events/status-announcer.ts`, the only caller of `publish()`). It is called after the commit, not waited for, and whatever
it throws or rejects with ends there: one line at `warn` with the issuer, the **route template** and the **error class** (no credential id, no message, not the request's logger, which is
bound to a URL with the id) and one more in `publishFailures`. The staff member gets the normal answer; nothing is repeated; a wallet learns the change with its next signed pull.

**No migration:** the thumbprint of the credential's key is stored since migration 0001 and set at every signing. Nothing about connections or subscriptions is stored.

**Library:** `ws` 8.23.1 (pinned). It is attached to the HTTP server with `noServer`; Express never sees an upgrade.

## 8. Hosting

- The host and any proxy must pass WebSocket upgrades and keep idle connections for more than 30 s.
- **Behind a proxy every wallet has the proxy's address** (no `trust proxy` yet): raise `EVENTS_MAX_CONNECTIONS_PER_IP` and, if needed, `STATUS_RATE_LIMIT_MAX` there.
- A host that puts an idle server to sleep ends all connections.

## 9. Security and privacy

| Point                           | Detail                                                                                                                                                                                                                     |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Who can listen                  | Only who has the private key of the credential's `cnf`. The id alone (which every verifier sees) is not enough                                                                                                             |
| Proof reuse                     | Bound to issuer, credential and the nonce of one connection (single use, 60 s; `iat` is only a bound); its own `typ`, so no other JWT of the same key is one, nor this one any of them                                     |
| Existence                       | Not revealed (3.2)                                                                                                                                                                                                         |
| Content                         | An id that the wallet already has                                                                                                                                                                                          |
| Logs                            | Debug: issuer, credential ids, numbers. Warning or error: issuer id and error name only. Never nonces, proofs, messages or IP addresses                                                                                    |
| Browsers                        | Any page may connect, but has no holder key; there are no cookies to abuse                                                                                                                                                 |
| What staff learn                | Nothing about the wallet (Decision 036): the answer, the status history and the portal's messages are the same whether a wallet was connected or not. Two totals for administrators, independent of any wallet: section 11 |
| What the issuer's server learns | When a wallet is open, its address, and which of its credentials are in it, as with the pull (Decision 033). No third party learns anything                                                                                |

**Limitations:** nothing while the wallet is closed (Expo Push is future work, Decision 034); one server process; upgrade requests for other paths are
answered by the app only on Node.js 24 or later (before: `404`).

## 10. Evidence

```
powershell -ExecutionPolicy Bypass -File scripts/evidence/s2-status-events.ps1
```

Self-contained (own database and keys, port 4212, real OpenID4VCI flow). Sections: SUBSCRIBED, WRONG KEY, REVOKE EVENT, REISSUE EVENT, PULL AFTER EVENT, NO PERSONAL DATA, LEAK CHECK.

```
powershell -ExecutionPolicy Bypass -File scripts/evidence/s2-portal-notifications.ps1
```

Self-contained (ports 4213 and 5190; the actions are clicked in the real portal in a headless Chromium). Sections: PORTAL REVOKE -> EVENT, PORTAL REISSUE -> EVENT, STAFF RESPONSE HAS NO PRESENCE
INFO, STAFF COUNTERS ARE INDEPENDENT OF WALLET PRESENCE, SERVER LOG TOTALS, PUBLISHER FAILURE, LEAK CHECK. The failing publisher is in the script's own server (`s2-failing-publisher-server.mjs`); the product has no switch for it.

End to end, portal click to wallet: `cd issuer-portal; npm run test:e2e:delivery` (part of `test:e2e`, never of `npm test`). Both use the test wallet `scripts/evidence/wallet-client.mjs`.

## 11. Numbers for administrators (Decision 036)

```
GET /api/v1/issuers/:issuerId/notifications/stats        (staff token, role admin, own issuer)
```

```json
{ "eventsPublished": 12, "publishFailures": 0 }
```

| Number            | Counts                                                                              |
| ----------------- | ----------------------------------------------------------------------------------- |
| `eventsPublished` | Changes handed to the channel, whether or not anybody listened                      |
| `publishFailures` | Changes that could not be handed to it (section 7), whether or not anybody listened |

- **The rule:** Delivery and connection counts are not shown to issuer staff: at low traffic, comparing totals before and after a single action would reveal whether a particular holder's wallet was online. Staff see only counts independent of wallet presence (events published, publish failures).
- In memory, per issuer and per process (`src/events/notification-stats.ts`): **zero after a restart**. No ids, times or addresses. `Cache-Control: no-store`.
- `401` without a token, `403` for an officer or another issuer, `400` for a malformed issuer id.

**For the operator of the server** the channel writes `Status channel totals` to the log at **debug**: `deliveriesAttempted`, `deliveryFailures` (failed writes; a connection that died unnoticed
is not one, there is no acknowledgement) and `connections`, of the whole server, without any id (credential, connection or issuer), every 30 s when they changed. They live inside the channel: no API
can read them. (The debug lines of the single connection and message, with ids, are older: section 9, "Logs". Neither is written at the production level `info`.)
