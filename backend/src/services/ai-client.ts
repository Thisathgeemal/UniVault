/**
 * THE client of the AI anomaly service (Decisions 068-070, 082; docs/ai/integration.md).
 *
 * - score(request): POST <AI_SERVICE_URL>/score with the shared service token, bounded by AI_SERVICE_TIMEOUT_MS (an
 *   AbortSignal: the caller never waits longer). The answer is checked against docs/api/ai-service/
 *   score-response.schema.json (THE contract, Ajv 2020-12 strict) plus two rules the schema cannot state (is_anomaly is
 *   exactly score >= threshold; the contract version is the request's). Never throws: every failure is a result
 *   { status: 'not_scored', reason } with a fixed reason (ANOMALY_NOT_SCORED_REASONS).
 * - Circuit breaker: closed → open after AI_CIRCUIT_FAILURE_THRESHOLD consecutive failures (timeout, unavailable,
 *   unauthorized, server_error, invalid_response); open → every call is not_scored circuit_open at once, for
 *   AI_CIRCUIT_OPEN_MS; then half-open: ONE call goes through (the probe), the others stay circuit_open; the probe's
 *   success closes it, its failure opens it again. invalid_request (the service refused OUR request: a parity bug) is not
 *   a failure of the service.
 * - probeHealth(): GET /health (no token there), for the backend's own /health; never changes the circuit.
 * - Logging: status, reason, latency, model version and circuit changes only. Never the token, the request or the
 *   answer's body.
 * - Node's fetch (undici) keeps connections alive by default: one TCP connection is reused across calls.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Ajv2020 } from 'ajv/dist/2020.js';
import type { ValidateFunction } from 'ajv';
import type { Logger } from 'pino';
import type { AnomalyNotScoredReason } from '../db/schema.js';
import type { ScoreRequest } from './ai-features.js';

export const TOKEN_HEADER = 'X-UniVault-Service-Token';
/** The answer of /score is a few hundred bytes; anything much larger is not the service. */
const MAX_RESPONSE_BYTES = 64 * 1024;

/** <repo>/docs/api/ai-service: the same path from backend/src/services and backend/dist/services. */
export const AI_CONTRACT_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  '..',
  'docs',
  'api',
  'ai-service',
);

export type CircuitState = 'closed' | 'open' | 'half_open';

export type ScoreOutcome =
  | {
      status: 'scored';
      score: number;
      isAnomaly: boolean;
      threshold: number;
      modelVersion: string;
      contractVersion: string;
      /** Request field names, largest contribution first, at most 5. */
      reasons: string[];
      latencyMs: number;
    }
  | { status: 'not_scored'; reason: AnomalyNotScoredReason; latencyMs: number | null };

export interface AiHealth {
  status: 'ok' | 'unreachable';
  modelVersion: string | null;
  contractVersion: string | null;
  checkedAt: Date;
}

export interface AiClientStats {
  scored: number;
  notScored: Partial<Record<AnomalyNotScoredReason, number>>;
  circuit: CircuitState;
  consecutiveFailures: number;
  lastHealth: AiHealth | null;
}

export interface AiClient {
  score(request: ScoreRequest): Promise<ScoreOutcome>;
  probeHealth(): Promise<AiHealth>;
  stats(): AiClientStats;
}

export interface AiClientOptions {
  url: string;
  token: string;
  timeoutMs: number;
  failureThreshold: number;
  openMs: number;
  logger: Logger;
  /** Tests: the clock of the circuit (ms). */
  clock?: () => number;
  /** Tests: another fetch. */
  fetch?: typeof fetch;
}

interface ScoreResponseBody {
  score: number;
  is_anomaly: boolean;
  threshold: number;
  model_version: string;
  reasons: { feature: string; contribution: number }[];
  request_id: string;
  contract_version: string;
}
interface HealthResponseBody {
  model_version: string;
  contract_version: string;
}

/** The two answer schemas of the contract, compiled once (THE contract files, never a copy). */
function loadValidators(dir: string = AI_CONTRACT_DIR): {
  score: ValidateFunction<ScoreResponseBody>;
  health: ValidateFunction<HealthResponseBody>;
} {
  const ajv = new Ajv2020({ allErrors: false, strict: true, allowUnionTypes: true });
  const read = (name: string) => JSON.parse(readFileSync(join(dir, name), 'utf8')) as object;
  return {
    score: ajv.compile<ScoreResponseBody>(read('score-response.schema.json')),
    health: ajv.compile<HealthResponseBody>(read('health-response.schema.json')),
  };
}

/** The reasons that count towards opening the circuit: the service is down, slow, broken or refuses our token. */
const COUNTS_AS_FAILURE: ReadonlySet<AnomalyNotScoredReason> = new Set([
  'timeout',
  'unavailable',
  'unauthorized',
  'server_error',
  'invalid_response',
]);

const isAbort = (error: unknown): boolean =>
  error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError');

/** The HTTP status of a refused call as a reason. */
export function reasonOfStatus(status: number): AnomalyNotScoredReason {
  if (status === 401 || status === 403) return 'unauthorized';
  if (status >= 500) return 'server_error';
  if (status === 400 || status === 413 || status === 415 || status === 422)
    return 'invalid_request';
  return 'error';
}

export function createAiClient(options: AiClientOptions): AiClient {
  const clock = options.clock ?? (() => Date.now());
  const doFetch = options.fetch ?? fetch;
  const validators = loadValidators();
  const base = options.url.replace(/\/+$/, '');
  const log = options.logger;

  let circuit: CircuitState = 'closed';
  let consecutiveFailures = 0;
  let openedAt = 0;
  let probeInFlight = false;
  let scored = 0;
  const notScored: Partial<Record<AnomalyNotScoredReason, number>> = {};
  let lastHealth: AiHealth | null = null;

  const setCircuit = (next: CircuitState) => {
    if (next === circuit) return;
    const previous = circuit;
    circuit = next;
    if (next === 'open') {
      openedAt = clock();
      log.warn(
        { circuit: next, from: previous, failures: consecutiveFailures, openMs: options.openMs },
        'AI service circuit opened: verifications are Not Scored (circuit_open) until a probe succeeds',
      );
    } else {
      log.info({ circuit: next, from: previous }, 'AI service circuit changed');
    }
  };

  /** May this call go out? Moves open → half_open when the open time is over (this call is the probe). */
  const admit = (): 'go' | 'probe' | 'refuse' => {
    if (circuit === 'closed') return 'go';
    if (circuit === 'open' && clock() - openedAt >= options.openMs) setCircuit('half_open');
    if (circuit === 'half_open' && !probeInFlight) {
      probeInFlight = true;
      return 'probe';
    }
    return 'refuse';
  };

  const settle = (outcome: ScoreOutcome, wasProbe: boolean) => {
    if (wasProbe) probeInFlight = false;
    const failed = outcome.status === 'not_scored' && COUNTS_AS_FAILURE.has(outcome.reason);
    if (outcome.status === 'scored' || (outcome.status === 'not_scored' && !failed)) {
      consecutiveFailures = 0;
      if (circuit !== 'closed') setCircuit('closed');
      return;
    }
    consecutiveFailures += 1;
    if (wasProbe || (circuit === 'closed' && consecutiveFailures >= options.failureThreshold)) {
      // a failed probe opens it again for a whole period
      if (circuit === 'open') openedAt = clock();
      else setCircuit('open');
    }
  };

  const count = (outcome: ScoreOutcome) => {
    if (outcome.status === 'scored') scored += 1;
    else notScored[outcome.reason] = (notScored[outcome.reason] ?? 0) + 1;
  };

  const call = async (request: ScoreRequest): Promise<ScoreOutcome> => {
    const started = performance.now();
    const elapsed = () => Math.max(0, Math.round(performance.now() - started));
    const notScoredBecause = (reason: AnomalyNotScoredReason): ScoreOutcome => ({
      status: 'not_scored',
      reason,
      latencyMs: elapsed(),
    });
    let response: Response;
    let text: string;
    try {
      response = await doFetch(`${base}/score`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          [TOKEN_HEADER]: options.token,
        },
        body: JSON.stringify(request),
        signal: AbortSignal.timeout(options.timeoutMs),
        redirect: 'error',
      });
      if (!response.ok) {
        // drain (keep-alive) without reading what the service said
        await response.body?.cancel().catch(() => undefined);
        return notScoredBecause(reasonOfStatus(response.status));
      }
      text = await response.text();
    } catch (error) {
      return notScoredBecause(isAbort(error) ? 'timeout' : 'unavailable');
    }
    if (text.length > MAX_RESPONSE_BYTES) return notScoredBecause('invalid_response');
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return notScoredBecause('invalid_response');
    }
    if (!validators.score(body)) return notScoredBecause('invalid_response');
    // what the schema cannot say: the flag is exactly the comparison, and the version is the one we spoke
    if (
      body.is_anomaly !== body.score >= body.threshold ||
      body.contract_version !== request.contract_version
    )
      return notScoredBecause('invalid_response');
    return {
      status: 'scored',
      score: body.score,
      isAnomaly: body.is_anomaly,
      threshold: body.threshold,
      modelVersion: body.model_version,
      contractVersion: body.contract_version,
      reasons: body.reasons.map((r) => r.feature),
      latencyMs: elapsed(),
    };
  };

  return {
    async score(request) {
      const admitted = admit();
      let outcome: ScoreOutcome;
      if (admitted === 'refuse') {
        outcome = { status: 'not_scored', reason: 'circuit_open', latencyMs: 0 };
      } else {
        try {
          outcome = await call(request);
        } catch {
          /* v8 ignore next 2 -- call() catches everything it awaits; a last line of defence */
          outcome = { status: 'not_scored', reason: 'error', latencyMs: null };
        }
        settle(outcome, admitted === 'probe');
      }
      count(outcome);
      if (outcome.status === 'scored') {
        log.debug(
          { ai: 'scored', modelVersion: outcome.modelVersion, latencyMs: outcome.latencyMs },
          'Anomaly score',
        );
      } else if (outcome.reason !== 'circuit_open') {
        log.info(
          { ai: 'not_scored', reason: outcome.reason, latencyMs: outcome.latencyMs, circuit },
          'Anomaly score not available',
        );
      }
      return outcome;
    },

    async probeHealth() {
      const checkedAt = new Date(clock());
      try {
        const response = await doFetch(`${base}/health`, {
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(Math.max(options.timeoutMs, 1000)),
          redirect: 'error',
        });
        const body: unknown = response.ok ? await response.json() : null;
        if (response.ok && validators.health(body)) {
          lastHealth = {
            status: 'ok',
            modelVersion: body.model_version,
            contractVersion: body.contract_version,
            checkedAt,
          };
          return lastHealth;
        }
        await response.body?.cancel().catch(() => undefined);
      } catch {
        // unreachable or not JSON: below
      }
      lastHealth = { status: 'unreachable', modelVersion: null, contractVersion: null, checkedAt };
      return lastHealth;
    },

    stats() {
      // an open circuit whose time is over is reported as such only when a call tries it (admit())
      return { scored, notScored: { ...notScored }, circuit, consecutiveFailures, lastHealth };
    },
  };
}
