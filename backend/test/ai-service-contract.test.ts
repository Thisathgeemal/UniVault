/**
 * The AI service contract 1.0 (docs/api/ai-service, Decisions 068-070), checked from the Node side: the JSON Schemas
 * compile under Ajv's JSON Schema 2020-12 in strict mode, every shared example file is accepted or rejected as its
 * name says (the Python service's pydantic models are checked against the same files: ai-service/tests), and the
 * schema's codes are the backend's own (a new reason code, refusal, wallet error, event type or outcome fails here
 * until the contract lists it). No HTTP: the integration is a later task.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';
import {
  SUBMISSION_REFUSALS,
  VERIFICATION_EVENT_OUTCOMES,
  VERIFICATION_EVENT_TYPES,
} from '../src/db/schema.js';
import { REASON_CODES } from '../src/services/presentation-verification.js';
import {
  WALLET_ERROR_CODES,
  WALLET_ERROR_OTHER,
} from '../src/services/verification-sessions.service.js';

const contractDir = new URL('../../docs/api/ai-service/', import.meta.url);
const examplesDir = new URL('examples/', contractDir);
const SCHEMAS = ['score-request', 'score-response', 'health-response', 'error'] as const;

type Json = Record<string, unknown>;
const readJson = (url: URL): Json => JSON.parse(readFileSync(url, 'utf8')) as Json;
const schema = (name: string) => readJson(new URL(`${name}.schema.json`, contractDir));

const ajv = new Ajv2020({ allErrors: true, strict: true, allowUnionTypes: true });
const validators = Object.fromEntries(SCHEMAS.map((name) => [name, ajv.compile(schema(name))]));

const examples = readdirSync(fileURLToPath(examplesDir))
  .filter((file) => file.endsWith('.json'))
  .sort()
  .map((file) => {
    const [schemaName, label] = file.split('.') as [string, string];
    return { file, schemaName, label };
  });

const requestEvent = () =>
  (
    (schema('score-request').properties as Record<string, Json>).event as {
      properties: Record<string, { enum?: unknown[]; items?: { enum: unknown[] } }>;
    }
  ).properties;

describe('AI service contract 1.0: JSON Schemas and shared examples', () => {
  it('has the four schemas, each JSON Schema 2020-12 with a contract id', () => {
    for (const name of SCHEMAS) {
      const s = schema(name);
      expect(s.$schema).toBe('https://json-schema.org/draft/2020-12/schema');
      expect(s.$id).toBe(`urn:univault:ai-service:contract:1.0:${name}`);
      expect(s.additionalProperties).toBe(false);
    }
  });

  it('has valid and invalid examples for every schema, and nothing else', () => {
    for (const name of SCHEMAS) {
      const labels = new Set(examples.filter((e) => e.schemaName === name).map((e) => e.label));
      expect([...labels].sort(), name).toEqual(['invalid', 'valid']);
    }
    expect(examples.every((e) => (SCHEMAS as readonly string[]).includes(e.schemaName))).toBe(true);
    expect(examples.length).toBeGreaterThanOrEqual(50);
  });

  it.each(examples)('$file is $label', ({ file, schemaName, label }) => {
    const validate = validators[schemaName]!;
    const ok = validate(readJson(new URL(file, examplesDir)));
    expect(ok, JSON.stringify(validate.errors)).toBe(label === 'valid');
  });

  it('pins contract_version 1.0 in the request, the score response and health', () => {
    for (const name of ['score-request', 'score-response', 'health-response']) {
      const props = schema(name).properties as Record<string, { const?: unknown }>;
      expect(props.contract_version!.const).toBe('1.0');
    }
  });
});

describe("AI service contract 1.0: the schema's codes are the backend's", () => {
  it('reason codes = REASON_CODES + SUBMISSION_REFUSALS + WALLET_ERROR_CODES + wallet_error', () => {
    const listed = requestEvent().reason_codes!.items!.enum;
    expect([...listed].sort()).toEqual(
      [...REASON_CODES, ...SUBMISSION_REFUSALS, ...WALLET_ERROR_CODES, WALLET_ERROR_OTHER].sort(),
    );
  });

  it('event types and outcomes are the events table’s', () => {
    expect([...requestEvent().event_type!.enum!].sort()).toEqual(
      [...VERIFICATION_EVENT_TYPES].sort(),
    );
    expect([...requestEvent().outcome!.enum!].filter((v) => v !== null).sort()).toEqual(
      [...VERIFICATION_EVENT_OUTCOMES].sort(),
    );
  });

  it('credential_type has the pattern recordEvent() enforces', () => {
    const source = readFileSync(
      new URL('../src/services/verification-events.ts', import.meta.url),
      'utf8',
    );
    const backendPattern = /const CREDENTIAL_TYPE = \/(.+)\/;/.exec(source)?.[1];
    const contractPattern = (requestEvent().credential_type as unknown as { pattern: string })
      .pattern;
    expect(backendPattern).toBeDefined();
    expect(contractPattern).toBe(backendPattern);
  });

  it('never has a field for an identifier, a hint or a free text (Decision 070)', () => {
    const request = schema('score-request');
    const names = [
      ...Object.keys(request.properties as Json),
      ...Object.keys(requestEvent()),
      ...Object.keys(
        ((request.properties as Record<string, Json>).context as { properties: Json }).properties,
      ),
    ];
    for (const banned of [
      'org',
      'org_id',
      'session',
      'session_id',
      'issuer_org',
      'network_hint',
      'wallet_version',
      'nonce',
      'state',
      'claims',
      'ip',
      'user_agent',
      'token',
    ])
      expect(names).not.toContain(banned);
  });
});
