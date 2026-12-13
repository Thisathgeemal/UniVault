/**
 * Fake issuers for the status tests: metadata, keys and signed status answers for any number of organisations
 * behind a mocked fetch, and a WebSocket whose server side the test plays. backend/test/wallet-sync.test.ts runs
 * the same wallet code against the real backend.
 */
import { createPublicKey, verify } from 'node:crypto';
import type { NewVaultRecord, StatusCache } from '../src/vault/record';
import * as vault from '../src/vault/vault';
import { decodePart, issuerJwk, issueSdJwt, KID, ORIGIN, signAsIssuer } from './receive-helpers';
import { newRecord } from './vault-helpers';

export const EMPLOYER = {
  id: `${ORIGIN}/api/v1/issuers/employer-a`,
  name: 'Alpha Works',
};
export const BANK = { id: `${ORIGIN}/api/v1/issuers/bank-a`, name: 'Beta Bank' };
export const jti = (n: number) => `3b9f0f6e-0000-4000-8000-${String(n).padStart(12, '0')}`;

interface Answer {
  status?: number;
  json?: unknown;
  text?: string;
  type?: string;
}

export class StatusWorld {
  /** credentialId → status at the issuer; anything else is unknown. */
  readonly statuses = new Map<string, string>();
  /** Seconds. */
  serverTime = () => Math.floor(Date.now() / 1000);
  /** Every status request: which issuer, which ids. */
  readonly pulls: { issuer: string; ids: string[] }[] = [];
  readonly paths: string[] = [];
  /** Changes an answer; undefined: the normal one. */
  override: (path: string, issuer: string) => Answer | Promise<Answer> | undefined = () =>
    undefined;

  private normal(path: string, issuer: string, body: string): Answer {
    const id = `${ORIGIN}/api/v1/issuers/${issuer}`;
    if (path.startsWith('/.well-known/openid-credential-issuer'))
      return {
        json: {
          credential_issuer: id,
          univault_status_endpoint: `${id}/status`,
          univault_events_endpoint: `${id.replace('http', 'ws')}/events`,
        },
      };
    if (path.startsWith('/.well-known/jwt-vc-issuer'))
      return { json: { issuer: id, jwks_uri: `${id}/keys` } };
    if (path.endsWith('/keys')) return { json: { keys: [issuerJwk] } };
    const { nonce, credentialIds } = JSON.parse(body) as { nonce: string; credentialIds: string[] };
    this.pulls.push({ issuer, ids: credentialIds });
    const iat = this.serverTime();
    const statuses = credentialIds.map((credentialId) => ({
      credentialId,
      status: this.statuses.get(credentialId) ?? 'unknown',
    }));
    return {
      type: 'application/jwt',
      text: signAsIssuer(
        { alg: 'RS256', typ: 'univault-status+jwt', kid: KID },
        { iss: id, iat, exp: iat + 300, nonce, statuses },
      ),
    };
  }

  readonly fetch = jest.fn(async (url: string, init: RequestInit = {}): Promise<Response> => {
    const path = url.slice(ORIGIN.length);
    const issuer = /\/issuers\/([a-z0-9-]+)/.exec(path)?.[1] ?? '';
    this.paths.push(path);
    const answer =
      (await this.override(path, issuer)) ?? this.normal(path, issuer, String(init.body ?? ''));
    const bytes = new TextEncoder().encode(answer.text ?? JSON.stringify(answer.json));
    let sent = false;
    return {
      status: answer.status ?? 200,
      url,
      redirected: false,
      headers: {
        get: (name: string) =>
          name === 'content-type' ? (answer.type ?? 'application/json') : null,
      },
      body: {
        getReader: () => ({
          read: async () => {
            const result = { done: sent, value: sent ? undefined : bytes };
            sent = true;
            return result;
          },
          cancel: async () => undefined,
        }),
      },
    } as unknown as Response;
  });

  /** Stores a credential the wallet received earlier, as the issuer knows it. */
  async stored(
    n: number,
    issuer: typeof EMPLOYER = EMPLOYER,
    status: StatusCache | null = { value: 'valid', checkedAt: '2026-11-29T08:00:00.000Z' },
    overrides: Partial<NewVaultRecord> = {},
  ): Promise<string> {
    if (!this.statuses.has(jti(n))) this.statuses.set(jti(n), 'valid');
    return vault.put(
      await newRecord({
        credentialId: jti(n),
        issuer,
        credentialType: issuer === BANK ? 'KYCCredential' : 'EmploymentCredential',
        sdJwt: issueSdJwt({ kty: 'EC' }),
        ...overrides,
      }),
      status,
    );
  }
}

/** The wallet's side of a WebSocket; the test is the server. */
export class FakeSocket {
  static all: FakeSocket[] = [];
  /** The server answers pings; false: the connection is dead. */
  static autoPong = true;
  /** Thrown by the next constructor call. */
  static fail: Error | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  readonly sent: string[] = [];
  closed = false;
  constructor(readonly url: string) {
    if (FakeSocket.fail) throw FakeSocket.fail;
    FakeSocket.all.push(this);
  }
  pings = 0;
  send(text: string) {
    if (text !== '{"type":"ping"}') {
      this.sent.push(text);
      return;
    }
    this.pings += 1;
    if (FakeSocket.autoPong) this.receive({ type: 'pong' });
  }
  close() {
    this.closed = true;
  }

  // --- the server ---
  receive(message: unknown) {
    this.onmessage?.({ data: typeof message === 'string' ? message : JSON.stringify(message) });
  }
  challenge(nonce = 'N'.repeat(43)) {
    this.receive({ type: 'challenge', nonce });
  }
  subscribed(accepted = 1, rejected = 0, deactivated?: string[]) {
    this.receive({
      type: 'subscribed',
      accepted,
      rejected,
      ...(deactivated ? { deactivated } : {}),
    });
  }
  changed(credentialId: string) {
    this.receive({ type: 'status-changed', credentialId });
  }
  drop() {
    this.onclose?.();
  }
  get subscriptions() {
    return (
      JSON.parse(this.sent[0]!) as { subscriptions: { credentialId: string; proof: string }[] }
    ).subscriptions;
  }
  static get open(): FakeSocket[] {
    return FakeSocket.all.filter((socket) => !socket.closed);
  }
  /** The open connections to this issuer. */
  static to(issuer: typeof EMPLOYER): FakeSocket[] {
    return FakeSocket.open.filter(
      (socket) => socket.url === `${issuer.id.replace('http', 'ws')}/events`,
    );
  }
}

/** A proof, checked as the backend checks it (Node as the independent implementation). */
export function checkedProof(proof: string) {
  const [h, p, s] = proof.split('.') as [string, string, string];
  const header = decodePart(h) as { typ: string; alg: string; jwk: Record<string, string> };
  const valid = verify(
    'sha256',
    Buffer.from(`${h}.${p}`),
    {
      key: createPublicKey({ key: header.jwk, format: 'jwk' }),
      dsaEncoding: 'ieee-p1363',
    },
    Buffer.from(s, 'base64url'),
  );
  return { valid, header, payload: decodePart(p) };
}

/** Puts the fake world in place; returns the function that takes it away. */
export function installWorld(world: StatusWorld): () => void {
  const scope = globalThis as unknown as { fetch: unknown; WebSocket: unknown };
  const { fetch, WebSocket } = scope;
  scope.fetch = world.fetch;
  scope.WebSocket = FakeSocket;
  FakeSocket.all = [];
  FakeSocket.fail = null;
  FakeSocket.autoPong = true;
  return () => {
    scope.fetch = fetch;
    scope.WebSocket = WebSocket;
  };
}
