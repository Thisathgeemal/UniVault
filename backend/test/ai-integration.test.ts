/**
 * OPTIONAL: the AI client against the REAL AI service (Flask under waitress, ai-service/). Runs only when the service
 * answers on AI_INTEGRATION_URL (default http://127.0.0.1:5001) AND AI_SERVICE_TOKEN is set in the environment of the test
 * run (the same value as ai-service/.env); otherwise every test is skipped with that reason in its name.
 *
 *   cd ai-service; $env:AI_SERVICE_TOKEN = '<token>'; .\.venv\Scripts\waitress-serve.exe --host 127.0.0.1 --port 5001 wsgi:app
 *   cd backend;    $env:AI_SERVICE_TOKEN = '<token>'; npx vitest run test/ai-integration.test.ts
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import { AI_CONTRACT_DIR, createAiClient } from '../src/services/ai-client.js';
import type { ScoreRequest } from '../src/services/ai-features.js';

const URL = process.env.AI_INTEGRATION_URL || 'http://127.0.0.1:5001';
const TOKEN = process.env.AI_SERVICE_TOKEN || '';
const reachable =
  TOKEN !== '' &&
  (await fetch(`${URL}/health`, { signal: AbortSignal.timeout(1000) })
    .then((r) => r.ok)
    .catch(() => false));
const SKIP = reachable
  ? ''
  : ` [skipped: ${TOKEN === '' ? 'AI_SERVICE_TOKEN not set' : `no AI service at ${URL}`}]`;

const client = (token = TOKEN) =>
  createAiClient({
    url: URL,
    token,
    timeoutMs: 2000,
    failureThreshold: 5,
    openMs: 30_000,
    logger: pino({ level: 'silent' }),
  });

describe(`the real AI service${SKIP}`, () => {
  it.skipIf(!reachable)('health: the model and contract 1.2', async () => {
    expect(await client().probeHealth()).toMatchObject({ status: 'ok', contractVersion: '1.2' });
  });

  it.skipIf(!reachable)('scores every valid 1.2 example and every golden request', async () => {
    const examples = readdirSync(path.join(AI_CONTRACT_DIR, 'examples'))
      .filter((f) => f.startsWith('score-request.valid.v12'))
      .map(
        (f) =>
          JSON.parse(
            readFileSync(path.join(AI_CONTRACT_DIR, 'examples', f), 'utf8'),
          ) as ScoreRequest,
      );
    const goldens = readdirSync(path.join(AI_CONTRACT_DIR, 'golden')).flatMap((f) =>
      (
        JSON.parse(readFileSync(path.join(AI_CONTRACT_DIR, 'golden', f), 'utf8')) as {
          expected: (ScoreRequest | null)[];
        }
      ).expected
        .filter((r): r is ScoreRequest => r !== null)
        .slice(0, 10),
    );
    const ai = client();
    for (const request of [...examples, ...goldens]) {
      const outcome = await ai.score(request);
      expect(outcome).toMatchObject({ status: 'scored', contractVersion: '1.2' });
    }
  });

  it.skipIf(!reachable)('a wrong token: unauthorized', async () => {
    const request = JSON.parse(
      readFileSync(
        path.join(AI_CONTRACT_DIR, 'examples', 'score-request.valid.v12-normal-verified.json'),
        'utf8',
      ),
    ) as ScoreRequest;
    expect(await client('w'.repeat(40)).score(request)).toMatchObject({
      status: 'not_scored',
      reason: 'unauthorized',
    });
  });
});
