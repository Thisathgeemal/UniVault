/**
 * Compromised issuer keys (Decision 058, migration 0022): markCompromised() (the CLI's `npm run keys:compromise`), the
 * published key set without the key, the database rules (only a retired key; final), and the presentation lookup that
 * hands the mark to verifyPresentationForSession() (issuer_key_revoked).
 */
import { generateIssuerKeys, type IssuerKeyPair } from '@univault/crypto-core/node';
import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { issuerKeys } from '../src/db/schema.js';
import { createIssuerKeysService } from '../src/services/issuer-keys.service.js';
import { authedTestApp, type AuthedTestApp } from './auth-helpers.js';

const ISSUER = 'employer-a';
let t: AuthedTestApp;
let active: IssuerKeyPair;
let retired: IssuerKeyPair;
let other: IssuerKeyPair;
let raced: IssuerKeyPair;

const insert = (key: IssuerKeyPair, status: 'active' | 'retired', issuerId = ISSUER) =>
  t.database.db.insert(issuerKeys).values({
    kid: key.kid,
    issuerId,
    publicJwk: key.publicJwk as unknown as Record<string, unknown>,
    status,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    retiredAt: status === 'retired' ? new Date('2026-06-01T00:00:00Z') : null,
  });

const service = () =>
  createIssuerKeysService(t.database.db, {
    // markCompromised() and the JWKS read no private key
    keyStore: {} as never,
    publicBaseUrl: 'https://univault.example',
  });

beforeAll(async () => {
  t = await authedTestApp();
  [active, retired, other, raced] = await Promise.all([
    generateIssuerKeys(),
    generateIssuerKeys(),
    generateIssuerKeys(),
    generateIssuerKeys(),
  ]);
  await t.database.db.delete(issuerKeys).where(eq(issuerKeys.issuerId, ISSUER));
  await insert(active, 'active');
  await insert(retired, 'retired');
  await insert(other, 'retired', 'bank-a');
  await insert(raced, 'retired');
});

const AT = new Date('2026-12-02T08:00:00Z');

describe('markCompromised()', () => {
  it('refuses an unknown kid, and a key of another issuer, as unknown', async () => {
    expect(await service().markCompromised(ISSUER, 'nobody', AT)).toBe('unknown');
    expect(await service().markCompromised(ISSUER, other.kid, AT)).toBe('unknown');
  });

  it('refuses the active key (rotate first)', async () => {
    expect(await service().markCompromised(ISSUER, active.kid, AT)).toBe('active');
    const [row] = await t.database.db
      .select()
      .from(issuerKeys)
      .where(eq(issuerKeys.kid, active.kid));
    expect(row!.compromisedAt).toBeNull();
  });

  it('marks a retired key once; a second time is "already" and keeps the first time', async () => {
    expect(await service().markCompromised(ISSUER, retired.kid, AT)).toBe('compromised');
    expect(await service().markCompromised(ISSUER, retired.kid, new Date())).toBe('already');
    const [row] = await t.database.db
      .select()
      .from(issuerKeys)
      .where(eq(issuerKeys.kid, retired.kid));
    expect(row!.compromisedAt).toEqual(AT);
  });

  it('two marks at once: one is "compromised", the other "already" (the update only touches an unmarked key)', async () => {
    const results = await Promise.all([
      service().markCompromised(ISSUER, raced.kid, AT),
      service().markCompromised(ISSUER, raced.kid, AT),
    ]);
    expect(results.sort()).toEqual(['already', 'compromised']);
  });
});

describe('generateKey(): nothing half-done', () => {
  const NEW_KID = 'G'.repeat(43); // the form of an RFC 7638 thumbprint (migration 0001)
  const fakeKeyStore = (publicJwk: Record<string, unknown>, reload = vi.fn(async () => {})) => {
    const discard = vi.fn(async () => {});
    return {
      discard,
      reload,
      keyStore: {
        createKeyPair: vi.fn(async () => ({
          kid: NEW_KID,
          publicJwk,
          createdAt: new Date().toISOString(),
          discard,
        })),
        reload,
      } as never,
    };
  };
  const activeKid = async () =>
    (
      await t.database.db
        .select({ kid: issuerKeys.kid })
        .from(issuerKeys)
        .where(sql`${issuerKeys.issuerId} = ${ISSUER} and ${issuerKeys.status} = 'active'`)
    ).map((r) => r.kid);

  it('an unknown issuer is refused before a key pair is made', async () => {
    const fake = fakeKeyStore({});
    const keys = createIssuerKeysService(t.database.db, {
      keyStore: fake.keyStore,
      publicBaseUrl: 'https://univault.example',
    });
    await expect(keys.generateKey('no-such-issuer')).rejects.toMatchObject({ status: 404 });
    expect(
      (fake.keyStore as { createKeyPair: () => unknown }).createKeyPair,
    ).not.toHaveBeenCalled();
  });

  it('the database refuses the new key: the transaction rolls back and the unpublished private key is discarded', async () => {
    // the CHECK of migration 0001 (public_jwk.kid = kid) refuses the insert, after the retire in the same transaction
    const fake = fakeKeyStore({ kty: 'RSA', kid: 'another-kid' });
    const keys = createIssuerKeysService(t.database.db, {
      keyStore: fake.keyStore,
      publicBaseUrl: 'https://univault.example',
    });
    await expect(keys.generateKey(ISSUER)).rejects.toThrow();
    expect(fake.discard).toHaveBeenCalledTimes(1);
    expect(fake.reload).not.toHaveBeenCalled();
    expect(await activeKid()).toEqual([active.kid]);
  });

  it('the reload fails after the key is published: the published key is kept (not discarded)', async () => {
    const fake = fakeKeyStore(
      { ...active.publicJwk, kid: NEW_KID },
      vi.fn(async () => {
        throw new Error('reload failed');
      }),
    );
    const keys = createIssuerKeysService(t.database.db, {
      keyStore: fake.keyStore,
      publicBaseUrl: 'https://univault.example',
    });
    await expect(keys.generateKey(ISSUER)).rejects.toThrow('reload failed');
    expect(fake.discard).not.toHaveBeenCalled();
    expect(await activeKid()).toEqual([NEW_KID]);
    // put the fixture back: the original key active again
    await t.database.db.delete(issuerKeys).where(eq(issuerKeys.kid, NEW_KID));
    await t.database.db
      .update(issuerKeys)
      .set({ status: 'active', retiredAt: null })
      .where(eq(issuerKeys.kid, active.kid));
  });
});

describe('published key set and key list', () => {
  it('the JWKS leaves the compromised key out, keeps the active one', async () => {
    const res = await request(t.app).get(`/api/v1/issuers/${ISSUER}/keys`);
    expect(res.status).toBe(200);
    const kids = (res.body.keys as { kid: string }[]).map((k) => k.kid);
    expect(kids).toContain(active.kid);
    expect(kids).not.toContain(retired.kid);
  });

  it('the staff key list shows when it was marked (and no key material)', async () => {
    const token = await t.tokenFor('admin@serendib-trading.example');
    const res = await request(t.app)
      .get(`/api/v1/issuers/${ISSUER}/signing-keys`)
      .set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    const entry = (res.body.keys as { kid: string; compromisedAt: string | null }[]).find(
      (k) => k.kid === retired.kid,
    );
    expect(entry?.compromisedAt).toBe(AT.toISOString());
    expect(JSON.stringify(res.body)).not.toMatch(/PRIVATE KEY|"d":/);
  });
});

describe('database rules (migration 0022)', () => {
  it('the mark is final: it cannot be removed or moved', async () => {
    await expect(
      t.database.db.execute(
        sql`UPDATE issuer_keys SET compromised_at = NULL WHERE kid = ${retired.kid}`,
      ),
    ).rejects.toThrow();
    await expect(
      t.database.db.execute(
        sql`UPDATE issuer_keys SET compromised_at = now() WHERE kid = ${retired.kid}`,
      ),
    ).rejects.toThrow();
  });

  it('only a retired key can carry the mark', async () => {
    await expect(
      t.database.db.execute(
        sql`UPDATE issuer_keys SET compromised_at = now() WHERE kid = ${active.kid}`,
      ),
    ).rejects.toThrow();
  });
});
