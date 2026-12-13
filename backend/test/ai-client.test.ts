/**
 * THE AI client (ai-client.ts, Decision 082) against a mock AI service (node:http on 127.0.0.1): a score, every Not Scored
 * reason (timeout, connection refused, 401 / 403, 5xx, 4xx of our request, invalid JSON, schema violations, the two rules
 * the schema cannot state), the circuit breaker (opens after N failures, short-circuits, one half-open probe that closes or
 * re-opens it), the token header, the health probe, and that no token and no payload ever reaches a log line.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { pino } from 'pino';
import {
  AI_CONTRACT_DIR,
  createAiClient,
  reasonOfStatus,
  TOKEN_HEADER,
  type AiClientOptions,
} from '../src/services/ai-client.js';
import type { ScoreRequest } from '../src/services/ai-features.js';
import { captureLogger, testConfig } from './helpers.js';

const example = <T>(name: string): T =>
  JSON.parse(readFileSync(path.join(AI_CONTRACT_DIR, 'examples', name), 'utf8')) as T;
const REQUEST = example<ScoreRequest>('score-request.valid.v12-normal-verified.json');
const NORMAL = example<Record<string, unknown>>('score-response.valid.v12-normal.json');
const HEALTH = example<Record<string, unknown>>('health-response.valid.ok.json');
const TOKEN = 'test-service-token-0123456789abcdef-NEVER-LOGGED';

type Handler = (req: IncomingMessage, res: ServerResponse, body: string) => void;
interface Seen {
  method: string;
  url: string;
  headers: IncomingMessage['headers'];
  body: string;
}

let server: Server;
let baseUrl: string;
let handler: Handler;
let seen: Seen[];

const json = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
};
const answer =
  (body: unknown, status = 200): Handler =>
  (_req, res) =>
    json(res, status, body);

beforeEach(async () => {
  seen = [];
  handler = answer(NORMAL);
  server = createServer((req, res) => {
    let body = '';
    req.on('data', (c: Buffer) => (body += c.toString()));
    req.on('end', () => {
      seen.push({ method: req.method!, url: req.url!, headers: req.headers, body });
      handler(req, res, body);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});
afterEach(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

const silent = pino({ level: 'silent' });
const client = (overrides: Partial<AiClientOptions> = {}) =>
  createAiClient({
    url: baseUrl,
    token: TOKEN,
    timeoutMs: 300,
    failureThreshold: 3,
    openMs: 30_000,
    logger: silent,
    ...overrides,
  });

describe('score(): a score', () => {
  it('POSTs the request to /score with the token header and returns the checked answer', async () => {
    const ai = client();
    const outcome = await ai.score(REQUEST);
    expect(outcome).toMatchObject({
      status: 'scored',
      score: 0.0213,
      isAnomaly: false,
      threshold: 0.7,
      modelVersion: 'baseline-0',
      contractVersion: '1.2',
      reasons: [],
    });
    expect(outcome.latencyMs).toBeGreaterThanOrEqual(0);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ method: 'POST', url: '/score' });
    expect(seen[0]!.headers[TOKEN_HEADER.toLowerCase()]).toBe(TOKEN);
    expect(seen[0]!.headers['content-type']).toBe('application/json');
    expect(JSON.parse(seen[0]!.body)).toStrictEqual(REQUEST);
    expect(ai.stats()).toMatchObject({ scored: 1, circuit: 'closed', consecutiveFailures: 0 });
  });

  it('a suspicious answer: reasons as feature names, in order', async () => {
    handler = answer({
      ...NORMAL,
      score: 0.81,
      is_anomaly: true,
      reasons: [
        { feature: 'org_sessions_1h', contribution: 0.6 },
        { feature: 'hour_of_day', contribution: 0.2 },
      ],
    });
    expect(await client().score(REQUEST)).toMatchObject({
      status: 'scored',
      isAnomaly: true,
      reasons: ['org_sessions_1h', 'hour_of_day'],
    });
  });

  it('reuses one connection (keep-alive)', async () => {
    const ai = client();
    await ai.score(REQUEST);
    await ai.score(REQUEST);
    const ports = new Set<number>();
    server.on('connection', () => ports.add(1));
    await ai.score(REQUEST);
    expect(ports.size).toBe(0); // no new connection for the third call
  });
});

describe('score(): Not Scored, never an exception', () => {
  it('timeout: the service answers later than AI_SERVICE_TIMEOUT_MS', async () => {
    handler = (_req, res) => setTimeout(() => json(res, 200, NORMAL), 600);
    const started = Date.now();
    const outcome = await client({ timeoutMs: 100 }).score(REQUEST);
    expect(outcome).toMatchObject({ status: 'not_scored', reason: 'timeout' });
    expect(Date.now() - started).toBeLessThan(500);
  });

  it('unavailable: connection refused', async () => {
    const closed = createServer();
    await new Promise<void>((resolve) => closed.listen(0, '127.0.0.1', resolve));
    const port = (closed.address() as AddressInfo).port;
    await new Promise<void>((resolve) => closed.close(() => resolve()));
    expect(await client({ url: `http://127.0.0.1:${port}` }).score(REQUEST)).toMatchObject({
      status: 'not_scored',
      reason: 'unavailable',
    });
  });

  it.each([
    [401, 'unauthorized'],
    [403, 'unauthorized'],
    [500, 'server_error'],
    [503, 'server_error'],
    [400, 'invalid_request'],
    [413, 'invalid_request'],
    [415, 'invalid_request'],
    [422, 'invalid_request'],
    [404, 'error'],
  ] as const)('HTTP %i → %s', async (status, reason) => {
    handler = answer({ error: { code: 'X', message: 'refused', requestId: 'r' } }, status);
    expect(await client().score(REQUEST)).toMatchObject({ status: 'not_scored', reason });
    expect(reasonOfStatus(status)).toBe(reason);
  });

  it('a redirect is refused (unavailable), never followed', async () => {
    handler = (_req, res) => {
      res.writeHead(307, { Location: 'http://127.0.0.1:1/score' });
      res.end();
    };
    expect(await client().score(REQUEST)).toMatchObject({ reason: 'unavailable' });
  });

  it.each([
    ['not JSON', 'Internal <html>'],
    ['a schema violation: score renamed', example('score-response.invalid.renamed-score.json')],
    ['a schema violation: score > 1', example('score-response.invalid.score-out-of-range.json')],
    ['a schema violation: 6 reasons', example('score-response.invalid.too-many-reasons.json')],
    [
      'an unknown contract version',
      example('score-response.invalid.unknown-contract-version.json'),
    ],
    ['is_anomaly not score >= threshold', { ...NORMAL, is_anomaly: true }],
    ['another contract version than asked', { ...NORMAL, contract_version: '1.1' }],
    ['an oversized answer', JSON.stringify({ ...NORMAL, pad: 'x'.repeat(70_000) })],
  ])('invalid_response: %s', async (_name, body) => {
    handler = answer(body);
    expect(await client().score(REQUEST)).toMatchObject({
      status: 'not_scored',
      reason: 'invalid_response',
    });
  });
});

describe('the circuit breaker', () => {
  it('opens after N consecutive failures, short-circuits, and a half-open probe closes it', async () => {
    let now = 1_000_000;
    const ai = client({ clock: () => now, failureThreshold: 3, openMs: 30_000 });
    handler = answer({}, 500);
    for (let i = 0; i < 3; i += 1)
      expect(await ai.score(REQUEST)).toMatchObject({ reason: 'server_error' });
    expect(ai.stats()).toMatchObject({ circuit: 'open', consecutiveFailures: 3 });
    // open: no call reaches the service
    const calls = seen.length;
    expect(await ai.score(REQUEST)).toStrictEqual({
      status: 'not_scored',
      reason: 'circuit_open',
      latencyMs: 0,
    });
    now += 29_999;
    expect(await ai.score(REQUEST)).toMatchObject({ reason: 'circuit_open' });
    expect(seen).toHaveLength(calls);
    // the open time is over: the next call is the probe; the service is back
    now += 1;
    handler = answer(NORMAL);
    expect(await ai.score(REQUEST)).toMatchObject({ status: 'scored' });
    expect(seen).toHaveLength(calls + 1);
    expect(ai.stats()).toMatchObject({
      circuit: 'closed',
      consecutiveFailures: 0,
      scored: 1,
      notScored: { server_error: 3, circuit_open: 2 },
    });
  });

  it('a failed probe opens it again for a whole period', async () => {
    let now = 0;
    const ai = client({ clock: () => now, failureThreshold: 1, openMs: 1000 });
    handler = answer({}, 503);
    await ai.score(REQUEST);
    expect(ai.stats().circuit).toBe('open');
    now = 1000;
    expect(await ai.score(REQUEST)).toMatchObject({ reason: 'server_error' }); // the probe
    expect(ai.stats().circuit).toBe('open');
    now = 1999;
    expect(await ai.score(REQUEST)).toMatchObject({ reason: 'circuit_open' });
    now = 2000;
    handler = answer(NORMAL);
    expect(await ai.score(REQUEST)).toMatchObject({ status: 'scored' });
    expect(ai.stats().circuit).toBe('closed');
  });

  it('half-open: ONE probe at a time, the others are circuit_open', async () => {
    let now = 0;
    const ai = client({ clock: () => now, failureThreshold: 1, openMs: 10 });
    handler = answer({}, 500);
    await ai.score(REQUEST);
    now = 10;
    handler = (_req, res) => setTimeout(() => json(res, 200, NORMAL), 50);
    const [probe, other] = await Promise.all([ai.score(REQUEST), ai.score(REQUEST)]);
    expect(probe).toMatchObject({ status: 'scored' });
    expect(other).toMatchObject({ reason: 'circuit_open' });
    expect(ai.stats().circuit).toBe('closed');
  });

  it('a success resets the count; invalid_request is not a failure of the service', async () => {
    const ai = client({ failureThreshold: 2 });
    handler = answer({}, 500);
    await ai.score(REQUEST);
    handler = answer({}, 422);
    expect(await ai.score(REQUEST)).toMatchObject({ reason: 'invalid_request' });
    handler = answer({}, 500);
    await ai.score(REQUEST);
    expect(ai.stats()).toMatchObject({ circuit: 'closed', consecutiveFailures: 1 });
    handler = answer(NORMAL);
    await ai.score(REQUEST);
    expect(ai.stats().consecutiveFailures).toBe(0);
  });

  it('timeouts and refused connections count: the circuit opens', async () => {
    handler = (_req, res) => setTimeout(() => json(res, 200, NORMAL), 300);
    const ai = client({ timeoutMs: 50, failureThreshold: 2 });
    await ai.score(REQUEST);
    await ai.score(REQUEST);
    expect(ai.stats()).toMatchObject({ circuit: 'open', notScored: { timeout: 2 } });
  });
});

describe('probeHealth()', () => {
  it('GET /health without the token: ok with the model version', async () => {
    handler = answer(HEALTH);
    const ai = client();
    expect(await ai.probeHealth()).toMatchObject({
      status: 'ok',
      modelVersion: 'iforest-v1',
      contractVersion: '1.2',
    });
    expect(seen[0]).toMatchObject({ method: 'GET', url: '/health' });
    expect(seen[0]!.headers[TOKEN_HEADER.toLowerCase()]).toBeUndefined();
    expect(ai.stats().lastHealth).toMatchObject({ status: 'ok' });
    expect(ai.stats().circuit).toBe('closed');
  });

  it.each([
    ['a 503', answer(HEALTH, 503)],
    ['a schema violation', answer(example('health-response.invalid.status-degraded.json'))],
    ['not JSON', answer('<html>')],
  ])('unreachable: %s', async (_name, h) => {
    handler = h;
    expect(await client().probeHealth()).toMatchObject({
      status: 'unreachable',
      modelVersion: null,
    });
  });

  it('unreachable: nothing listens', async () => {
    expect(await client({ url: 'http://127.0.0.1:1' }).probeHealth()).toMatchObject({
      status: 'unreachable',
    });
  });
});

describe('logging', () => {
  it('never the token, the request or the answer; status, reason, latency and model version only', async () => {
    const { logger, lines } = captureLogger(testConfig({ LOG_LEVEL: 'debug' }));
    let now = 0;
    const ai = client({ logger, clock: () => now, failureThreshold: 2, openMs: 100 });
    handler = answer({ ...NORMAL, reasons: [{ feature: 'org_sessions_1h', contribution: 1 }] });
    await ai.score(REQUEST);
    handler = answer({ error: { message: 'secret detail' } }, 500);
    await ai.score(REQUEST);
    await ai.score(REQUEST);
    await ai.score(REQUEST); // circuit_open: not logged per call
    now = 100;
    handler = answer('not json');
    await ai.score(REQUEST);
    await ai.probeHealth();
    const text = JSON.stringify(lines());
    expect(lines().length).toBeGreaterThanOrEqual(5);
    for (const forbidden of [
      TOKEN,
      TOKEN_HEADER,
      'employment-verification',
      'urn:univault',
      'org_sessions_1h',
      'secret detail',
      '0f8c2a51',
      'not json',
    ])
      expect(text).not.toContain(forbidden);
    const scored = lines().find((l) => l.ai === 'scored');
    expect(scored).toMatchObject({ modelVersion: 'baseline-0' });
    expect(lines().find((l) => l.reason === 'server_error')).toMatchObject({ ai: 'not_scored' });
    expect(lines().find((l) => l.level === 40)).toMatchObject({ circuit: 'open', failures: 2 });
    expect(lines().some((l) => l.reason === 'circuit_open')).toBe(false);
  });
});
