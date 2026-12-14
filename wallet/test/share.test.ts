/**
 * Sharing (src/verifier/share.ts, sharePendingRequest(), the vault's share history): which claims are disclosed, the
 * presentation and its KB-JWT checked with crypto-core, the form-encoded answer, every way sending can end (no second
 * request after an answer), and a history of claim NAMES only.
 */
import {
  decodeDisclosures,
  verifyKeyBinding,
  verifySdJwt,
  type IssuerPublicJwk,
} from '@univault/crypto-core';
import * as appInfo from '../src/config/app-info';
import { mintAuthProof } from '../src/security/auth-proof';
import { getPublicJwk } from '../src/security/keys';
import { badgeOf } from '../src/history/presentation';
import { formatTime } from '../src/lib/format';
import * as vault from '../src/vault/vault';
import type { CredentialQuery } from '../src/verifier/dcql';
import { parseRequestLink } from '../src/verifier/parse-request';
import {
  clearPendingRequest,
  declineRequest,
  getPendingRequest,
  noteShareStarted,
  noteShareStopped,
  sharePendingRequest,
  startRequest,
} from '../src/verifier/pending-request';
import {
  buildPresentation,
  claimsToShare,
  holderOutcomeOf,
  SEND_ATTEMPTS,
  sendPresentation,
  vpTokenOf,
} from '../src/verifier/share';
import { issueSdJwt, issuerJwk } from './receive-helpers';
import {
  CLIENT_ID,
  EMPLOYMENT,
  link,
  NONCE,
  optionalDcql,
  PLATFORM,
  RequestWorld,
  RESPONSE_URI,
  STATE,
} from './request-helpers';
import { newRecord } from './vault-helpers';

const CLAIMS = {
  full_name: 'Zyx Share Person',
  employee_id: 'ZX-80808',
  designation: 'Clerk',
  department: 'Zyx Secret Department',
};
const NOW = 1_796_000_000_000;
/** What authenticateForShare() gives after a successful check (made directly here: the UI tests cover the check). */
const proof = (nonce = NONCE, signatures = 1) =>
  mintAuthProof({ nonce, signatures, now: Date.now() });
const query = (sets: string[][], vcts = [EMPLOYMENT]): CredentialQuery => ({
  id: 'employment-verification',
  vcts,
  types: ['EmploymentCredential'],
  claims: [...new Set(sets.flat())].map((name) => ({
    name,
    required: sets.every((set) => set.includes(name)),
  })),
  sets,
});
const realFetch = globalThis.fetch;

beforeEach(() => {
  jest.spyOn(appInfo, 'privateHttpOffersAllowed').mockReturnValue(true);
});
afterEach(() => {
  clearPendingRequest();
  globalThis.fetch = realFetch;
  delete process.env.EXPO_PUBLIC_API_BASE_URL;
  jest.restoreAllMocks();
  vault.closeVault();
});

async function credential(claims: Record<string, string> = CLAIMS) {
  const record = await newRecord({ credentialType: 'EmploymentCredential' });
  const sdJwt = issueSdJwt(await getPublicJwk(record.holderKid), { claims });
  return { ...record, sdJwt };
}

// ---------------------------------------------------------------------------
describe('claimsToShare()', () => {
  const credentialWith = (disclosed: string[], visible: string[] = ['iss', 'vct']) => ({
    disclosed: new Set(disclosed),
    visible: new Set(visible),
  });

  it('the verifier’s preferred set, only its disclosures; never a claim more', () => {
    const q = query([['full_name', 'employee_id', 'designation']]);
    expect(claimsToShare(q, credentialWith([...Object.keys(CLAIMS)]))).toEqual([
      'full_name',
      'employee_id',
      'designation',
    ]);
  });

  it('the first set the credential can answer; a visible claim is not disclosed again', () => {
    const q = query([
      ['full_name', 'designation', 'employee_id'],
      ['full_name', 'designation'],
    ]);
    expect(claimsToShare(q, credentialWith(['full_name', 'designation']))).toEqual([
      'full_name',
      'designation',
    ]);
    expect(claimsToShare(q, credentialWith(['full_name'], ['designation', 'employee_id']))).toEqual(
      ['full_name'],
    );
  });

  it('a required claim missing: null (the credential does not answer)', () => {
    const q = query([['full_name', 'employee_id']]);
    expect(claimsToShare(q, credentialWith(['full_name', 'designation']))).toBeNull();
  });

  describe('optional claims (Decision 047)', () => {
    // full_name, employee_id required; designation, work_location optional; every combination listed
    const q = query([
      ['full_name', 'employee_id', 'designation', 'work_location'],
      ['full_name', 'employee_id', 'designation'],
      ['full_name', 'employee_id', 'work_location'],
      ['full_name', 'employee_id'],
    ]);
    const all = credentialWith([
      'full_name',
      'employee_id',
      'designation',
      'work_location',
      'department',
    ]);

    it('off by default: the required claims only', () => {
      expect(claimsToShare(q, all)).toEqual(['full_name', 'employee_id']);
      expect(claimsToShare(q, all, new Set())).toEqual(['full_name', 'employee_id']);
    });

    it('each optional claim only when turned on; both; in the request’s order', () => {
      expect(claimsToShare(q, all, new Set(['designation']))).toEqual([
        'full_name',
        'employee_id',
        'designation',
      ]);
      expect(claimsToShare(q, all, new Set(['work_location']))).toEqual([
        'full_name',
        'employee_id',
        'work_location',
      ]);
      expect(claimsToShare(q, all, new Set(['work_location', 'designation']))).toEqual([
        'full_name',
        'employee_id',
        'designation',
        'work_location',
      ]);
    });

    it('a name that is no optional claim, or one the credential lacks, adds nothing', () => {
      expect(claimsToShare(q, all, new Set(['department', 'full_name']))).toEqual([
        'full_name',
        'employee_id',
      ]);
      const lacking = credentialWith(['full_name', 'employee_id']);
      expect(claimsToShare(q, lacking, new Set(['designation']))).toEqual([
        'full_name',
        'employee_id',
      ]);
    });

    it('an optional claim the credential always shows goes anyway, and is not disclosed again', () => {
      const visible = credentialWith(['full_name', 'employee_id'], ['iss', 'designation']);
      expect(claimsToShare(q, visible)).toEqual(['full_name', 'employee_id']);
    });

    it('a combination that is no listed set: null, so nothing can be signed', () => {
      // hand-made: dcql.ts refuses such claim_sets, so this is the last line of defence
      const alternatives = query([
        ['full_name', 'designation'],
        ['full_name', 'work_location'],
      ]);
      expect(claimsToShare(alternatives, all)).toBeNull();
      expect(claimsToShare(alternatives, all, new Set(['designation']))).toEqual([
        'full_name',
        'designation',
      ]);
    });
  });
});

// ---------------------------------------------------------------------------
describe('buildPresentation()', () => {
  it('only the requested disclosures and a KB-JWT that crypto-core accepts (typ, aud, nonce, sd_hash)', async () => {
    vault.openVault();
    const { sdJwt, holderKid } = await credential();
    const names = ['full_name', 'employee_id', 'designation'];
    const presentation = await buildPresentation({
      sdJwt,
      holderKid,
      claimNames: names,
      clientId: CLIENT_ID,
      nonce: NONCE,
      now: NOW,
      proof: proof(),
    });
    const disclosed = decodeDisclosures(presentation);
    expect(disclosed.valid).toBe(true);
    expect(disclosed.disclosures.map(({ name }) => name)).toEqual(names);
    expect(presentation).not.toContain(Buffer.from(CLAIMS.department).toString('base64url'));
    // the issuer's signature still holds, and the key binding is for this verifier and this request
    expect((await verifySdJwt(presentation, issuerJwk as IssuerPublicJwk)).valid).toBe(true);
    const check = (expectedAud: string, expectedNonce: string) =>
      verifyKeyBinding(presentation, {
        expectedAud,
        expectedNonce,
        now: NOW / 1000,
        maxAgeSeconds: 300,
      });
    expect(check(CLIENT_ID, NONCE)).toMatchObject({ valid: true, iat: NOW / 1000 });
    expect(check('verifier_attestation:https://other.example', NONCE)).toEqual({
      valid: false,
      error: 'WRONG_AUDIENCE',
    });
    expect(check(CLIENT_ID, 'another-nonce')).toEqual({ valid: false, error: 'WRONG_NONCE' });
    const kb = presentation.slice(presentation.lastIndexOf('~') + 1);
    expect(JSON.parse(Buffer.from(kb.split('.')[0]!, 'base64url').toString())).toEqual({
      typ: 'kb+jwt',
      alg: 'ES256',
    });
    // a claim the credential cannot disclose is an error, never silently left out
    await expect(
      buildPresentation({
        sdJwt,
        holderKid,
        claimNames: ['email'],
        clientId: CLIENT_ID,
        nonce: NONCE,
        proof: proof(),
      }),
    ).rejects.toThrow();
  });

  it('vp_token: the DCQL answer, a list with the presentation per query', () => {
    expect(JSON.parse(vpTokenOf(new Map([['q1', 'p~kb']])))).toEqual({ q1: ['p~kb'] });
  });
});

// ---------------------------------------------------------------------------
describe('the verifier’s outcome (univault_outcome, Decision 049)', () => {
  it.each([
    ['accepted', '{"univault_outcome":"accepted"}', 'accepted'],
    ['rejected', '{"univault_outcome":"rejected"}', 'rejected'],
    ['other members are ignored', '{"univault_outcome":"accepted","x":1}', 'accepted'],
    ['missing: delivered, outcome unknown', '{}', 'shared'],
    ['an unknown value', '{"univault_outcome":"verified"}', 'shared'],
    ['another letter case', '{"univault_outcome":"Accepted"}', 'shared'],
    ['not a string', '{"univault_outcome":true}', 'shared'],
    ['an array', '["accepted"]', 'shared'],
    ['null', 'null', 'shared'],
    ['a bare string', '"accepted"', 'shared'],
    ['malformed JSON', '{"univault_outcome":', 'shared'],
    ['no body', '', 'shared'],
  ])('%s', (_label, body, expected) => {
    expect(holderOutcomeOf(body)).toBe(expected);
  });

  it.each([
    ['{"univault_outcome":"accepted"}', 'accepted'],
    ['{"univault_outcome":"rejected"}', 'rejected'],
    ['{"univault_outcome":"maybe"}', 'shared'],
    ['not json', 'shared'],
  ])('sendPresentation(): a 200 with %s → %s', async (body, expected) => {
    const fetchImpl = jest.fn(
      async () =>
        new Response(body, { status: 200, headers: { 'Content-Type': 'application/json' } }),
    ) as unknown as typeof fetch;
    expect(
      await sendPresentation({ responseUri: RESPONSE_URI, state: STATE }, '{"q":["p"]}', {
        fetchImpl,
      }),
    ).toBe(expected);
  });
});

// ---------------------------------------------------------------------------
describe('sendPresentation()', () => {
  const REQUEST = { responseUri: RESPONSE_URI, state: STATE };
  type Reply = number | Error | 'hang' | 'html';
  function server(...replies: Reply[]) {
    const calls: { url: string; body: string; type: string | null }[] = [];
    const fetchImpl = jest.fn(async (url: string, init: RequestInit = {}) => {
      calls.push({
        url,
        body: String(init.body),
        type: new Headers(init.headers).get('content-type'),
      });
      const reply = replies[calls.length - 1] ?? 200;
      if (reply instanceof Error) throw reply;
      if (reply === 'hang') return new Promise<Response>(() => undefined);
      if (reply === 'html')
        return new Response('<p>proxy</p>', { headers: { 'Content-Type': 'text/html' } });
      return new Response(reply === 200 ? '{}' : '{"error":"invalid_request"}', {
        status: reply,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as unknown as typeof fetch;
    return { calls, fetchImpl };
  }
  const NETWORK = new TypeError('Network request failed');

  it('form-encoded vp_token and state, to the response_uri; 200 = shared, once', async () => {
    const { calls, fetchImpl } = server(200);
    expect(await sendPresentation(REQUEST, '{"q":["p"]}', { fetchImpl })).toBe('shared');
    expect(calls).toEqual([
      {
        url: RESPONSE_URI,
        type: 'application/x-www-form-urlencoded',
        body: `vp_token=${encodeURIComponent('{"q":["p"]}')}&state=${STATE}`,
      },
    ]);
    // without a state: none is sent
    const plain = server(200);
    await sendPresentation({ ...REQUEST, state: null }, 'x', { fetchImpl: plain.fetchImpl });
    expect(plain.calls[0]!.body).toBe('vp_token=x');
  });

  it.each<[string, Reply[], string, number]>([
    ['400: refused, never sent again', [400], 'refused', 1],
    ['another 4xx: refused', [404], 'refused', 1],
    ['429: unknown, no second request', [429], 'unknown', 1],
    ['500: unknown (it may have been taken), no second request', [500], 'unknown', 1],
    [
      'an answer that is no JSON (a proxy page): unknown, no second request',
      ['html'],
      'unknown',
      1,
    ],
    ['no answer, then 200: shared on the second try', [NETWORK, 200], 'shared', 2],
    ['no answer, then 400: unknown (the first may have arrived)', [NETWORK, 400], 'unknown', 2],
    ['no answer twice: unknown', [NETWORK, NETWORK], 'unknown', SEND_ATTEMPTS],
  ])('%s', async (_label, replies, outcome, requests) => {
    const { calls, fetchImpl } = server(...replies);
    expect(await sendPresentation(REQUEST, 'vp', { fetchImpl })).toBe(outcome);
    expect(calls).toHaveLength(requests);
  });

  it('the time limit counts as no answer: one more try, then unknown', async () => {
    jest.useFakeTimers();
    try {
      const { calls, fetchImpl } = server('hang', 'hang');
      const sent = sendPresentation(REQUEST, 'vp', { fetchImpl });
      await jest.advanceTimersByTimeAsync(10_000);
      await jest.advanceTimersByTimeAsync(10_000);
      expect(await sent).toBe('unknown');
      expect(calls).toHaveLength(2);
    } finally {
      jest.useRealTimers();
    }
  });

  it('certainly not sent: an address the rules refuse, or stopped before it started', async () => {
    const { calls, fetchImpl } = server(200);
    expect(
      await sendPresentation({ ...REQUEST, responseUri: 'http://public.example/x' }, 'vp', {
        fetchImpl,
      }),
    ).toBe('not-sent');
    const stopped = new AbortController();
    stopped.abort();
    expect(await sendPresentation(REQUEST, 'vp', { fetchImpl, signal: stopped.signal })).toBe(
      'not-sent',
    );
    expect(calls).toHaveLength(0);
  });

  it('stopped after a first try without an answer: unknown, not sent again', async () => {
    const stop = new AbortController();
    const { calls, fetchImpl } = server(NETWORK);
    const wrapped = (async (...args: Parameters<typeof fetch>) => {
      try {
        return await fetchImpl(...args);
      } finally {
        stop.abort();
      }
    }) as typeof fetch;
    expect(await sendPresentation(REQUEST, 'vp', { fetchImpl: wrapped, signal: stop.signal })).toBe(
      'unknown',
    );
    expect(calls).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
/** The outcome of a share that ran (null: refused before anything, or a credential is gone). */
const outcomeOf = (summary: Awaited<ReturnType<typeof sharePendingRequest>>) =>
  summary && 'outcome' in summary ? summary.outcome : null;

describe('sharePendingRequest() and the share history', () => {
  let world: RequestWorld;
  async function readyRequest(changes?: ConstructorParameters<typeof RequestWorld>[0]) {
    process.env.EXPO_PUBLIC_API_BASE_URL = `${PLATFORM}/api/v1`;
    world = new RequestWorld(changes);
    globalThis.fetch = world.fetch;
    const parsed = parseRequestLink(link(), { allowPrivateHttp: true });
    if (!parsed.ok) throw new Error(parsed.reason);
    startRequest(parsed.link);
    for (let i = 0; i < 200 && getPendingRequest()?.phase !== 'ready'; i += 1)
      await new Promise((resolve) => setTimeout(resolve, 10));
    expect(getPendingRequest()?.phase).toBe('ready');
  }
  async function storedCredential() {
    vault.openVault();
    const record = await credential();
    return vault.put(record);
  }

  it('shared: the request is gone at once; the history has the verifier, the type and claim NAMES, never a value', async () => {
    const id = await storedCredential();
    await readyRequest();
    world.answers[RESPONSE_URI] = { text: '{}' };
    const summary = await sharePendingRequest(proof(), [
      { queryId: 'employment-verification', credentialId: id },
    ]);
    expect(summary).toEqual({
      outcome: 'shared',
      verifierName: 'Lanka Talent Bridge (Demo)',
      verifierNameSi: 'ලංකා ටැලන්ට් බ්‍රිජ්',
    });
    expect(getPendingRequest()).toBeNull();
    expect(world.posted).toHaveLength(1);
    const [entry] = await vault.activity();
    expect(entry).toMatchObject({
      kind: 'shared',
      outcome: 'delivered_unknown',
      verifier: { displayName: 'Lanka Talent Bridge (Demo)' },
      credentials: [{ type: 'EmploymentCredential', vaultId: id }],
      sharedClaimNames: ['full_name', 'employee_id', 'designation'],
    });
    const kept = JSON.stringify(await vault.activity());
    for (const value of Object.values(CLAIMS)) expect(kept).not.toContain(value);
    expect(kept).not.toContain(NONCE);
    // a second tap has nothing to send
    expect(await sharePendingRequest(proof(), [{ queryId: 'x', credentialId: id }])).toBeNull();
    expect(world.posted).toHaveLength(1);
  });

  it.each([
    ['{"univault_outcome":"accepted"}', 'accepted', 'accepted'],
    ['{"univault_outcome":"rejected"}', 'rejected', 'not_accepted'],
    ['{}', 'shared', 'delivered_unknown'],
  ] as const)(
    'the verifier answers %s: outcome %s, history outcome %s (claim names kept for each)',
    async (text, expected, kept) => {
      const id = await storedCredential();
      await readyRequest();
      world.answers[RESPONSE_URI] = { text };
      const summary = await sharePendingRequest(proof(), [
        { queryId: 'employment-verification', credentialId: id },
      ]);
      expect(outcomeOf(summary)).toBe(expected);
      const [entry] = await vault.activity();
      expect(entry).toMatchObject({
        kind: 'shared',
        outcome: kept,
        sharedClaimNames: ['full_name', 'employee_id', 'designation'],
      });
    },
  );

  it('offline: nothing is sent; failed in the history', async () => {
    const id = await storedCredential();
    await readyRequest();
    const summary = await sharePendingRequest(
      proof(),
      [{ queryId: 'employment-verification', credentialId: id }],
      { offline: true },
    );
    expect(outcomeOf(summary)).toBe('not-sent');
    expect(world.posted).toHaveLength(0);
    expect((await vault.activity())[0]).toMatchObject({
      kind: 'not_sent',
      notSentReason: 'network',
      sharedClaimNames: [],
    });
  });

  it('a credential that is gone (deleted): nothing built or sent, no history, the request is back for another choice; one that does not answer: mismatch, nothing built, failed', async () => {
    await readyRequest();
    vault.openVault();
    expect(
      await sharePendingRequest(proof(), [
        { queryId: 'employment-verification', credentialId: 'gone' },
      ]),
    ).toEqual({ gone: ['gone'] });
    expect(getPendingRequest()).toMatchObject({ phase: 'ready' });
    expect(await vault.activity()).toEqual([]);
    const partial = await vault.put(await credential({ full_name: 'Zyx Only Name' }));
    await readyRequest();
    expect(
      outcomeOf(
        await sharePendingRequest(proof(), [
          { queryId: 'employment-verification', credentialId: partial },
        ]),
      ),
    ).toBe('mismatch');
    expect(world.posted).toHaveLength(0);
    // the first request was left (a new scan): its stopped Share is recorded as not sent, credential invalid
    const entries = await vault.activity();
    expect(entries.map((e) => [e.kind, e.notSentReason, e.sharedClaimNames])).toEqual([
      ['not_sent', 'credential_invalid', []],
      ['not_sent', 'credential_invalid', []],
    ]);
  });

  it('optional claims: the presentation has exactly the required and the chosen disclosures; the history their names', async () => {
    vault.openVault();
    const id = await vault.put(await credential({ ...CLAIMS, work_location: 'Zyx Branch Office' }));
    const disclosed = () => {
      const body = new URLSearchParams(world.posted.at(-1)!.body).get('vp_token')!;
      const [presentation] = (JSON.parse(body) as Record<string, string[]>)[
        'employment-verification'
      ]!;
      return decodeDisclosures(presentation!).disclosures.map(({ name }) => name);
    };
    const share = async (optional?: string[]) => {
      await readyRequest({ payload: { dcql_query: optionalDcql() } });
      world.answers[RESPONSE_URI] = { text: '{}' };
      return sharePendingRequest(proof(), [
        {
          queryId: 'employment-verification',
          credentialId: id,
          ...(optional ? { optional } : {}),
        },
      ]);
    };
    expect(outcomeOf(await share())).toBe('shared');
    expect(disclosed()).toEqual(['full_name', 'employee_id']);
    expect(outcomeOf(await share(['work_location']))).toBe('shared');
    expect(disclosed()).toEqual(['full_name', 'employee_id', 'work_location']);
    expect(outcomeOf(await share(['designation', 'work_location']))).toBe('shared');
    expect(disclosed()).toEqual(['full_name', 'employee_id', 'designation', 'work_location']);
    // never department, which nobody asked for
    expect(outcomeOf(await share(['department']))).toBe('shared');
    expect(disclosed()).toEqual(['full_name', 'employee_id']);
    const entries = await vault.activity();
    expect(entries.map((entry) => entry.sharedClaimNames)).toEqual([
      ['full_name', 'employee_id'],
      ['full_name', 'employee_id', 'designation', 'work_location'],
      ['full_name', 'employee_id', 'work_location'],
      ['full_name', 'employee_id'],
    ]);
    // the optional claims asked for and not shared: their NAMES, as withheld
    expect(entries.map((entry) => entry.withheldOptionalClaimNames)).toEqual([
      ['designation', 'work_location'],
      [],
      ['designation'],
      ['designation', 'work_location'],
    ]);
  });

  it('a refusal and an unknown outcome are kept as failed and unknown', async () => {
    const id = await storedCredential();
    await readyRequest();
    world.answers[RESPONSE_URI] = { status: 400, text: '{"error":"invalid_request"}' };
    await sharePendingRequest(proof(), [{ queryId: 'employment-verification', credentialId: id }]);
    await readyRequest();
    world.answers[RESPONSE_URI] = { status: 500, text: '{}' };
    await sharePendingRequest(proof(), [{ queryId: 'employment-verification', credentialId: id }]);
    const entries = await vault.activity();
    expect(entries.map(badgeOf)).toEqual(['unconfirmed', 'not_sent']);
    expect(entries[1]).toMatchObject({ notSentReason: 'request_expired' });
  });

  it.each([
    ['revoked', { value: 'revoked', checkedAt: '2026-12-03T05:00:00.000Z' }],
    ['superseded', { value: 'superseded', checkedAt: '2026-12-03T05:00:00.000Z' }],
  ] as const)(
    'the chosen credential is %s by the time it is read (re-checked before signing): nothing built or sent, no history, the request is back',
    async (_name, status) => {
      vault.openVault();
      const id = await vault.put(await credential(), status);
      await readyRequest();
      world.answers[RESPONSE_URI] = { text: '{}' };
      const used = proof();
      expect(
        await sharePendingRequest(used, [{ queryId: 'employment-verification', credentialId: id }]),
      ).toEqual({ gone: [id] });
      expect(world.posted).toHaveLength(0);
      expect(await vault.activity()).toEqual([]);
      expect(getPendingRequest()).toMatchObject({ phase: 'ready' });
      // the proof is used up: the same one cannot share now
      expect(
        await sharePendingRequest(used, [{ queryId: 'employment-verification', credentialId: id }]),
      ).toBeNull();
    },
  );

  it('no choice for a query: nothing built or sent (not-sent), failed in the history', async () => {
    await storedCredential();
    await readyRequest();
    expect(
      outcomeOf(
        await sharePendingRequest(proof(), [{ queryId: 'another-query', credentialId: 'x' }]),
      ),
    ).toBe('not-sent');
    expect(world.posted).toHaveLength(0);
    expect((await vault.activity())[0]).toMatchObject({
      kind: 'not_sent',
      notSentReason: 'other',
      sharedClaimNames: [],
      credentials: [{ type: 'EmploymentCredential', issuerName: null, vaultId: null }],
    });
  });

  it('expired by the time it is read: gone as well', async () => {
    vault.openVault();
    const id = await vault.put({ ...(await credential()), expiresAt: '2020-01-01T00:00:00.000Z' });
    await readyRequest();
    expect(
      await sharePendingRequest(proof(), [
        { queryId: 'employment-verification', credentialId: id },
      ]),
    ).toEqual({ gone: [id] });
    expect(world.posted).toHaveLength(0);
  });

  it('gone, but the request was forgotten meanwhile (a lock or leaving): it is NOT put back', async () => {
    vault.openVault();
    const id = await vault.put(await credential(), {
      value: 'revoked',
      checkedAt: '2026-12-03T05:00:00.000Z',
    });
    await readyRequest();
    const read = vault.get;
    jest.spyOn(vault, 'get').mockImplementation(async (credentialId) => {
      clearPendingRequest(); // e.g. PendingOfferLock on a lock
      return read(credentialId);
    });
    expect(
      await sharePendingRequest(proof(), [
        { queryId: 'employment-verification', credentialId: id },
      ]),
    ).toEqual({ gone: [id] });
    expect(getPendingRequest()).toBeNull();
    expect(world.posted).toHaveLength(0);
  });

  it('locked while sending: the outcome is still returned; the entry (app locked) waits in memory and is written after the unlock', async () => {
    const id = await storedCredential();
    await readyRequest();
    world.answers[RESPONSE_URI] = { text: '{}' };
    const sharing = sharePendingRequest(proof(), [
      { queryId: 'employment-verification', credentialId: id },
    ]);
    vault.closeVault();
    expect(outcomeOf(await sharing)).toBe('not-sent'); // the vault was locked before the credential was read
    expect(vault.deferredActivityCount()).toBe(1);
    vault.openVault();
    await vault.onUnlocked();
    expect(vault.deferredActivityCount()).toBe(0);
    expect(await vault.activity()).toEqual([
      expect.objectContaining({ kind: 'not_sent', notSentReason: 'app_locked' }),
    ]);
  });
});

// ---------------------------------------------------------------------------
describe('the verification history: attempts that did not share (Decision 090)', () => {
  let world: RequestWorld;
  async function readyRequest(changes?: ConstructorParameters<typeof RequestWorld>[0]) {
    process.env.EXPO_PUBLIC_API_BASE_URL = `${PLATFORM}/api/v1`;
    world = new RequestWorld(changes);
    globalThis.fetch = world.fetch;
    const parsed = parseRequestLink(link(), { allowPrivateHttp: true });
    if (!parsed.ok) throw new Error(parsed.reason);
    startRequest(parsed.link);
    for (let i = 0; i < 200 && getPendingRequest()?.phase !== 'ready'; i += 1)
      await new Promise((resolve) => setTimeout(resolve, 10));
  }
  const settled = () => new Promise((resolve) => setTimeout(resolve, 50));

  it('without a request shown, noting a Share does nothing; only looking at one records nothing', async () => {
    vault.openVault();
    noteShareStarted();
    noteShareStopped('auth_cancelled');
    await readyRequest();
    clearPendingRequest('lock'); // looked at, no Share, no Decline
    expect(await declineRequest()).toBe(false); // nothing shown any more
    await settled();
    expect(await vault.activity()).toEqual([]);
  });

  it('two stopped Shares: the last reason and the credentials noted first are kept; leaving after a tap with no answer: cancelled', async () => {
    vault.openVault();
    await readyRequest();
    const chosen = [
      { type: 'EmploymentCredential' as const, issuerName: 'Zyx Works', vaultId: null },
    ];
    noteShareStarted(chosen);
    noteShareStopped('auth_cancelled');
    noteShareStarted();
    noteShareStopped('auth_failed');
    clearPendingRequest();
    await settled();
    expect((await vault.activity())[0]).toMatchObject({
      notSentReason: 'auth_failed',
      credentials: chosen,
    });
    await readyRequest();
    noteShareStarted();
    clearPendingRequest('left');
    await settled();
    expect((await vault.activity())[0]).toMatchObject({
      notSentReason: 'auth_cancelled',
      credentials: [{ type: 'EmploymentCredential', issuerName: null, vaultId: null }],
    });
  });

  it('a new scan records the stopped Share of the request before it', async () => {
    vault.openVault();
    await readyRequest();
    noteShareStopped('request_expired');
    await readyRequest();
    await settled();
    expect((await vault.activity()).map((e) => e.notSentReason)).toEqual(['request_expired']);
  });

  it('the snapshot leaves out what the deny-list refuses (an e-mail as the legal name), and says unverified', async () => {
    vault.openVault();
    await readyRequest({
      attestation: {
        legal_name: 'contact@zyx.example',
        verification_status: 'unverified',
        display_name_si: null,
      },
    });
    expect(getPendingRequest()?.phase).toBe('ready');
    await declineRequest({ tellVerifier: false });
    await settled();
    expect(world.posted).toEqual([]);
    expect((await vault.activity())[0]!.verifier).toMatchObject({
      displayName: 'Lanka Talent Bridge (Demo)',
      displayNameSi: null,
      legalName: null,
      domain: 'lanka-talent-bridge.example',
      verifiedStatus: 'unverified',
    });
  });

  it('an entry the vault refuses loses the entry, never the flow', async () => {
    vault.openVault();
    await readyRequest();
    jest.spyOn(vault, 'recordActivity').mockRejectedValueOnce(new TypeError('refused'));
    await expect(declineRequest({ tellVerifier: false })).resolves.toBe(false);
    await settled();
    expect(await vault.activity()).toEqual([]);
  });
});

describe('formatTime', () => {
  it('the time of day in Sri Lanka; never throws', () => {
    expect(formatTime('2026-11-30T06:30:00Z', 'en')).toBe('12:00');
    expect(formatTime('2026-11-30T06:30:00Z', 'si')).toMatch(/12/);
    expect(formatTime('soon', 'en')).toBe('soon');
    jest.spyOn(Intl, 'DateTimeFormat').mockImplementation(() => {
      throw new RangeError('no data');
    });
    expect(formatTime('2026-11-30T06:30:00Z', 'en')).toBe('06:30 UTC');
  });
});
