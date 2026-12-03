/**
 * Verification templates: which ones an organisation uses (Decision 040). The templates themselves are tested
 * against the schema files and DCQL in claims-validation/test/templates.test.ts.
 */
import {
  findTemplate,
  toDcqlQuery,
  type VerificationTemplate,
} from '@univault/claims-validation/templates';
import { and, eq } from 'drizzle-orm';
import { pino } from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  organisations,
  organisationStaff,
  organisationTemplateEvents,
  organisationTemplates,
} from '../src/db/schema.js';
import { loadCredentialSchemas } from '../src/services/credential-schemas.js';
import {
  createTemplatesService,
  type TemplatesService,
} from '../src/services/templates.service.js';
import { authedTestApp, STAFF, type AuthedTestApp } from './auth-helpers.js';
import { dbError } from './db/helpers.js';

const NOW = new Date('2026-12-01T09:00:00.000Z');
const IDS = ['employment-verification', 'kyc-verification', 'age-verification'];
const schemas = loadCredentialSchemas();

let t: AuthedTestApp;
let templates: TemplatesService;
let now = NOW;
let logged: string[] = [];
beforeAll(async () => {
  const logger = pino({ level: 'info' }, { write: (line: string) => void logged.push(line) });
  t = await authedTestApp({}, logger, { now: () => now });
  templates = createTemplatesService(t.database.db, schemas, { now: () => now });
});
afterAll(() => t.database.close());
beforeEach(() => {
  logged = [];
  now = NOW;
});

const bearer = async (email: string) => ({
  Authorization: `Bearer ${await t.tokenFor(email, 'verifier')}`,
});
const list = async (email: string) =>
  request(t.app)
    .get('/api/v1/verifier/templates')
    .set(await bearer(email));
const set = async (email: string, id: string, body: object) =>
  request(t.app)
    .patch(`/api/v1/verifier/templates/${id}`)
    .set(await bearer(email))
    .send(body);
type Sent = { id: string; enabled: boolean; updatedAt: string | null };
const enabledOf = async (email: string) =>
  ((await list(email)).body.templates as Sent[]).filter((x) => x.enabled).map((x) => x.id);
const rowOf = async (organisationId: string, templateId: string) =>
  (
    await t.database.db
      .select()
      .from(organisationTemplates)
      .where(
        and(
          eq(organisationTemplates.organisationId, organisationId),
          eq(organisationTemplates.templateId, templateId),
        ),
      )
  )[0];

// ---------------------------------------------------------------------------
describe('GET /verifier/templates', () => {
  it.each([
    [STAFF.shopAdmin, ['age-verification']],
    [STAFF.shopOfficer, ['age-verification']],
    [STAFF.agencyOfficer, ['employment-verification']],
    [STAFF.bankVerifierOfficer, IDS],
  ])('%s: every template is listed, enabled as seeded', async (email, enabled) => {
    const res = await list(email);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect((res.body.templates as Sent[]).map((x) => x.id)).toEqual(IDS);
    expect(await enabledOf(email)).toEqual(enabled);
  });

  it('a template says what it asks for, why, and with which query; the labels are the schema files’', async () => {
    const res = await list(STAFF.shopOfficer);
    expect((res.body.templates as Sent[])[2]).toEqual({
      id: 'age-verification',
      version: 1,
      name: { en: expect.any(String), si: expect.any(String) },
      purpose: { en: expect.any(String), si: expect.any(String) },
      // what the wallet shows holders for it (Decision 046): staff see the same words
      holderPurpose: { en: 'Confirm you are 18 or older', si: expect.stringMatching(/[඀-෿]/) },
      credentialTypes: [
        {
          vct: schemas.metadata('KYCCredential').vct,
          name: schemas.metadata('KYCCredential').display.name,
        },
      ],
      attributes: [
        {
          path: ['age_over_18'],
          label: schemas.metadata('KYCCredential').display.claims.age_over_18,
          required: true,
          reason: { en: expect.any(String), si: expect.any(String) },
          // the only value accepted (Decision 043): shown to staff, not part of the query
          expected: true,
        },
      ],
      acceptedIssuers: 'any',
      dcql: JSON.parse(JSON.stringify(toDcqlQuery(findTemplate('age-verification')!))),
      enabled: true,
      updatedAt: expect.any(String),
      history: [{ enabled: true, staffName: null, at: expect.any(String) }], // the seed
    });
    expect((res.body.templates as Sent[])[0]).toMatchObject({
      issuerLabel: { en: 'Employer' },
      enabled: false,
      updatedAt: null,
      history: [],
    });
  });

  it('KYC (v2, the newest) asks for the nationality as optional, with the label of the schema file', async () => {
    const kyc = ((await list(STAFF.bankVerifierOfficer)).body.templates as Sent[])[1] as Sent & {
      attributes: { path: string[]; required: boolean }[];
      dcql: unknown;
    };
    expect(kyc.attributes.map((a) => a.path.join('.'))).toEqual([
      'full_name',
      'id_document_type',
      'id_document_number',
      'date_of_birth',
      'nationality',
      'permanent_address',
    ]);
    expect(kyc).toMatchObject({ id: 'kyc-verification', version: 2 });
    expect(kyc.attributes[4]).toMatchObject({
      required: false,
      label: { en: 'Nationality', si: 'ජාතිකත්වය' },
      reason: { en: 'Helps customer due diligence; it may be left out.' },
    });
    expect(kyc.attributes.filter((a) => a.required)).toHaveLength(5);
    expect(kyc.dcql).toEqual(
      JSON.parse(JSON.stringify(toDcqlQuery(findTemplate('kyc-verification')!))),
    );
  });
});

// ---------------------------------------------------------------------------
describe('the history of a template', () => {
  type Change = { enabled: boolean; staffName: string | null; at: string };
  const ID = 'kyc-verification';
  const historyOf = async (email: string, id = ID) =>
    ((await list(email)).body.templates as (Sent & { history: Change[] })[]).find(
      (x) => x.id === id,
    )!.history;
  const events = (id: string) =>
    t.database.db
      .select()
      .from(organisationTemplateEvents)
      .where(
        and(
          eq(organisationTemplateEvents.organisationId, 'agency-a'),
          eq(organisationTemplateEvents.templateId, id),
        ),
      );

  it('says who, when, and on or off, newest first, to officers too; a repetition is no entry', async () => {
    const [admin] = await t.database.db
      .select()
      .from(organisationStaff)
      .where(eq(organisationStaff.email, STAFF.agencyAdmin));
    const steps = [false, true, true, false, false]; // two changes: on, off
    for (const [minute, enabled] of steps.entries()) {
      now = new Date(NOW.getTime() + minute * 60_000);
      expect((await set(STAFF.agencyAdmin, ID, { enabled })).status).toBe(200);
    }
    const at = (minute: number) => new Date(NOW.getTime() + minute * 60_000).toISOString();
    const expected = [
      { enabled: false, staffName: admin!.displayName, at: at(3) },
      { enabled: true, staffName: admin!.displayName, at: at(1) },
    ];
    expect(await historyOf(STAFF.agencyOfficer)).toEqual(expected);
    expect(await events(ID)).toHaveLength(2);
    // the answer of a change has it too
    now = new Date(NOW.getTime() + 600_000);
    const res = await set(STAFF.agencyAdmin, ID, { enabled: true });
    expect(res.body.template.history).toEqual([
      { enabled: true, staffName: admin!.displayName, at: at(10) },
      ...expected,
    ]);
    expect(JSON.stringify(res.body)).not.toContain(STAFF.agencyAdmin); // a name, no address
  });

  it('is of the own organisation and of the one template only', async () => {
    expect(await historyOf(STAFF.shopOfficer)).toEqual([]);
    expect(await historyOf(STAFF.bankVerifierOfficer)).toEqual([
      { enabled: true, staffName: null, at: expect.any(String) },
    ]);
    expect(await historyOf(STAFF.agencyOfficer, 'age-verification')).toEqual([]);
  });

  it('shows the five newest and keeps all', async () => {
    for (let i = 0; i < 6; i += 1) {
      now = new Date(NOW.getTime() + 3_600_000 + i * 60_000);
      await set(STAFF.agencyAdmin, 'age-verification', { enabled: i % 2 === 0 });
    }
    const history = await historyOf(STAFF.agencyAdmin, 'age-verification');
    expect(history.map((h) => h.enabled)).toEqual([false, true, false, true, false]);
    expect(await events('age-verification')).toHaveLength(6);
  });

  it('a refused change leaves no entry, and the state and its entry are stored together or not at all', async () => {
    const before = await events(ID);
    expect((await set(STAFF.agencyOfficer, ID, { enabled: false })).status).toBe(403);
    expect(await events(ID)).toEqual(before);
    await t.database.exec(
      `ALTER TABLE organisation_template_events ADD CONSTRAINT test_refuse CHECK (enabled) NOT VALID`,
    );
    try {
      expect((await set(STAFF.agencyAdmin, ID, { enabled: false })).status).toBe(500);
      expect((await rowOf('agency-a', ID))?.enabled).toBe(true);
      expect(await events(ID)).toEqual(before);
    } finally {
      await t.database.exec(`ALTER TABLE organisation_template_events DROP CONSTRAINT test_refuse`);
      now = new Date(NOW.getTime() + 7_200_000);
      await set(STAFF.agencyAdmin, ID, { enabled: false });
    }
  });

  it('two administrators who enable it at once: one change, one entry', async () => {
    const token = await bearer(STAFF.shopAdmin);
    const answers = await Promise.all(
      [1, 2].map(() =>
        request(t.app)
          .patch('/api/v1/verifier/templates/employment-verification')
          .set(token)
          .send({ enabled: true }),
      ),
    );
    expect(answers.map((a) => a.status)).toEqual([200, 200]);
    expect(await historyOf(STAFF.shopAdmin, 'employment-verification')).toHaveLength(1);
    await set(STAFF.shopAdmin, 'employment-verification', { enabled: false });
  });

  it('disabling what was never enabled stores nothing', async () => {
    const res = await set(STAFF.shopAdmin, ID, { enabled: false });
    expect(res.body.template).toMatchObject({ enabled: false, updatedAt: null, history: [] });
    expect(await rowOf('phone-shop-a', ID)).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
describe('PATCH /verifier/templates/:templateId', () => {
  it('an administrator enables and disables; who and when is stored, ids only are logged', async () => {
    now = new Date('2026-12-01T10:00:00.000Z');
    const on = await set(STAFF.shopAdmin, 'kyc-verification', { enabled: true });
    expect(on.status).toBe(200);
    expect(on.headers['cache-control']).toBe('no-store');
    expect(on.body.template).toMatchObject({
      id: 'kyc-verification',
      enabled: true,
      updatedAt: now.toISOString(),
    });
    const [admin] = await t.database.db
      .select()
      .from(organisationStaff)
      .where(eq(organisationStaff.email, STAFF.shopAdmin));
    expect(await rowOf('phone-shop-a', 'kyc-verification')).toMatchObject({
      enabled: true,
      updatedBy: admin!.id,
      updatedAt: now,
    });
    const line = logged.find((l) => l.includes('Verification template'))!;
    expect(JSON.parse(line)).toMatchObject({
      organisationId: 'phone-shop-a',
      staffId: admin!.id,
      templateId: 'kyc-verification',
      version: 2,
      enabled: true,
    });
    expect(line).not.toContain(STAFF.shopAdmin);
    expect(await enabledOf(STAFF.shopOfficer)).toEqual(['kyc-verification', 'age-verification']);

    const off = await set(STAFF.shopAdmin, 'kyc-verification', { enabled: false });
    expect(off.body.template.enabled).toBe(false);
    expect(await enabledOf(STAFF.shopAdmin)).toEqual(['age-verification']);
  });

  it('saying it again changes nothing: the first decision stays', async () => {
    await set(STAFF.shopAdmin, 'employment-verification', { enabled: true });
    const before = await rowOf('phone-shop-a', 'employment-verification');
    logged = [];
    now = new Date(NOW.getTime() + 60_000);
    const res = await set(STAFF.shopAdmin, 'employment-verification', { enabled: true });
    expect(res.status).toBe(200);
    expect(res.body.template.updatedAt).toBe(NOW.toISOString());
    expect(await rowOf('phone-shop-a', 'employment-verification')).toEqual(before);
    expect(logged.filter((l) => l.includes('Verification template'))).toEqual([]);
    await set(STAFF.shopAdmin, 'employment-verification', { enabled: false });
  });

  it('touches the own organisation only, and nobody else sees it', async () => {
    const others = async () => [
      await enabledOf(STAFF.agencyAdmin),
      await enabledOf(STAFF.bankVerifierOfficer),
    ];
    const before = await others();
    await set(STAFF.shopAdmin, 'age-verification', { enabled: false });
    expect(await others()).toEqual(before);
    expect((await rowOf('bank-a', 'age-verification'))?.enabled).toBe(true);
    await set(STAFF.shopAdmin, 'age-verification', { enabled: true });
  });

  it.each([STAFF.agencyOfficer, STAFF.bankVerifierOfficer])(
    '%s: an officer may not (403), and nothing changes',
    async (email) => {
      const before = await enabledOf(email);
      const res = await set(email, 'employment-verification', { enabled: false });
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
      expect(await enabledOf(email)).toEqual(before);
    },
  );

  it.each(['everything', 'EMPLOYMENT-VERIFICATION', 'age-verification@1', '__proto__'])(
    'an unknown template (%s) is not found, and nothing is stored',
    async (id) => {
      const res = await set(STAFF.shopAdmin, id, { enabled: true });
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('TEMPLATE_NOT_FOUND');
      expect(await rowOf('phone-shop-a', id)).toBeUndefined();
    },
  );

  it.each([
    ['nothing', {}],
    ['a text', { enabled: 'true' }],
    ['null', { enabled: null }],
    ['another organisation', { enabled: true, organisationId: 'bank-a' }],
    ['its own attributes', { enabled: true, attributes: [{ path: ['email'] }] }],
  ])('refuses %s (400)', async (_label, body) => {
    const res = await set(STAFF.shopAdmin, 'age-verification', body);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('refuses an id longer than any template’s (400)', async () => {
    expect((await set(STAFF.shopAdmin, 'x'.repeat(61), { enabled: true })).status).toBe(400);
  });

  it('without a token: 401', async () => {
    expect((await request(t.app).get('/api/v1/verifier/templates')).status).toBe(401);
  });
});

// ---------------------------------------------------------------------------
describe('assertTemplateEnabled', () => {
  const refused = (code: string, status: number) =>
    expect.objectContaining({ code, status }) as unknown;

  it('gives the template of an organisation that enabled it', async () => {
    expect(await templates.assertTemplateEnabled('phone-shop-a', 'age-verification')).toBe(
      findTemplate('age-verification'),
    );
  });

  it.each([
    ['never enabled', 'agency-a', 'kyc-verification'],
    ['an organisation that only issues', 'employer-a', 'employment-verification'],
    ['an organisation that does not exist', 'nobody', 'age-verification'],
  ])('refuses: %s', async (_label, organisation, id) => {
    await expect(templates.assertTemplateEnabled(organisation, id)).rejects.toEqual(
      refused('TEMPLATE_NOT_ENABLED', 403),
    );
  });

  it('refuses from the moment it is disabled, and what another organisation enabled does not count', async () => {
    await set(STAFF.agencyAdmin, 'employment-verification', { enabled: false });
    await expect(
      templates.assertTemplateEnabled('agency-a', 'employment-verification'),
    ).rejects.toEqual(refused('TEMPLATE_NOT_ENABLED', 403));
    await templates.assertTemplateEnabled('bank-a', 'employment-verification');
    await set(STAFF.agencyAdmin, 'employment-verification', { enabled: true });
    await templates.assertTemplateEnabled('agency-a', 'employment-verification');
  });

  it('refuses an organisation that may not verify any more', async () => {
    const canVerify = (value: boolean) =>
      t.database.db
        .update(organisations)
        .set({ canVerify: value })
        .where(eq(organisations.id, 'bank-a'));
    await canVerify(false);
    try {
      await expect(templates.assertTemplateEnabled('bank-a', 'kyc-verification')).rejects.toEqual(
        refused('TEMPLATE_NOT_ENABLED', 403),
      );
    } finally {
      await canVerify(true);
    }
  });

  it('refuses a template that does not exist, also with a row of one that was removed', async () => {
    await t.database.db
      .insert(organisationTemplates)
      .values({ organisationId: 'bank-a', templateId: 'removed-template', enabled: true });
    for (const id of ['removed-template', 'everything'])
      await expect(templates.assertTemplateEnabled('bank-a', id)).rejects.toEqual(
        refused('TEMPLATE_NOT_FOUND', 404),
      );
    expect(await enabledOf(STAFF.bankAdmin)).toEqual(IDS); // and it is not listed
  });

  it('uses the newest version of what was enabled', async () => {
    const v1 = findTemplate('age-verification')!;
    const v2: VerificationTemplate = { ...v1, version: 2 };
    const service = createTemplatesService(t.database.db, schemas, {
      now: () => now,
      templates: [v1, v2],
    });
    expect((await service.assertTemplateEnabled('phone-shop-a', v1.id)).version).toBe(2);
  });
});

// ---------------------------------------------------------------------------
describe('the rules of the table and of the start', () => {
  it('only for organisations that verify, only ids, one row per template', async () => {
    const add = (organisationId: string, templateId: string) =>
      t.database.db
        .insert(organisationTemplates)
        .values({ organisationId, templateId, enabled: true });
    expect(await dbError(add('employer-a', 'age-verification'))).toContain(
      'may not verify credentials',
    );
    expect(await dbError(add('phone-shop-a', 'Age <b>'))).toContain('check constraint');
    expect(await dbError(add('phone-shop-a', 'age-verification'))).toContain(
      'organisation_templates_pkey',
    );
  });

  it('the server does not start with a template that the schemas cannot answer', () => {
    const broken: VerificationTemplate = {
      ...findTemplate('age-verification')!,
      attributes: [{ path: ['age_over_21'], required: true, reason: { en: 'r', si: 'r' } }],
    };
    expect(() =>
      createTemplatesService(t.database.db, schemas, { now: () => now, templates: [broken] }),
    ).toThrow(/age-verification v1: .*age_over_21 is not in the schema/);
  });
});
