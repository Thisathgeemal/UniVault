/**
 * A fake recovery request mailbox (backend: src/routes/wallet-recovery.routes.ts, Decision 091) and fake issuers
 * behind ONE mocked fetch: the mailbox checks every proof (ES256 signature by the registered request key, typ, htm,
 * htu = the exact URL, iat, a jti never seen before) like the backend; offers of approved items are real by-value
 * credential offers of FakeIssuers, so a restore runs the normal receive path (test/receive-helpers.ts).
 */
import { createPublicKey, randomBytes, randomUUID, verify } from 'node:crypto';
import { PRE_AUTHORIZED_GRANT } from '../src/offers/parse-offer';
import { decodePart, FakeIssuer, ISSUER, ORIGIN } from './receive-helpers';

export const PLATFORM_API = `${ORIGIN}/api/v1`;
export const MAILBOX = `${PLATFORM_API}/wallet/recovery-requests`;
export const CODE = 'RQ-7K3M-9QX2';
/** 10:42 in Sri Lanka (+05:30). */
export const DEACTIVATED_AT = '2026-12-14T05:12:00.000Z';

export const offerLink = (issuer: FakeIssuer): string =>
  `openid-credential-offer://?credential_offer=${encodeURIComponent(
    JSON.stringify({
      credential_issuer: ISSUER,
      credential_configuration_ids: ['EmploymentCredential'],
      grants: { [PRE_AUTHORIZED_GRANT]: { 'pre-authorized_code': issuer.code } },
    }),
  )}`;

export interface FakeItem {
  itemId: string;
  issuerName: string;
  caseStatus: 'opened' | 'approved' | 'completed' | 'cancelled' | 'expired';
  /** The issuer whose offer comes with an approved item (a new FakeIssuer = a fresh offer). */
  issuer: FakeIssuer | null;
  restored: boolean;
}

export interface SeenProof {
  header: Record<string, unknown>;
  payload: Record<string, unknown>;
  url: string;
  method: string;
}

export class FakeMailbox {
  readonly requestId = randomUUID();
  jwk: Record<string, string> | null = null;
  status: 'open' | 'fulfilled' | 'cancelled' | 'expired' = 'open';
  expiresAt = new Date(Date.now() + 7 * 24 * 3600_000).toISOString();
  items: FakeItem[] = [];
  readonly proofs: SeenProof[] = [];
  readonly creates: Record<string, unknown>[] = [];
  private readonly jtis = new Set<string>();
  /** Fixed answers instead of the normal ones (a status, or 'offline' = no answer). */
  pollAnswer: number | 'offline' | null = null;
  createAnswer: number | 'offline' | null = null;
  cancelAnswer: number | 'offline' | null = null;
  /** A 201 / 200 with this body instead of the normal one (answers that break the API's promise). */
  createBody: unknown = null;
  pollBody: unknown = null;
  cancelBody: unknown = null;
  issuers: FakeIssuer[] = [];
  private current: FakeIssuer | null = null;
  readonly requests: { url: string; method: string }[] = [];

  /** An item as the platform lists it. */
  add(issuerName: string, caseStatus: FakeItem['caseStatus'] = 'opened'): FakeItem {
    const item: FakeItem = {
      itemId: randomBytes(16).toString('base64url'),
      issuerName,
      caseStatus,
      issuer: null,
      restored: false,
    };
    this.items.push(item);
    return item;
  }

  /** Approves an item: a new offer of a new FakeIssuer (whose code the next restore uses). */
  approve(item: FakeItem): FakeIssuer {
    const issuer = new FakeIssuer();
    this.issuers.push(issuer);
    item.caseStatus = 'approved';
    item.issuer = issuer;
    return issuer;
  }

  private answer(status: number, json: unknown) {
    return { status, json };
  }

  private checkProof(url: string, method: string, headers: Record<string, string>): boolean {
    const [h, p, s] = (headers.DPoP ?? '').split('.');
    if (!h || !p || !s || !this.jwk) return false;
    const header = decodePart(h);
    const payload = decodePart(p);
    this.proofs.push({ header, payload, url, method });
    let signed = false;
    try {
      signed = verify(
        'sha256',
        Buffer.from(`${h}.${p}`),
        {
          key: createPublicKey({ key: header.jwk as never, format: 'jwk' }),
          dsaEncoding: 'ieee-p1363',
        },
        Buffer.from(s, 'base64url'),
      );
    } catch {
      return false;
    }
    const jwk = header.jwk as Record<string, string>;
    const good =
      signed &&
      header.typ === 'dpop+jwt' &&
      header.alg === 'ES256' &&
      jwk.x === this.jwk.x &&
      jwk.y === this.jwk.y &&
      payload.htm === method &&
      payload.htu === url &&
      Math.abs(Number(payload.iat) - Date.now() / 1000) < 60 &&
      typeof payload.jti === 'string' &&
      !this.jtis.has(payload.jti);
    if (good) this.jtis.add(payload.jti as string);
    return good;
  }

  private handle(url: string, method: string, headers: Record<string, string>, body: string) {
    if (url === MAILBOX && method === 'POST') {
      if (this.createAnswer === 'offline') throw new TypeError('Network request failed');
      if (this.createAnswer) return this.answer(this.createAnswer, {});
      const parsed = JSON.parse(body) as { request_public_jwk: Record<string, string> };
      this.creates.push(parsed);
      this.jwk = parsed.request_public_jwk;
      if (this.createBody !== null) return this.answer(201, this.createBody);
      return this.answer(201, {
        id: this.requestId,
        public_code: CODE,
        expires_at: this.expiresAt,
      });
    }
    const own = `${MAILBOX}/${this.requestId}`;
    if (url === own && method === 'GET') {
      if (this.pollAnswer === 'offline') throw new TypeError('Network request failed');
      if (this.pollAnswer) return this.answer(this.pollAnswer, {});
      if (!this.checkProof(url, method, headers)) return this.answer(401, {});
      if (this.pollBody !== null) return this.answer(200, this.pollBody);
      return this.answer(200, {
        status: this.status,
        expires_at: this.expiresAt,
        items: this.items.map((item) => ({
          item_id: item.itemId,
          issuer_name: item.issuerName,
          credential_type: 'EmploymentCredential',
          case_status: item.caseStatus,
          offer:
            item.caseStatus === 'approved' && item.issuer && !item.restored
              ? offerLink(item.issuer)
              : null,
          restored: item.restored,
          replaced:
            item.caseStatus === 'opened'
              ? null
              : { credential_type: 'EmploymentCredential', deactivated_at: DEACTIVATED_AT },
        })),
      });
    }
    if (url === `${own}/cancel` && method === 'POST') {
      if (this.cancelAnswer === 'offline') throw new TypeError('Network request failed');
      if (this.cancelAnswer) return this.answer(this.cancelAnswer, {});
      if (!this.checkProof(url, method, headers)) return this.answer(401, {});
      if (this.cancelBody !== null) return this.answer(200, this.cancelBody);
      if (this.status === 'open')
        this.status = this.items.some((i) => i.restored) ? 'fulfilled' : 'cancelled';
      return this.answer(200, { status: this.status });
    }
    return this.answer(404, {});
  }

  /** The issuer whose pre-authorised code a token request carries; else the last one used. */
  private issuerFor(url: string, body: string): FakeIssuer {
    if (url.endsWith('/token')) {
      const code = new URLSearchParams(body).get('pre-authorized_code');
      const found = this.issuers.find((issuer) => issuer.code === code);
      if (found) this.current = found;
    }
    return this.current ?? this.issuers.at(-1) ?? new FakeIssuer();
  }

  /** The mocked fetch of everything. */
  readonly fetch = jest.fn(async (url: string, init: RequestInit = {}): Promise<Response> => {
    const method = init.method ?? 'GET';
    const headers = (init.headers ?? {}) as Record<string, string>;
    const body = String(init.body ?? '');
    this.requests.push({ url, method });
    if (!url.startsWith(MAILBOX)) {
      const issuer = this.issuerFor(url, body);
      // the restored item is marked on the platform when its credential is collected
      const response = await issuer.fetch(url, init);
      if (url.endsWith('/credential') && response.status === 200) {
        const item = this.items.find((i) => i.issuer === issuer);
        if (item) {
          item.restored = true;
          item.caseStatus = 'completed';
        }
      }
      return response;
    }
    const answer = this.handle(url, method, headers, body);
    const bytes = new TextEncoder().encode(JSON.stringify(answer.json));
    let sent = false;
    return {
      status: answer.status,
      url,
      redirected: false,
      headers: { get: (name: string) => (name === 'content-type' ? 'application/json' : null) },
      body: {
        getReader: () => ({
          read: async () => {
            if (sent) return { done: true, value: undefined };
            sent = true;
            return { done: false, value: bytes };
          },
          cancel: async () => undefined,
        }),
      },
    } as unknown as Response;
  });

  /** Every value that must stay in memory: the issuers' codes, tokens and credentials. */
  secrets(): string[] {
    return this.issuers.flatMap((issuer) => issuer.secrets());
  }
}
