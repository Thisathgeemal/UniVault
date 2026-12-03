/**
 * Who a verifier is (src/verifier/verifier-identity.ts, Decision 039) against a fake platform with real ES256
 * keys, and the card that shows it: valid, tampered, wrong keys, wrong typ, another verifier's request, unverified.
 */
import { fireEvent, screen, userEvent } from '@testing-library/react-native';
import { createHash, generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { Linking } from 'react-native';
import { VerifierIdentityCard } from '../src/components';
import * as appInfo from '../src/config/app-info';
import { i18n } from '../src/i18n';
import { en } from '../src/i18n/locales/en';
import { si } from '../src/i18n/locales/si';
import { lightColors } from '../src/theme';
import {
  fetchVerifierIdentity,
  REQUEST_OBJECT_TYP,
  SELF_ISSUED_AUDIENCE,
  VERIFIER_METADATA_TYP,
  verifyRequestObject,
  type IdentityResult,
  type VerifierIdentity,
} from '../src/verifier/verifier-identity';
import { renderWithProviders } from './render';

const PLATFORM = 'http://192.168.1.20:4000';
const ID = `${PLATFORM}/api/v1/verifiers/agency-a`;
const PLATFORM_URL = `${PLATFORM}/.well-known/univault-platform`;
const VERIFIER_URL = `${PLATFORM}/.well-known/univault-verifier/api/v1/verifiers/agency-a`;
/** Seconds; the phone's clock. */
const NOW = 1_796_000_000;
const now = () => NOW * 1000;

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
function newKey() {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const { x, y } = publicKey.export({ format: 'jwk' }) as { x: string; y: string };
  const kid = createHash('sha256')
    .update(JSON.stringify({ crv: 'P-256', kty: 'EC', x, y }))
    .digest('base64url');
  return { privateKey, jwk: { kty: 'EC', crv: 'P-256', x, y, kid, alg: 'ES256', use: 'sig' } };
}
type Key = ReturnType<typeof newKey>;
const platformKey = newKey();
const agencyKey = newKey();
const shopKey = newKey();

function jws(header: object, payload: unknown, by: KeyObject): string {
  const input = `${b64(header)}.${b64(payload)}`;
  const signature = sign('sha256', Buffer.from(input), { key: by, dsaEncoding: 'ieee-p1363' });
  return `${input}.${signature.toString('base64url')}`;
}
const statement = (changes: object = {}) => ({
  iss: PLATFORM,
  sub: ID,
  iat: NOW,
  exp: NOW + 900,
  verifier_id: ID,
  display_name: 'Lanka Talent Bridge (Demo)',
  display_name_si: 'ලංකා ටැලන්ට් බ්‍රිජ්',
  legal_name: 'Lanka Talent Bridge (Private) Limited',
  website: 'https://lanka-talent-bridge.example/',
  privacy_policy_url: 'https://lanka-talent-bridge.example/privacy',
  purpose: 'To check where you work.',
  verification_status: 'verified',
  jwks: { keys: [agencyKey.jwk] },
  ...changes,
});
const signed = (
  changes: object = {},
  { header = {}, by = platformKey }: { header?: object; by?: Key } = {},
) =>
  jws(
    { alg: 'ES256', typ: VERIFIER_METADATA_TYP, kid: by.jwk.kid, ...header },
    statement(changes),
    by.privateKey,
  );

interface Answer {
  text?: string;
  status?: number;
  type?: string;
}
let answers: Record<string, Answer | Error>;
let asked: { url: string; accept: string | null }[];
const realFetch = globalThis.fetch;

beforeEach(async () => {
  process.env.EXPO_PUBLIC_API_BASE_URL = `${PLATFORM}/api/v1`;
  jest.spyOn(appInfo, 'privateHttpOffersAllowed').mockReturnValue(true);
  asked = [];
  answers = {
    [PLATFORM_URL]: {
      text: JSON.stringify({ platform: PLATFORM, jwks: { keys: [platformKey.jwk] } }),
    },
    [VERIFIER_URL]: { text: signed(), type: 'application/jwt' },
  };
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    asked.push({ url, accept: new Headers(init.headers).get('accept') });
    const answer = answers[url] ?? { status: 404, text: '{}' };
    if (answer instanceof Error) throw answer;
    return new Response(answer.text ?? '', {
      status: answer.status ?? 200,
      headers: { 'Content-Type': answer.type ?? 'application/json' },
    });
  }) as unknown as typeof fetch;
  await i18n.changeLanguage('en');
});
afterEach(() => {
  globalThis.fetch = realFetch;
  delete process.env.EXPO_PUBLIC_API_BASE_URL;
  jest.restoreAllMocks();
});

const fetched = (id = ID) => fetchVerifierIdentity(id, { now });
const answerWith = (text: string, more: Answer = {}) => {
  answers[VERIFIER_URL] = { text, type: 'application/jwt', ...more };
};
async function identity(changes: object = {}): Promise<VerifierIdentity> {
  answerWith(signed(changes));
  const result = await fetched();
  if (!result.ok) throw new Error(result.problem);
  return result.identity;
}
const problem = (result: IdentityResult) => (result.ok ? null : result.problem);

describe('fetchVerifierIdentity', () => {
  it('gives what the platform signed, from the platform of the configuration only', async () => {
    expect(await fetched()).toEqual({
      ok: true,
      identity: {
        verifierId: ID,
        displayName: 'Lanka Talent Bridge (Demo)',
        displayNameSi: 'ලංකා ටැලන්ට් බ්‍රිජ්',
        legalName: 'Lanka Talent Bridge (Private) Limited',
        host: 'lanka-talent-bridge.example',
        purpose: 'To check where you work.',
        privacyPolicyUrl: 'https://lanka-talent-bridge.example/privacy',
        isVerified: true,
        keys: [agencyKey.jwk],
      },
    });
    expect(asked).toEqual([
      { url: PLATFORM_URL, accept: 'application/json' },
      { url: VERIFIER_URL, accept: 'application/jwt' },
    ]);
  });

  it('unverified, and without the optional members', async () => {
    expect(
      await identity({
        verification_status: 'unverified',
        display_name_si: null,
        website: null,
        privacy_policy_url: null,
        purpose: null,
      }),
    ).toMatchObject({
      isVerified: false,
      displayNameSi: null,
      host: null,
      purpose: null,
      privacyPolicyUrl: null,
    });
  });

  it('removes characters that hide or reorder text', async () => {
    const hidden = `Ba${String.fromCharCode(0x202e)}nk${String.fromCharCode(0x200b)}`;
    expect(
      await identity({ display_name: hidden, purpose: String.fromCharCode(0x202e) }),
    ).toMatchObject({
      displayName: 'Bank',
      purpose: null,
    });
  });

  it.each([
    [
      'tampered metadata',
      () => {
        const [h, , s] = signed().split('.');
        return `${h}.${b64(statement({ display_name: 'Bank of Trust' }))}.${s}`;
      },
    ],
    ['a tampered signature', () => signed().replace(/.{4}$/, 'AAAA')],
    [
      'signed with another key, under the platform’s kid',
      () => signed({}, { by: shopKey, header: { kid: platformKey.jwk.kid } }),
    ],
    ['signed with a key the platform does not publish', () => signed({}, { by: shopKey })],
    ['signed by the verifier itself', () => signed({}, { by: agencyKey })],
    ['another typ', () => signed({}, { header: { typ: REQUEST_OBJECT_TYP } })],
    ['no typ', () => signed({}, { header: { typ: undefined } })],
    ['alg none', () => `${b64({ alg: 'none', typ: VERIFIER_METADATA_TYP })}.${b64(statement())}.`],
    ['another platform', () => signed({ iss: 'https://evil.example' })],
    ['another verifier’s statement', () => signed({ sub: `${PLATFORM}/api/v1/verifiers/shop-a` })],
    ['another verifier_id', () => signed({ verifier_id: `${PLATFORM}/api/v1/verifiers/shop-a` })],
    ['an old statement', () => signed({ iat: NOW - 2000, exp: NOW - 1100 })],
    ['one from the future', () => signed({ iat: NOW + 1000, exp: NOW + 1900 })],
    ['one for too long', () => signed({ exp: NOW + 4000 })],
    ['an http website', () => signed({ website: 'http://a.example/' })],
    ['a script as privacy policy', () => signed({ privacy_policy_url: 'javascript:alert(1)' })],
    ['no name', () => signed({ display_name: String.fromCharCode(0x200b) })],
    ['no legal name', () => signed({ legal_name: ' ' })],
    ['a name that is too long', () => signed({ display_name: 'A'.repeat(121) })],
    ['an unknown status', () => signed({ verification_status: 'trusted' })],
    ['a key of another kind', () => signed({ jwks: { keys: [{ kty: 'RSA' }] } })],
    ['JSON instead of a JWS', () => JSON.stringify(statement())],
  ])('%s: invalid, and no name at all', async (_label, token) => {
    answerWith(token());
    expect(await fetched()).toEqual({ ok: false, problem: 'invalid' });
  });

  it('unsigned metadata is never read', async () => {
    answerWith(JSON.stringify(statement()), { type: 'application/json' });
    expect(problem(await fetched())).not.toBeNull();
  });

  it.each([
    ['another origin', 'https://evil.example/api/v1/verifiers/agency-a'],
    ['an issuer', `${PLATFORM}/api/v1/issuers/agency-a`],
    ['a path trick', `${ID}/../../x`],
    ['a query', `${ID}?x`],
    ['a look-alike', `${PLATFORM}.evil.example/api/v1/verifiers/agency-a`],
    ['nothing', ''],
  ])('%s is no verifier of this platform, and nothing is asked', async (_label, id) => {
    expect(problem(await fetched(id))).toBe('unknown-verifier');
    expect(asked).toEqual([]);
  });

  it.each([
    ['no address', undefined],
    ['an address without /api/v1', PLATFORM],
    ['an address with a path', `${PLATFORM}/x/api/v1`],
  ])('%s: not configured', async (_label, address) => {
    if (address) process.env.EXPO_PUBLIC_API_BASE_URL = address;
    else delete process.env.EXPO_PUBLIC_API_BASE_URL;
    expect(problem(await fetched(`${address}/verifiers/agency-a`))).toBe('not-configured');
    expect(asked).toEqual([]);
  });

  it('http to a private address only in development', async () => {
    jest.spyOn(appInfo, 'privateHttpOffersAllowed').mockReturnValue(false);
    expect(problem(await fetched())).toBe('not-configured');
  });

  it('a verifier that the platform does not know', async () => {
    answers[VERIFIER_URL] = { status: 404, text: '{}' };
    expect(problem(await fetched())).toBe('unknown-verifier');
  });

  it.each([
    ['the platform', PLATFORM_URL],
    ['the metadata', VERIFIER_URL],
  ])('%s cannot be reached, or answers with an error: network', async (_label, url) => {
    answers[url] = new Error('down');
    expect(problem(await fetched())).toBe('network');
    answers[url] = { status: 503, text: '{}' };
    expect(problem(await fetched())).toBe('network');
  });

  it.each([
    ['not JSON', 'x'],
    [
      'another platform',
      JSON.stringify({ platform: 'https://evil.example', jwks: { keys: [platformKey.jwk] } }),
    ],
    ['no keys', JSON.stringify({ platform: PLATFORM })],
    ['too large', `{"a":"${'a'.repeat(20_000)}"}`],
  ])('a platform document that is %s: invalid', async (_label, text) => {
    answers[PLATFORM_URL] = { text };
    expect(problem(await fetched())).toBe('invalid');
  });

  it('a platform that is gone is not an unknown verifier', async () => {
    answers[PLATFORM_URL] = { status: 404, text: '{}' };
    expect(problem(await fetched())).toBe('invalid');
  });

  it('the caller can stop it; the phone’s clock is the default', async () => {
    const controller = new AbortController();
    controller.abort();
    expect(problem(await fetchVerifierIdentity(ID, { signal: controller.signal }))).toBe('network');
    jest.spyOn(Date, 'now').mockReturnValue(NOW * 1000);
    expect((await fetchVerifierIdentity(ID)).ok).toBe(true);
  });
});

describe('verifyRequestObject', () => {
  const payload = (changes: object = {}) => ({
    client_id: `verifier_attestation:${ID}`,
    aud: SELF_ISSUED_AUDIENCE,
    iat: NOW,
    exp: NOW + 300,
    nonce: 'n',
    ...changes,
  });
  const requestBy = (key: Key, changes: object = {}, header: object = {}) =>
    jws(
      { alg: 'ES256', typ: REQUEST_OBJECT_TYP, kid: key.jwk.kid, ...header },
      payload(changes),
      key.privateKey,
    );

  it('a request of this verifier', async () => {
    const result = verifyRequestObject(requestBy(agencyKey), await identity(), now);
    expect(result).toEqual({ ok: true, payload: payload() });
    jest.spyOn(Date, 'now').mockReturnValue(NOW * 1000);
    expect(verifyRequestObject(requestBy(agencyKey), await identity()).ok).toBe(true);
  });

  it.each([
    ['signed by another verifier', () => requestBy(shopKey), 'not-signed-by-verifier'],
    [
      'signed by another verifier, under this kid',
      () => requestBy(shopKey, {}, { kid: agencyKey.jwk.kid }),
      'not-signed-by-verifier',
    ],
    ['signed by the platform', () => requestBy(platformKey), 'not-signed-by-verifier'],
    [
      'the metadata typ',
      () => requestBy(agencyKey, {}, { typ: VERIFIER_METADATA_TYP }),
      'malformed',
    ],
    ['no JWS', () => 'x', 'malformed'],
    [
      'another client',
      () =>
        requestBy(agencyKey, {
          client_id: `verifier_attestation:${PLATFORM}/api/v1/verifiers/shop-a`,
        }),
      'wrong-client',
    ],
    ['a client without the prefix', () => requestBy(agencyKey, { client_id: ID }), 'wrong-client'],
    ['another audience', () => requestBy(agencyKey, { aud: 'https://x.example' }), 'malformed'],
    ['no client', () => requestBy(agencyKey, { client_id: undefined }), 'malformed'],
    ['an old one', () => requestBy(agencyKey, { iat: NOW - 2000, exp: NOW - 1700 }), 'expired'],
    [
      'one from the future',
      () => requestBy(agencyKey, { iat: NOW + 1000, exp: NOW + 1300 }),
      'expired',
    ],
  ])('%s is refused', async (_label, token, expected) => {
    expect(verifyRequestObject(token(), await identity(), now)).toEqual({
      ok: false,
      problem: expected,
    });
  });

  it('a verifier that publishes no key can ask nothing', async () => {
    const none = await identity({ jwks: { keys: [] } });
    expect(verifyRequestObject(requestBy(agencyKey), none, now).ok).toBe(false);
  });
});

describe('VerifierIdentityCard', () => {
  const show = async (result: IdentityResult, onRetry?: () => void) =>
    renderWithProviders(
      <VerifierIdentityCard result={result} testID="card" {...(onRetry ? { onRetry } : {})} />,
    );

  it('verified: the name large, the legal name, host, the badge in the accent (announced), on the brand-soft panel', async () => {
    await show({ ok: true, identity: await identity() });
    const name = screen.getByRole('header', { name: 'Lanka Talent Bridge (Demo)' });
    expect(name).toHaveStyle({ fontSize: 20 }); // h2: the largest heading of the wallet
    expect(screen.getByTestId('card-legal')).toHaveTextContent(
      'Legal name: Lanka Talent Bridge (Private) Limited',
    );
    expect(screen.getByText('lanka-talent-bridge.example')).toBeOnTheScreen();
    expect(screen.getByText(en.verifier.verified)).toHaveStyle({
      color: lightColors.accentTextOnSoft,
    });
    expect(screen.getByTestId('card-verified').props.accessibilityLabel).toBe(
      en.verifier.verifiedLabel,
    );
    expect(screen.getByTestId('card')).toHaveStyle({ backgroundColor: lightColors.brandSoft });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByTestId('card-mixed-scripts')).toBeNull();
  });

  it("never shows the profile's own purpose: it is the verifier's free text (Decision 046)", async () => {
    await show({ ok: true, identity: await identity() });
    expect(JSON.stringify(screen.toJSON())).not.toContain('To check where you work.');
  });

  it('a legal name equal to the name shown is not repeated', async () => {
    await show({
      ok: true,
      identity: await identity({ legal_name: 'Lanka Talent Bridge (Demo)' }),
    });
    expect(screen.queryByTestId('card-legal')).toBeNull();
  });

  it.each([
    ['the name shown (Latin with Cyrillic С)', { display_name: 'Сeylon Bank' }],
    ['the legal name (Latin with Greek ο)', { legal_name: 'Bank οf Ceylon Limited' }],
    ['the Sinhala name (Sinhala with Cyrillic)', { display_name_si: 'ලංකා Банк' }],
  ])('a name that mixes alphabets: a caution line, announced (%s)', async (_label, changes) => {
    await show({ ok: true, identity: await identity(changes) });
    const caution = screen.getByRole('alert', { name: en.verifier.mixedScripts });
    expect(caution).toHaveStyle({ backgroundColor: lightColors.statusExpiredBg });
    expect(screen.getByText(en.verifier.mixedScripts)).toBeOnTheScreen();
    // the badge stays what the platform said: the caution is in addition
    expect(screen.getByText(en.verifier.verified)).toBeOnTheScreen();
  });

  it('Sinhala, Tamil and Latin together are no mixed name; the caution in Sinhala', async () => {
    const first = await show({
      ok: true,
      identity: await identity({ display_name: 'ලංකා இலங்கை Bank', display_name_si: 'ලංකා Bank' }),
    });
    expect(screen.queryByTestId('card-mixed-scripts')).toBeNull();
    await first.unmount();
    await i18n.changeLanguage('si');
    await show({ ok: true, identity: await identity({ display_name: 'Сeylon Bank' }) });
    expect(screen.getByRole('alert', { name: si.verifier.mixedScripts })).toBeOnTheScreen();
    expect(screen.getByTestId('card-legal')).toHaveTextContent(
      si.verifier.legalName.replace('{{name}}', 'Lanka Talent Bridge (Private) Limited'),
    );
  });

  it('in Sinhala: the Sinhala name, else the English one', async () => {
    await i18n.changeLanguage('si');
    const first = await show({ ok: true, identity: await identity() });
    expect(await screen.findByText('ලංකා ටැලන්ට් බ්‍රිජ්')).toBeOnTheScreen();
    expect(screen.getByText(si.verifier.verified)).toBeOnTheScreen();
    await first.unmount();
    await show({ ok: true, identity: await identity({ display_name_si: null }) });
    expect(screen.getByText('Lanka Talent Bridge (Demo)')).toBeOnTheScreen();
  });

  it('unverified: a warning in the expired colours, no badge', async () => {
    await show({ ok: true, identity: await identity({ verification_status: 'unverified' }) });
    expect(screen.getByRole('alert', { name: en.verifier.unverified })).toHaveStyle({
      backgroundColor: lightColors.statusExpiredBg,
    });
    expect(screen.queryByText(en.verifier.verified)).toBeNull();
  });

  it('without website, purpose and policy', async () => {
    await show({
      ok: true,
      identity: await identity({ website: null, purpose: null, privacy_policy_url: null }),
    });
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByRole('header')).toBeOnTheScreen();
  });

  it('the privacy policy opens after a confirmation that names the host', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockRejectedValue(new Error('no browser'));
    const user = userEvent.setup();
    await show({ ok: true, identity: await identity() });
    await user.press(screen.getByRole('link', { name: en.verifier.privacy }));
    expect(open).not.toHaveBeenCalled();
    expect(screen.getByText(/lanka-talent-bridge\.example in your browser/)).toBeOnTheScreen();
    await user.press(screen.getByTestId('card-dialog-cancel'));
    expect(screen.queryByTestId('card-dialog')).toBeNull();
    expect(open).not.toHaveBeenCalled();
    await user.press(screen.getByTestId('card-privacy'));
    await user.press(screen.getByTestId('card-dialog-confirm'));
    expect(open).toHaveBeenCalledWith('https://lanka-talent-bridge.example/privacy');
  });

  it('never offers an address that is not https, whatever it was given', async () => {
    const odd = { ...(await identity()), privacyPolicyUrl: 'javascript:alert(1)' };
    await renderWithProviders(<VerifierIdentityCard result={{ ok: true, identity: odd }} />);
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('without a testID the link works too', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    await renderWithProviders(
      <VerifierIdentityCard result={{ ok: true, identity: await identity() }} />,
    );
    await fireEvent.press(screen.getByRole('link'));
    await fireEvent.press(screen.getByRole('button', { name: en.verifier.open.confirm }));
    expect(open).toHaveBeenCalledTimes(1);
  });

  it.each(['invalid', 'unknown-verifier', 'not-configured'] as const)(
    '%s: an error, no name and no retry',
    async (what) => {
      await show({ ok: false, problem: what }, jest.fn());
      expect(screen.getByRole('alert')).toHaveTextContent(
        new RegExp(en.verifier.error.invalid.slice(0, 20)),
      );
      expect(screen.getByText(en.verifier.error.title)).toBeOnTheScreen();
      expect(screen.queryByRole('button')).toBeNull();
      expect(screen.queryByText(/Lanka Talent/)).toBeNull();
    },
  );

  it('no connection: can be tried again, if there is a way', async () => {
    const retry = jest.fn();
    const first = await show({ ok: false, problem: 'network' }, retry);
    await fireEvent.press(screen.getByRole('button', { name: en.common.tryAgain }));
    expect(retry).toHaveBeenCalledTimes(1);
    await first.unmount();
    await show({ ok: false, problem: 'network' });
    expect(screen.getByText(en.verifier.error.network)).toBeOnTheScreen();
    expect(screen.queryByRole('button')).toBeNull();
  });
});
