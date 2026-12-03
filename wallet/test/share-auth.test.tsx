/**
 * Authorisation of every disclosure (Decision 048): the AuthProof (only authenticateForShare() makes one; the type
 * cannot be faked; single use, 30 s, one nonce), the hook (every call asks again, the app unlock is never accepted,
 * expiry during the check), and the private key bytes overwritten after a key-binding signature.
 */
import * as cryptoCore from '@univault/crypto-core';
import { screen, userEvent, waitFor } from '@testing-library/react-native';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { useState } from 'react';
import { Pressable, Text } from 'react-native';
import {
  AUTH_PROOF_TTL_MS,
  AuthProof,
  checkAuthProof,
  endAuthProof,
  mintAuthProof,
  spendAuthProof,
} from '../src/security/auth-proof';
import * as keys from '../src/security/keys';
import { useAuthenticateForShare, type ShareAuthResult } from '../src/security/share-auth';
import type { VerificationRequest } from '../src/verifier/verification-request';
import { renderWithProviders } from './render';
import { TEST_PIN } from './setup-state';

const ROOT = join(__dirname, '..');
const NOW = 1_796_000_000_000;
const NONCE = 'nonce-of-this-request-0001';

describe('AuthProof', () => {
  it('only authenticateForShare() (src/security/share-auth.ts) mints one: no other file of src/ or app/ imports mintAuthProof', () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (/\.tsx?$/.test(name)) files.push(path);
      }
    };
    walk(join(ROOT, 'src'));
    walk(join(ROOT, 'app'));
    const minters = files
      .filter((file) => /\bmintAuthProof\b/.test(readFileSync(file, 'utf8')))
      .map((file) => relative(ROOT, file).replaceAll('\\', '/'))
      .sort();
    expect(minters).toEqual(['src/security/auth-proof.ts', 'src/security/share-auth.ts']);
  });

  it('cannot be made or faked: private constructor (type and run time), object literals do not type-check', () => {
    // @ts-expect-error: the constructor is private
    expect(() => new AuthProof(Symbol('mint'), NONCE, NOW)).toThrow(
      'An AuthProof is made only by authenticateForShare()',
    );
    // @ts-expect-error: an object literal is not an AuthProof (private members)
    const literal: AuthProof = { requestNonce: NONCE, expiresAt: NOW + 1000, used: false };
    expect(checkAuthProof(literal, NONCE, NOW)).toBe('not-issued');
    const copy = { ...mintAuthProof({ nonce: NONCE, signatures: 1, now: NOW }) };
    expect(checkAuthProof(copy, NONCE, NOW)).toBe('not-issued');
    expect(checkAuthProof(null, NONCE, NOW)).toBe('not-issued');
  });

  it('names one nonce, lasts 30 s, allows the given number of signatures, then is used; endAuthProof ends it at once', () => {
    const proof = mintAuthProof({ nonce: NONCE, signatures: 2, now: NOW });
    expect(proof).toMatchObject({ requestNonce: NONCE, expiresAt: NOW + AUTH_PROOF_TTL_MS });
    expect(AUTH_PROOF_TTL_MS).toBe(30_000);
    expect(checkAuthProof(proof, 'another-nonce', NOW)).toBe('wrong-nonce');
    expect(checkAuthProof(proof, NONCE.slice(0, -1), NOW)).toBe('wrong-nonce');
    expect(checkAuthProof(proof, NONCE, NOW + AUTH_PROOF_TTL_MS)).toBe('expired');
    expect(checkAuthProof(proof, NONCE, NOW + AUTH_PROOF_TTL_MS - 1)).toBeNull();
    expect(spendAuthProof(proof, 'another-nonce', NOW)).toBe('wrong-nonce');
    expect(spendAuthProof(proof, NONCE, NOW)).toBeNull();
    expect(proof.used).toBe(false);
    expect(spendAuthProof(proof, NONCE, NOW)).toBeNull();
    expect(proof.used).toBe(true);
    expect(spendAuthProof(proof, NONCE, NOW)).toBe('used');

    const ended = mintAuthProof({ nonce: NONCE, signatures: 5, now: NOW });
    endAuthProof(ended);
    endAuthProof({}); // anything else: nothing happens
    expect(ended.used).toBe(true);
    expect(checkAuthProof(ended, NONCE, NOW)).toBe('used');
    expect(mintAuthProof({ nonce: NONCE, signatures: 0, now: NOW }).used).toBe(true);
    expect(mintAuthProof({ nonce: NONCE, signatures: -3, now: NOW }).used).toBe(true);
  });
});

describe('the key bytes after a key-binding signature', () => {
  it('are overwritten: the decoded private scalar is zeroed afterwards (best effort: the stored string itself cannot be)', async () => {
    const { kid } = await keys.createKey('credential');
    const fill = jest.spyOn(Uint8Array.prototype, 'fill');
    const part = (value: object) =>
      cryptoCore.bytesToBase64Url(new TextEncoder().encode(JSON.stringify(value)));
    const data = new TextEncoder().encode(`${part({ typ: 'kb+jwt' })}.${part({ nonce: NONCE })}`);
    const proof = mintAuthProof({ nonce: NONCE, signatures: 1, now: NOW });
    await expect(keys.signKeyBinding(kid, data, proof, NOW)).resolves.toHaveLength(64);
    // the 32-byte scalar decoded for this signature was overwritten with zeros in the finally block
    const wiped = fill.mock.contexts.filter(
      (target, i) => (target as Uint8Array).length === 32 && fill.mock.calls[i]![0] === 0,
    ) as Uint8Array[];
    expect(wiped.length).toBeGreaterThanOrEqual(1);
    for (const bytes of wiped) expect([...bytes].every((byte) => byte === 0)).toBe(true);
    fill.mockRestore();
  });
});

describe('authenticateForShare()', () => {
  const request = (endsAt = Date.now() + 120_000) =>
    ({
      nonce: NONCE,
      endsAt,
      identity: { displayName: 'Zyx Verifier', displayNameSi: null },
      queries: [{ id: 'q1' }, { id: 'q2' }],
    }) as unknown as VerificationRequest;

  let results: ShareAuthResult[] = [];
  function Harness({ endsAt }: { endsAt?: number }) {
    const authenticateForShare = useAuthenticateForShare();
    const [count, setCount] = useState(0);
    return (
      <>
        <Pressable
          accessibilityRole="button"
          testID="go"
          onPress={() =>
            void authenticateForShare(request(endsAt), { details: 4 }).then((result) => {
              results.push(result);
              setCount((n) => n + 1);
            })
          }
        >
          <Text>Go</Text>
        </Pressable>
        <Text testID="count">{count}</Text>
      </>
    );
  }
  const user = () => userEvent.setup();
  async function pin(u: ReturnType<typeof user>) {
    await screen.findByTestId('pin-prompt');
    for (const digit of TEST_PIN) await u.press(screen.getByTestId(`pin-pad-key-${digit}`));
  }
  beforeEach(() => {
    results = [];
  });

  it('asks EVERY time, although the app is unlocked: two calls, two PIN prompts, two different proofs', async () => {
    const u = user();
    await renderWithProviders(<Harness />);
    await u.press(screen.getByTestId('go'));
    expect(await screen.findByTestId('pin-prompt-reason')).toHaveTextContent(
      'Share 4 details with Zyx Verifier',
    );
    await pin(u);
    await waitFor(() => expect(screen.getByTestId('count')).toHaveTextContent('1'));
    await u.press(screen.getByTestId('go'));
    await pin(u);
    await waitFor(() => expect(screen.getByTestId('count')).toHaveTextContent('2'));
    const [first, second] = results;
    expect(first).toMatchObject({ ok: true, method: 'pin', biometricsInvalidated: false });
    expect(second).toMatchObject({ ok: true, method: 'pin' });
    if (!first?.ok || !second?.ok) throw new Error('not ok');
    expect(first.proof).not.toBe(second.proof);
    expect(first.proof.requestNonce).toBe(NONCE);
    expect(checkAuthProof(first.proof, NONCE, Date.now())).toBeNull();
    // one signature per credential query (two here)
    expect(spendAuthProof(first.proof, NONCE, Date.now())).toBeNull();
    expect(spendAuthProof(first.proof, NONCE, Date.now())).toBeNull();
    expect(first.proof.used).toBe(true);
    // a result holds no PIN
    expect(JSON.stringify(results)).not.toContain(TEST_PIN);
  });

  it('cancelled: no proof', async () => {
    const u = user();
    await renderWithProviders(<Harness />);
    await u.press(screen.getByTestId('go'));
    await screen.findByTestId('pin-prompt');
    await u.press(screen.getByTestId('pin-prompt-cancel'));
    await waitFor(() => expect(screen.getByTestId('count')).toHaveTextContent('1'));
    expect(results).toEqual([{ ok: false, reason: 'cancelled' }]);
  });

  it('the request ended while the holder authenticated: expired, no proof', async () => {
    const u = user();
    await renderWithProviders(<Harness endsAt={Date.now() + 6_000} />);
    await u.press(screen.getByTestId('go'));
    await screen.findByTestId('pin-prompt');
    jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 2_000);
    await pin(u);
    await waitFor(() => expect(screen.getByTestId('count')).toHaveTextContent('1'));
    expect(results).toEqual([{ ok: false, reason: 'expired' }]);
    jest.restoreAllMocks();
  });
});
