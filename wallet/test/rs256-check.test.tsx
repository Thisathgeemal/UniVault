/** Diagnostics → "Signature check (RS256)": the vectors are the published ones, the card, and release builds. */
import { screen, userEvent } from '@testing-library/react-native';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import DiagnosticsScreen from '../app/(tabs)/settings/diagnostics';
import { RS256_KEY, RS256_VECTORS } from '../src/fixtures/rs256-vectors';
import { en } from '../src/i18n/locales/en';
import * as check from '../src/lib/rs256-check';
import { renderWithProviders } from './render';

/** undefined: the real verifier. */
const mockAnswer: { value: boolean | undefined } = { value: undefined };
jest.mock('@univault/crypto-core', () => {
  const actual =
    jest.requireActual<typeof import('@univault/crypto-core')>('@univault/crypto-core');
  return {
    ...actual,
    verifyRs256: (...args: Parameters<typeof actual.verifyRs256>) =>
      mockAnswer.value ?? actual.verifyRs256(...args),
  };
});

const dev = global as unknown as { __DEV__: boolean };
afterEach(() => {
  dev.__DEV__ = true;
  mockAnswer.value = undefined;
  jest.restoreAllMocks();
});

const PUBLISHED = JSON.parse(
  readFileSync(
    join(__dirname, '../../crypto-core/test/vectors/rsa_signature_2048_sha256_test.json'),
    'utf8',
  ),
) as {
  testGroups: {
    publicKey: { modulus: string };
    tests: { tcId: number; msg: string; sig: string; result: string }[];
  }[];
};

describe('the vectors', () => {
  it('are published ones for this key, some valid and some not, all of full length', () => {
    for (const vector of RS256_VECTORS) {
      const group = PUBLISHED.testGroups.find((g) => g.tests.some((t) => t.tcId === vector.tcId))!;
      const { msg, sig, result } = group.tests.find((t) => t.tcId === vector.tcId)!;
      expect(vector).toEqual({ tcId: vector.tcId, msg, sig, valid: result === 'valid' });
      expect(Buffer.from(RS256_KEY.n, 'base64url').toString('hex')).toBe(
        group.publicKey.modulus.replace(/^(00)+/, ''),
      );
      expect(sig).toHaveLength(512);
    }
    expect(RS256_VECTORS.filter((v) => v.valid)).toHaveLength(3);
    expect(RS256_VECTORS.filter((v) => !v.valid)).toHaveLength(3);
  });
});

describe('runRs256Check', () => {
  it('passes, with the average per verification', async () => {
    let time = 0;
    const result = await check.runRs256Check(() => (time += 2.04)); // every verification "takes" 2.04 ms
    expect(result).toEqual({ pass: true, passed: 6, total: 6, averageMs: 2 });
  });

  it.each([true, false])('fails when the verifier always answers %s', async (answer) => {
    mockAnswer.value = answer;
    expect(await check.runRs256Check()).toMatchObject({ pass: false, passed: 3, total: 6 });
  });

  it('does not run in a release build', async () => {
    dev.__DEV__ = false;
    await expect(check.runRs256Check()).rejects.toThrow('Development builds only');
  });
});

describe('the card', () => {
  it('not run, then Pass with the count and a time', async () => {
    const user = userEvent.setup();
    await renderWithProviders(<DiagnosticsScreen />);
    expect(screen.getByText('Signature check (RS256)')).toBeOnTheScreen();
    expect(screen.getByTestId('rs256-result').props.accessibilityLabel).toBe(en.diagnostics.notRun);
    expect(screen.queryByTestId('rs256-average')).toBeNull();
    await user.press(screen.getByRole('button', { name: 'Run the Signature check (RS256)' }));
    expect(await screen.findByTestId('rs256-vectors')).toHaveTextContent(
      '6 of 6 test signatures as expected',
    );
    expect(screen.getByTestId('rs256-average')).toHaveTextContent(
      /^Average per verification: \d+(\.\d)? ms$/,
    );
    expect(screen.getByTestId('rs256-result').props.accessibilityLabel).toBe(en.diagnostics.pass);
  });

  it('a failed check', async () => {
    jest
      .spyOn(check, 'runRs256Check')
      .mockResolvedValue({ pass: false, passed: 5, total: 6, averageMs: 12.3 });
    const user = userEvent.setup();
    await renderWithProviders(<DiagnosticsScreen />);
    await user.press(screen.getByTestId('run-rs256-check'));
    expect(await screen.findByTestId('rs256-vectors')).toHaveTextContent(/^5 of 6/);
    expect(screen.getByTestId('rs256-average')).toHaveTextContent(/12\.3 ms/);
    expect(screen.getByTestId('rs256-result').props.accessibilityLabel).toBe(en.diagnostics.fail);
  });

  it('is hidden in a release build', async () => {
    dev.__DEV__ = false;
    await renderWithProviders(<DiagnosticsScreen />);
    expect(screen.getByText(en.diagnostics.unavailable)).toBeOnTheScreen();
    expect(screen.queryByTestId('rs256-check')).toBeNull();
    expect(screen.queryByTestId('run-rs256-check')).toBeNull();
  });
});
