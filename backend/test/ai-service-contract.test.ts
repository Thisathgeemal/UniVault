/**
 * The AI service contract 1.2 (docs/api/ai-service, Decisions 068-072, 075; 1.0 and 1.1 requests still accepted), checked from the Node side: the JSON Schemas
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
import { MAX_SECONDS_SINCE_LAST_SESSION } from '../src/services/verification-events.js';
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

describe('AI service contract 1.2: JSON Schemas and shared examples', () => {
  it('has the four schemas, each JSON Schema 2020-12 with a contract id', () => {
    for (const name of SCHEMAS) {
      const s = schema(name);
      expect(s.$schema).toBe('https://json-schema.org/draft/2020-12/schema');
      expect(s.$id).toBe(`urn:univault:ai-service:contract:1.2:${name}`);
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

  it('names contract versions 1.0, 1.1 and 1.2 in the request, the score response and health', () => {
    for (const name of ['score-request', 'score-response', 'health-response']) {
      const props = schema(name).properties as Record<string, { enum?: unknown[] }>;
      expect(props.contract_version!.enum).toEqual(['1.0', '1.1', '1.2']);
    }
  });

  it('1.1 fields: required in a 1.1 request, refused in a 1.0 one, every one covered by an invalid example', () => {
    const validate = validators['score-request']!;
    const v11 = readJson(new URL('score-request.valid.v11-normal-verified.json', examplesDir));
    const v10 = readJson(new URL('score-request.valid.normal-verified.json', examplesDir));
    const fields: [part: 'event' | 'context', name: string][] = [
      ['event', 'device_unrecognised'],
      ['context', 'credential_verifications_1h'],
      ['context', 'credential_distinct_verifiers_1h'],
      ['context', 'org_unrecognised_device_1h'],
    ];
    for (const [part, name] of fields) {
      const without = structuredClone(v11) as Record<string, Json>;
      delete without[part]![name];
      expect(validate(without), `1.1 without ${name}`).toBe(false);
      const extra = structuredClone(v10) as Record<string, Json>;
      extra[part]![name] = (v11 as Record<string, Json>)[part]![name];
      expect(validate(extra), `1.0 with ${name}`).toBe(false);
    }
    expect(validate(v11)).toBe(true);
    expect(validate(v10)).toBe(true);
    // the contract's 1.1 fields are the events table's (migration 0026), by meaning
    expect(examples.filter((e) => e.file.includes('.invalid.v1')).length).toBeGreaterThanOrEqual(9);
  });

  it('1.2 fields (Decision 075): required in a 1.2 request, refused in 1.1 and 1.0 ones; null only for the gap', () => {
    const validate = validators['score-request']!;
    const v12 = readJson(new URL('score-request.valid.v12-normal-verified.json', examplesDir));
    const v11 = readJson(new URL('score-request.valid.v11-normal-verified.json', examplesDir));
    const v10 = readJson(new URL('score-request.valid.normal-verified.json', examplesDir));
    for (const name of ['org_distinct_credentials_1h', 'org_seconds_since_last_session']) {
      const without = structuredClone(v12) as Record<string, Json>;
      delete without.context![name];
      expect(validate(without), `1.2 without ${name}`).toBe(false);
      for (const older of [v11, v10]) {
        const extra = structuredClone(older) as Record<string, Json>;
        extra.context![name] = 0;
        expect(validate(extra), `${String(older.contract_version)} with ${name}`).toBe(false);
      }
    }
    // a 1.2 request still needs every 1.1 field
    const noV11 = structuredClone(v12) as Record<string, Json>;
    delete noV11.event!.device_unrecognised;
    expect(validate(noV11)).toBe(false);
    // null: the first session (no previous one); never for the distinct count
    const first = structuredClone(v12) as Record<string, Json>;
    first.context!.org_seconds_since_last_session = null;
    expect(validate(first)).toBe(true);
    first.context!.org_distinct_credentials_1h = null;
    expect(validate(first)).toBe(false);
    expect(validate(v12)).toBe(true);
    expect(examples.filter((e) => e.file.includes('.invalid.v12-')).length).toBeGreaterThanOrEqual(
      8,
    );
  });

  it('the 1.2 maximum of the gap is the backend cap (MAX_SECONDS_SINCE_LAST_SESSION)', () => {
    const context = (
      (schema('score-request').properties as Record<string, Json>).context as {
        properties: Record<string, { maximum?: number }>;
      }
    ).properties;
    expect(context.org_seconds_since_last_session!.maximum).toBe(MAX_SECONDS_SINCE_LAST_SESSION);
    expect(context.org_distinct_credentials_1h!.maximum).toBe(1_000_000);
  });
});

describe("AI service contract 1.2: the schema's codes are the backend's", () => {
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
