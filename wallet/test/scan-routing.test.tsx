/**
 * Routing of scanned codes on the REAL app/ tree (src/scan/classify.ts → use-offer-reader.ts): an offer goes to the
 * summary and on to the receive flow, a verification request to the request screen (fetched only there), anything else
 * to its message with "Scan again" and nothing fetched; the camera stops after a read and runs again on return; a new
 * code replaces a flow that was open; nothing scanned is logged.
 */
import { act, screen, userEvent } from '@testing-library/react-native';
import { useCameraPermissions } from 'expo-camera';
import { renderRouter } from 'expo-router/testing-library';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import * as appInfo from '../src/config/app-info';
import { en } from '../src/i18n/locales/en';
import { ROUTES } from '../src/navigation/routes';
import { PROBLEM_TEXT } from '../src/offers/OfferProblemState';
import { PRE_AUTHORIZED_GRANT } from '../src/offers/parse-offer';
import { getPendingOffer, setPendingOffer } from '../src/offers/pending-offer';
import * as receiveFlow from '../src/offers/receive-flow';
import { classifyScannedCode } from '../src/scan/classify';
import {
  clearPendingRequest,
  getPendingRequest,
  startRequest,
} from '../src/verifier/pending-request';
import { CLIENT_ID, link, PLATFORM, REQUEST_URI, RequestWorld } from './request-helpers';

const APP_DIR = join(__dirname, '..', 'app');
const SLOW = { timeout: 8000 };
const CODE = randomBytes(32).toString('base64url');
const ISSUER = `${PLATFORM}/api/v1/issuers/employer-a`;
const offerLink = () =>
  `openid-credential-offer://?credential_offer=${encodeURIComponent(
    JSON.stringify({
      credential_issuer: ISSUER,
      credential_configuration_ids: ['EmploymentCredential'],
      grants: { [PRE_AUTHORIZED_GRANT]: { 'pre-authorized_code': CODE } },
    }),
  )}`;
const realFetch = globalThis.fetch;
let world: RequestWorld;

beforeEach(() => {
  process.env.EXPO_PUBLIC_API_BASE_URL = `${PLATFORM}/api/v1`;
  jest.spyOn(appInfo, 'privateHttpOffersAllowed').mockReturnValue(true);
  (useCameraPermissions as jest.Mock).mockReturnValue([
    { granted: true, status: 'granted', canAskAgain: true },
    jest.fn(async () => undefined),
    jest.fn(async () => undefined),
  ]);
  world = new RequestWorld();
  globalThis.fetch = jest.fn(world.fetch) as unknown as typeof fetch;
});
afterEach(() => {
  clearPendingRequest();
  globalThis.fetch = realFetch;
  delete process.env.EXPO_PUBLIC_API_BASE_URL;
  jest.restoreAllMocks();
});

const user = () => userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
async function openScan() {
  const app = await renderRouter(APP_DIR, { initialUrl: ROUTES.scan });
  await screen.findByTestId('scan-screen');
  return app;
}
const camera = () => screen.queryByTestId('camera');
const detect = (data: string) =>
  act(async () => screen.getByTestId('camera').props.onBarcodeScanned({ data, type: 'qr' }));
const fetched = () => (globalThis.fetch as jest.Mock).mock.calls.length;

describe('each kind to its screen', () => {
  it('a credential offer by value: the summary, nothing fetched; Continue hands the classifier’s offer to the receive flow', async () => {
    const start = jest.spyOn(receiveFlow, 'startReceiving');
    const u = user();
    await openScan();
    await detect(offerLink());
    expect(await screen.findByTestId('offer-host')).toBeOnTheScreen();
    expect(screen).toHavePathname(ROUTES.offerSummary);
    expect(fetched()).toBe(0);
    const classified = classifyScannedCode(offerLink(), {
      allowPrivateHttp: true,
      platformOrigin: PLATFORM,
    });
    expect(getPendingOffer()).toEqual((classified as { offer: unknown }).offer);
    await u.press(screen.getByTestId('offer-continue'));
    expect(start).toHaveBeenCalledWith((classified as { offer: unknown }).offer);
    expect(screen).toHavePathname(ROUTES.receiveCredential);
    expect(getPendingOffer()).toBeNull();
  });

  it('a verification request: the request screen, which fetches it (only after routing)', async () => {
    await openScan();
    await detect(link());
    expect(screen).toHavePathname(ROUTES.verificationRequest);
    expect(await screen.findByTestId('request-verifier', {}, SLOW)).toBeOnTheScreen();
    expect(world.asked.map((a) => a.url)).toContain(REQUEST_URI);
    expect(getPendingRequest()).toMatchObject({ phase: 'ready' });
  });

  it.each<[string, string, keyof typeof PROBLEM_TEXT]>([
    ['a plain https link', 'https://example.com/', 'not_univault_code'],
    ['plain text', 'just some text', 'not_univault_code'],
    ['openid4vp without request_uri', link({ client_id: CLIENT_ID }), 'request_malformed'],
    [
      'openid4vp with the request by value',
      link({ client_id: CLIENT_ID, request: 'eyJhbGciOiJub25lIn0.e30.' }),
      'request_by_value_unsupported',
    ],
    [
      'openid4vp with http to another host',
      link({ client_id: CLIENT_ID, request_uri: 'http://example.com/r' }),
      'request_uri_insecure',
    ],
    ['client_id twice', `${link()}&client_id=x`, 'duplicate_parameter'],
    [
      'request_uri_method=post',
      `${link()}&request_uri_method=post`,
      'request_uri_method_unsupported',
    ],
    [
      'another OpenID4VP scheme',
      'haip://?request_uri=https%3A%2F%2Fexample.com',
      'request_scheme_unsupported',
    ],
  ])(
    '%s: its message and Scan again; nothing fetched, the camera stopped until then',
    async (_label, data, reason) => {
      const u = user();
      await openScan();
      await detect(data);
      expect(await screen.findByText(en.scan.problem[PROBLEM_TEXT[reason]])).toBeOnTheScreen();
      expect(screen.getByText(en.scan.problemTitle)).toBeOnTheScreen();
      expect(screen).toHavePathname(ROUTES.scan);
      expect(fetched()).toBe(0);
      expect(camera()).toBeNull();
      expect(JSON.stringify(screen.toJSON())).not.toContain('example.com');
      await u.press(screen.getByRole('button', { name: en.scan.again }));
      expect(camera()).not.toBeNull();
    },
  );
});

describe('the camera after a read', () => {
  it('stops after a code that opens a screen, and runs again when the holder comes back', async () => {
    const u = user();
    await openScan();
    await detect(offerLink());
    await screen.findByTestId('offer-host');
    expect(screen.queryByTestId('camera', { includeHiddenElements: true })).toBeNull();
    await u.press(screen.getByTestId('offer-cancel'));
    expect(await screen.findByTestId('camera')).toBeOnTheScreen();
    // a second code is read again (re-armed), and only one at a time
    await act(async () => {
      for (let i = 0; i < 3; i += 1)
        screen.getByTestId('camera').props.onBarcodeScanned({ data: offerLink(), type: 'qr' });
    });
    expect(await screen.findByTestId('offer-host')).toBeOnTheScreen();
  });
});

describe('a new code while a flow is open: the newest wins, the other is cleared', () => {
  it('a request clears a pending offer', async () => {
    await openScan();
    setPendingOffer({
      credentialIssuer: ISSUER,
      issuerHost: 'h',
      configurationIds: ['A'],
      preAuthorizedCode: CODE,
    });
    await detect(link());
    expect(getPendingOffer()).toBeNull();
    expect(screen).toHavePathname(ROUTES.verificationRequest);
  });

  it('an offer clears a pending request', async () => {
    await openScan();
    startRequest({ clientId: CLIENT_ID, requestUri: REQUEST_URI });
    expect(getPendingRequest()).not.toBeNull();
    await detect(offerLink());
    expect(await screen.findByTestId('offer-host')).toBeOnTheScreen();
    expect(getPendingRequest()).toBeNull();
  });
});

describe('privacy', () => {
  it('nothing scanned in a log: no code, no request_uri, no client_id', async () => {
    const logged: string[] = [];
    for (const level of ['log', 'info', 'debug'] as const)
      jest.spyOn(console, level).mockImplementation((...args: unknown[]) => {
        logged.push(args.map(String).join(' '));
      });
    const u = user();
    await openScan();
    await detect(offerLink());
    await screen.findByTestId('offer-host');
    await u.press(screen.getByTestId('offer-cancel'));
    await detect(link());
    await screen.findByTestId('request-verifier', {}, SLOW);
    const text = logged.join('\n');
    for (const secret of [CODE, REQUEST_URI, CLIENT_ID, 'H'.repeat(43)])
      expect(text).not.toContain(secret);
  });
});
