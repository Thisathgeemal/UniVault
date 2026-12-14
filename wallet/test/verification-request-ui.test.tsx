/**
 * The verification request screen on the REAL app/ tree: from the scanned or pasted code to who asks, what for and
 * which credentials could answer; no match, expiry, problems, consent and Share (authentication, the presentation, every
 * outcome, the history), Decline; memory only, cleared on every lock.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, screen, userEvent, waitFor, within } from '@testing-library/react-native';
import { decodeDisclosures, verifyKeyBinding } from '@univault/crypto-core';
import { useCameraPermissions } from 'expo-camera';
import { renderRouter } from 'expo-router/testing-library';
import { join } from 'node:path';
import * as LocalAuthentication from 'expo-local-authentication';
import { AppState, type AppStateStatus } from 'react-native';
import * as appInfo from '../src/config/app-info';
import { i18n } from '../src/i18n';
import { en } from '../src/i18n/locales/en';
import { si } from '../src/i18n/locales/si';
import { ROUTES } from '../src/navigation/routes';
import * as authProof from '../src/security/auth-proof';
import { enableBiometricUnlock, isBiometricEnabled } from '../src/security/biometrics';
import { getPublicJwk } from '../src/security/keys';
import { PIN_ATTEMPTS_KEY, PIN_VERIFIER_KEY } from '../src/security/pin';
import type { NewVaultRecord, StatusCache } from '../src/vault/record';
import * as vault from '../src/vault/vault';
import * as purpose from '../src/verifier/purpose';
import * as verificationRequest from '../src/verifier/verification-request';
import { VaultRecordUnreadable } from '../src/vault/errors';
import {
  clearPendingRequest,
  declineRequest,
  getPendingRequest,
  resetPendingRequestForTests,
  retryRequest,
  startRequest,
  subscribePendingRequest,
} from '../src/verifier/pending-request';
import { issueSdJwt } from './receive-helpers';
import {
  CLIENT_ID,
  dcql,
  EMPLOYMENT,
  KYC,
  link,
  NONCE,
  optionalDcql,
  PLATFORM,
  REQUEST_URI,
  requestObject,
  RequestWorld,
  RESPONSE_URI,
  STATE,
  strangerKey,
  type Answer,
  type Changes,
} from './request-helpers';
import { osPrompt, secureStore, TEST_PIN } from './setup-state';
import { documentFiles, newRecord, readRaw, SECRETS, STATUS, writeRaw } from './vault-helpers';

const APP_DIR = join(__dirname, '..', 'app');
const SLOW = { timeout: 8000 };
const NAME = 'Lanka Talent Bridge (Demo)';
const REQUEST_TYPE = 'application/oauth-authz-req+jwt';
const CLAIMS = { full_name: 'Zyx Request Person', employee_id: 'ZX-70707', designation: 'Clerk' };
const realFetch = globalThis.fetch;
let world: RequestWorld;
let listeners: ((state: AppStateStatus) => void)[] = [];

beforeEach(async () => {
  process.env.EXPO_PUBLIC_API_BASE_URL = `${PLATFORM}/api/v1`;
  jest.spyOn(appInfo, 'privateHttpOffersAllowed').mockReturnValue(true);
  (useCameraPermissions as jest.Mock).mockReturnValue([
    { granted: true, status: 'granted', canAskAgain: true },
    jest.fn(async () => undefined),
    jest.fn(async () => undefined),
  ]);
  listeners = [];
  jest.spyOn(AppState, 'addEventListener').mockImplementation((event, listener) => {
    if (event === 'change') listeners.push(listener as (state: AppStateStatus) => void);
    return {
      remove: () => {
        listeners = listeners.filter((l) => l !== listener);
      },
    } as ReturnType<typeof AppState.addEventListener>;
  });
  world = new RequestWorld();
  globalThis.fetch = world.fetch;
  await i18n.changeLanguage('en');
});
afterEach(async () => {
  resetPendingRequestForTests(); // forgets without a history entry (test/setup.ts drops what is left)
  globalThis.fetch = realFetch;
  delete process.env.EXPO_PUBLIC_API_BASE_URL;
  jest.restoreAllMocks();
  await i18n.changeLanguage('en');
});

const user = () => userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
/** The history entries the flow wrote (Decision 090), once its background write is done. */
async function recorded(count = 1) {
  let entries: Awaited<ReturnType<typeof vault.activity>> = [];
  for (let i = 0; i < 100; i += 1) {
    await act(async () => {
      entries = await vault.activity();
    });
    if (entries.length >= count) return entries;
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 10))));
  }
  throw new Error(`expected ${count} history entries, found ${entries.length}`);
}
const setAppState = (state: AppStateStatus) =>
  act(async () => listeners.forEach((listener) => listener(state)));
const detect = () =>
  act(async () =>
    screen.getByTestId('camera').props.onBarcodeScanned({ data: link(), type: 'qr' }),
  );

interface Issued {
  claims?: Record<string, string>;
  vct?: string;
  status?: StatusCache | null;
}
/** Stores as if an earlier session had, then leaves the vault closed. */
async function stored(
  overrides: Partial<NewVaultRecord> = {},
  { claims = CLAIMS, vct = EMPLOYMENT, status = STATUS }: Issued = {},
): Promise<string> {
  vault.openVault();
  const record = await newRecord({ credentialType: 'EmploymentCredential', ...overrides });
  const sdJwt = issueSdJwt(await getPublicJwk(record.holderKid), { claims, payload: { vct } });
  const id = await vault.put({ ...record, sdJwt }, status);
  vault.closeVault();
  return id;
}
async function scan(changes?: Changes) {
  if (changes) world.change(changes);
  const app = await renderRouter(APP_DIR, { initialUrl: ROUTES.scan });
  await screen.findByTestId('scan-screen');
  await detect();
  await screen.findByTestId('request-screen');
  return app;
}
async function ready(changes?: Changes) {
  const app = await scan(changes);
  await screen.findByTestId('request-verifier', {}, SLOW);
  await waitFor(() => expect(screen.queryByTestId('request-matching')).toBeNull(), SLOW);
  return app;
}
/** A request whose answer the test gives later. */
function pendingAnswer() {
  let finish: (answer: Answer) => void = () => undefined;
  world.answers[REQUEST_URI] = new Promise<Answer>((resolve) => {
    finish = resolve;
  });
  return () => act(async () => finish({ text: requestObject(), type: REQUEST_TYPE }));
}
const claimLabels = () =>
  screen.getAllByTestId(/^request-claim-/).map((row) => row.props.accessibilityLabel as string);
const matchIds = () =>
  screen.getAllByTestId(/^request-match-/).map((card) => card.props.testID as string);
const shown = () => JSON.stringify(screen.toJSON());
/** A decline is handed to sendDecline() at once (in the background), so a spy sees whether one was sent. */
const declines = () => jest.spyOn(verificationRequest, 'sendDecline');

// ---------------------------------------------------------------------------
describe('a genuine request', () => {
  it('who asks, what for, the claims with Required, the credential, the time', async () => {
    const id = await stored();
    await ready();
    expect(screen).toHavePathname(ROUTES.verificationRequest);
    expect(screen.getByRole('header', { name: NAME })).toBeOnTheScreen();
    expect(screen.getByText('lanka-talent-bridge.example')).toBeOnTheScreen();
    expect(screen.getByText(en.verifier.verified)).toBeOnTheScreen();
    expect(screen.getByTestId('request-verifier-legal')).toHaveTextContent(
      'Legal name: Lanka Talent Bridge (Private) Limited',
    );
    // the template's purpose in the wallet's words; the profile's free text is not shown (Decision 046)
    expect(screen.getByTestId('request-purpose-text')).toHaveTextContent(
      'Confirm your employment details',
    );
    expect(shown()).not.toContain('To check where you work before a job interview.');
    expect(screen.getByText('Asks for: Employment credential')).toBeOnTheScreen();
    expect(claimLabels()).toEqual([
      'Full name, Required',
      'Employee ID, Required',
      'Designation, Required',
    ]);
    expect(screen.getByText(en.request.issuerShown)).toBeOnTheScreen();
    const card = screen.getByTestId(`request-match-${id}`);
    expect(card.props.accessibilityLabel).toMatch(/Employment credential.*Valid/);
    expect(screen.getByTestId('request-countdown')).toHaveTextContent(/^Time left: (5:00|4:5\d)$/);
    expect(screen.getByTestId('request-countdown').props.accessibilityLabel).toBe('5 minutes left');
    expect(screen.getByTestId('request-continue')).toBeEnabled();
    // names of claims only: no value of the credential
    expect(shown()).not.toContain(CLAIMS.employee_id);
  });

  it('an unverified organisation: the warning, no badge', async () => {
    await ready({ attestation: { verification_status: 'unverified' } });
    expect(screen.getByText(en.verifier.unverified)).toBeOnTheScreen();
    expect(screen.queryByText(en.verifier.verified)).toBeNull();
  });

  it('in Sinhala: the Sinhala name and labels', async () => {
    await ready();
    await act(async () => void (await i18n.changeLanguage('si')));
    expect(screen.getByRole('header', { name: 'ලංකා ටැලන්ට් බ්‍රිජ්' })).toBeOnTheScreen();
    expect(claimLabels()[0]).toBe(`${si.claims.labels.full_name}, ${si.request.required}`);
    expect(screen.getByText(si.request.noMatch)).toBeOnTheScreen();
  });

  it('optional claims are marked, unknown ones are readable, and none at all is said', async () => {
    const [query] = dcql().credentials;
    const claims = [
      { id: 'f', path: ['full_name'] },
      { id: 'x', path: ['shoe_size'] },
    ];
    const first = { ...query, claims, claim_sets: [['f', 'x'], ['f']] };
    const second = { ...query, id: 'second', claims: undefined, meta: { vct_values: [KYC] } };
    await ready({ payload: { dcql_query: { credentials: [first, second] } } });
    expect(claimLabels()).toEqual(['Full name, Required', 'Shoe size, Optional']);
    expect(screen.getByText(en.request.noClaims)).toBeOnTheScreen();
  });

  it('a pasted link works like a scanned one', async () => {
    const u = user();
    await renderRouter(APP_DIR, { initialUrl: ROUTES.pasteOffer });
    await u.paste(await screen.findByTestId('paste-input'), link());
    await u.press(screen.getByTestId('paste-submit'));
    expect(await screen.findByTestId('request-verifier', {}, SLOW)).toBeOnTheScreen();
    expect(screen).toHavePathname(ROUTES.verificationRequest);
  });
});

// ---------------------------------------------------------------------------
describe('the review screen (Decision 046): who, why, what', () => {
  /** Where each part is on the screen, top to bottom. */
  const order = (...ids: string[]) => {
    const text = shown();
    return ids.map((id) => text.indexOf(`"testID":"${id}"`));
  };

  it('in this order: who asks, the purpose, the type and names of the claims, the credentials, the buttons', async () => {
    await stored();
    await ready();
    const at = order(
      'request-verifier',
      'request-verifier-legal',
      'request-verifier-verified',
      'request-purpose',
      'request-fields',
      'request-credentials',
      'request-continue',
      'request-decline',
    );
    expect(at.every((position) => position >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  it('the names of the claims only: no value, and nothing in them says whether the wallet holds them', async () => {
    await stored();
    await ready();
    const fields = within(screen.getByTestId('request-fields'));
    expect(fields.getByText('Asks for: Employment credential')).toBeOnTheScreen();
    expect(claimLabels()).toEqual([
      'Full name, Required',
      'Employee ID, Required',
      'Designation, Required',
    ]);
    for (const value of Object.values(CLAIMS))
      expect(fields.queryByText(value, { exact: false })).toBeNull();
    expect(fields.queryByTestId(/^request-match-/)).toBeNull();
  });

  it('a KYC request: "Confirm your identity", the KYC type and its claims', async () => {
    await ready({
      payload: {
        dcql_query: dcql(['full_name', 'date_of_birth'], KYC),
        univault_purpose: { template_id: 'kyc-verification', version: 1 },
      },
    });
    expect(screen.getByTestId('request-purpose-text')).toHaveTextContent('Confirm your identity');
    expect(screen.getByText('Asks for: KYC credential')).toBeOnTheScreen();
    expect(claimLabels()).toEqual(['Full name, Required', 'Date of birth, Required']);
  });

  it('an age request in Sinhala: the Sinhala purpose', async () => {
    await ready({
      payload: {
        dcql_query: dcql(['age_over_18'], KYC),
        univault_purpose: { template_id: 'age-verification', version: 1 },
      },
    });
    expect(screen.getByTestId('request-purpose-text')).toHaveTextContent(
      'Confirm you are 18 or older',
    );
    await act(async () => void (await i18n.changeLanguage('si')));
    expect(screen.getByTestId('request-purpose-text')).toHaveTextContent(
      si.purposes['age-verification'].v1,
    );
    expect(screen.getByText(si.request.purposeTitle)).toBeOnTheScreen();
  });

  it.each<[string, unknown]>([
    ['a template the wallet has no words for', { template_id: 'loan-verification', version: 1 }],
    ['a newer version', { template_id: 'employment-verification', version: 2 }],
    ['a text instead of an id (never shown)', 'Share your NIC to win a prize'],
    ['no purpose at all', undefined],
  ])('%s: "Purpose not provided"; Continue and Decline still work', async (_label, purpose) => {
    await stored();
    const u = user();
    await ready({ payload: { univault_purpose: purpose } });
    expect(screen.getByTestId('request-purpose-unknown')).toHaveTextContent(
      en.request.purposeUnknown,
    );
    expect(screen.queryByTestId('request-purpose-text')).toBeNull();
    expect(shown()).not.toContain('Share your NIC');
    expect(screen.getByTestId('request-continue')).toBeEnabled();
    world.answers[RESPONSE_URI] = { text: '{}' };
    await u.press(screen.getByTestId('request-decline'));
    await waitFor(() => expect(world.posted).toHaveLength(1));
    expect(world.posted[0]!.body).toBe(`error=access_denied&state=${STATE}`);
  });

  it('"Purpose not provided" in Sinhala', async () => {
    await ready({ payload: { univault_purpose: undefined } });
    await act(async () => void (await i18n.changeLanguage('si')));
    expect(screen.getByTestId('request-purpose-unknown')).toHaveTextContent(
      si.request.purposeUnknown,
    );
  });

  it('an unverified organisation: the warning, announced, and no badge', async () => {
    await ready({ attestation: { verification_status: 'unverified' } });
    expect(screen.getByRole('alert', { name: en.verifier.unverified })).toBeOnTheScreen();
    expect(screen.queryByTestId('request-verifier-verified')).toBeNull();
  });

  it('a name that mixes alphabets: the caution line, with the badge the platform gave', async () => {
    await ready({ attestation: { display_name: 'Lanka Тalent Bridge' } }); // Cyrillic Т
    expect(screen.getByRole('alert', { name: en.verifier.mixedScripts })).toBeOnTheScreen();
    expect(screen.getByTestId('request-verifier-verified')).toBeOnTheScreen();
  });

  it("an identity that can't be checked: the error, no name, no purpose, no Continue", async () => {
    await scan({ attestedBy: strangerKey });
    expect(await screen.findByTestId('request-untrusted', {}, SLOW)).toBeOnTheScreen();
    expect(shown()).not.toContain(NAME);
    expect(screen.queryByTestId('request-purpose')).toBeNull();
    expect(screen.queryByTestId('request-continue')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
describe('nothing leaves the phone before consent', () => {
  /** The platform's public keys: needed to check the attestation; no data of the holder. */
  const GETS = [
    { url: REQUEST_URI, method: 'GET', accept: 'application/oauth-authz-req+jwt' },
    { url: `${PLATFORM}/.well-known/univault-platform`, method: 'GET', accept: 'application/json' },
  ];

  it('scan → review → consent: only GET request_uri and the platform keys; matching is local; no POST', async () => {
    await stored({}, { claims: { ...CLAIMS, department: 'Zyx Secret Department' } });
    const u = user();
    await ready();
    // the matching is over (ready() waited for it): it asked nothing
    expect(world.asked).toEqual(GETS);
    await u.press(screen.getByTestId('request-continue'));
    await screen.findByTestId('share-claims-employment-verification', {}, SLOW);
    expect(world.asked).toEqual(GETS);
    expect(world.posted).toEqual([]);
    // nothing in a request: no claim value, no wallet metadata, no credential
    const sent = JSON.stringify(world.asked);
    for (const value of Object.values(CLAIMS)) expect(sent).not.toContain(value);
  });

  it('a later scan with the platform keys cached: ONLY GET request_uri, through review and consent', async () => {
    await stored();
    // an earlier scan of this session fetched the keys (cached in memory for an hour)
    expect(
      (
        await verificationRequest.loadVerificationRequest({
          clientId: CLIENT_ID,
          requestUri: REQUEST_URI,
        })
      ).ok,
    ).toBe(true);
    world.asked.splice(0);
    const u = user();
    await ready();
    expect(world.asked).toEqual([GETS[0]]);
    await u.press(screen.getByTestId('request-continue'));
    await screen.findByTestId('share-claims-employment-verification', {}, SLOW);
    expect(world.asked).toEqual([GETS[0]]);
    expect(world.posted).toEqual([]);
  });

  it('Decline: exactly one POST, error=access_denied and state, and nothing else', async () => {
    const u = user();
    const send = declines(); // the spy the "nothing is sent" tests rely on sees a decline
    await stored();
    await ready();
    world.answers[RESPONSE_URI] = { text: '{}' };
    await u.press(screen.getByTestId('request-decline'));
    expect(send).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(world.posted).toHaveLength(1));
    expect(world.asked).toEqual([
      ...GETS,
      { url: RESPONSE_URI, method: 'POST', accept: 'application/json' },
    ]);
    expect(Object.fromEntries(new URLSearchParams(world.posted[0]!.body))).toEqual({
      error: 'access_denied',
      state: STATE,
    });
  });

  it('Back without a choice: nothing is sent, the request is forgotten', async () => {
    const u = user();
    const send = declines();
    await ready();
    await u.press(screen.getByTestId('stack-header-back'));
    expect(getPendingRequest()).toBeNull();
    expect(send).not.toHaveBeenCalled();
    expect(world.posted).toEqual([]);
    expect(world.asked).toEqual(GETS);
  });
});

// ---------------------------------------------------------------------------
describe('which credentials could answer', () => {
  it('none: says so, and Continue is off', async () => {
    await ready();
    expect(
      screen.getByText('You don’t have a credential that matches this request.'),
    ).toBeOnTheScreen();
    expect(screen.getByTestId('request-decline')).toBeEnabled();
    expect(screen.getByTestId('request-continue')).toBeDisabled();
  });

  it('only those of the type with every claim; a missing claim or another vct is no match', async () => {
    const id = await stored();
    await stored({}, { claims: { full_name: 'A', employee_id: 'B' } });
    await stored({}, { vct: 'urn:univault:vct:EmploymentCredential:9' });
    await stored({ credentialType: 'KYCCredential' }, { vct: KYC });
    await ready();
    expect(matchIds()).toEqual([`request-match-${id}`]);
  });

  it('several: all of them are shown', async () => {
    await stored();
    await stored();
    await ready();
    expect(matchIds()).toHaveLength(2);
  });

  it.each<[string, StatusCache, Partial<NewVaultRecord>]>([
    ['revoked', { value: 'revoked', checkedAt: STATUS.checkedAt }, {}],
    ['replaced', { value: 'superseded', checkedAt: STATUS.checkedAt }, {}],
    ['expired', STATUS, { expiresAt: '2020-01-01T00:00:00.000Z' }],
  ])('a %s one is shown but cannot be used', async (_label, status, overrides) => {
    await stored(overrides, { status });
    await ready();
    expect(matchIds()).toHaveLength(1);
    expect(screen.getByText(en.request.unusable)).toBeOnTheScreen();
    expect(screen.getByTestId('request-continue')).toBeDisabled();
  });

  it('one that was never checked can be used', async () => {
    await stored({}, { status: null });
    await ready();
    expect(screen.getByTestId('request-continue')).toBeEnabled();
  });

  it('two queries: each needs an answer of its own', async () => {
    await stored();
    const [query] = dcql().credentials;
    const second = { ...dcql(['age_over_18'], KYC).credentials[0], id: 'age' };
    await ready({ payload: { dcql_query: { credentials: [query, second] } } });
    expect(screen.getByTestId('request-claims-age')).toBeOnTheScreen();
    expect(screen.getByTestId('request-no-match-age')).toBeOnTheScreen();
    expect(screen.queryByTestId('request-no-match-employment-verification')).toBeNull();
    expect(screen.getByTestId('request-continue')).toBeDisabled();
  });

  it('an unreadable credential is left out, the others stay', async () => {
    const bad = await stored();
    const good = await stored();
    writeRaw(`${bad}.json`, readRaw(`${bad}.json`).replace('"ct":"', '"ct":"AAAA'));
    await ready();
    expect(matchIds()).toEqual([`request-match-${good}`]);
  });

  it('one that is removed, or cannot be decoded, meanwhile is left out too', async () => {
    await stored();
    await stored();
    jest
      .spyOn(vault, 'get')
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ sdJwt: 'not an SD-JWT' } as never);
    await ready();
    expect(screen.getByTestId('request-no-match-employment-verification')).toBeOnTheScreen();
  });

  it('a vault that cannot be read: an error, and Continue is off', async () => {
    await stored();
    jest.spyOn(vault, 'get').mockRejectedValue(new Error('disk'));
    await ready();
    expect(screen.getByTestId('request-vault-failed')).toBeOnTheScreen();
    expect(screen.getByTestId('request-continue')).toBeDisabled();
  });

  it('nothing decrypted is kept', async () => {
    const id = await stored();
    const forget = jest.spyOn(vault, 'forget');
    await ready();
    expect(forget).toHaveBeenCalledWith(id);
  });
});

// ---------------------------------------------------------------------------
describe('problems: never a name', () => {
  it.each<[string, Changes]>([
    ['another platform key', { attestedBy: strangerKey }],
    ['another signer', { requestBy: strangerKey }],
    ['another address for the answer', { payload: { response_uri: 'https://evil.example/r' } }],
  ])('%s: not confirmed', async (_label, changes) => {
    const u = user();
    await scan(changes);
    expect(await screen.findByTestId('request-untrusted', {}, SLOW)).toBeOnTheScreen();
    expect(screen.getByText(en.verifier.error.title)).toBeOnTheScreen();
    expect(screen.queryByTestId('request-continue')).toBeNull();
    expect(shown()).not.toContain(NAME);
    await u.press(screen.getByRole('button', { name: en.scan.again }));
    expect(screen).toHavePathname(ROUTES.scan);
    expect(getPendingRequest()).toBeNull();
  });

  it('no platform configured: says the app cannot check it, not that the organisation is unknown', async () => {
    process.env.EXPO_PUBLIC_API_BASE_URL = '';
    const u = user();
    await scan();
    expect(await screen.findByTestId('request-not-configured', {}, SLOW)).toBeOnTheScreen();
    expect(screen.getByText(en.request.notConfigured.title)).toBeOnTheScreen();
    expect(screen.queryByText(en.verifier.error.title)).toBeNull();
    await u.press(screen.getByTestId('request-details-toggle'));
    expect(screen.getByTestId('request-details-check')).toHaveTextContent(
      'Failed check: wallet-api-base-url',
    );
    await u.press(screen.getByRole('button', { name: en.scan.again }));
    expect(screen).toHavePathname(ROUTES.scan);
  });

  it('development builds: Details names the failed check, closed at first, without an address or key', async () => {
    const u = user();
    await scan({ attestedBy: strangerKey });
    expect(await screen.findByTestId('request-untrusted', {}, SLOW)).toBeOnTheScreen();
    expect(screen.queryByTestId('request-details-check')).toBeNull();
    const toggle = screen.getByTestId('request-details-toggle');
    expect(toggle).not.toBeExpanded();
    await u.press(toggle);
    const check = screen.getByTestId('request-details-check');
    expect(check).toHaveTextContent('Failed check: attestation-key-unknown');
    expect(screen.getByText(en.request.details.devOnly)).toBeOnTheScreen();
    expect(shown()).not.toMatch(/https?:|192\.168|kid|eyJ/);
    expect(shown()).not.toContain(NAME);
  });

  it('release builds: no Details, the generic message only', async () => {
    jest.spyOn(appInfo, 'requestDetailsEnabled').mockReturnValue(false);
    await scan({ requestBy: strangerKey });
    expect(await screen.findByTestId('request-untrusted', {}, SLOW)).toBeOnTheScreen();
    expect(screen.getByText(en.verifier.error.invalid)).toBeOnTheScreen();
    expect(screen.queryByTestId('request-details')).toBeNull();
    expect(screen.queryByText(en.request.details.title)).toBeNull();
  });

  it('gone: expired, cancelled or used', async () => {
    world.answers[REQUEST_URI] = { status: 404 };
    const u = user();
    await scan();
    expect(await screen.findByText(en.request.ended.title, {}, SLOW)).toBeOnTheScreen();
    await u.press(screen.getByRole('button', { name: en.scan.again }));
    expect(screen).toHavePathname(ROUTES.scan);
  });

  it('genuine but not supported: nothing of it is shown', async () => {
    await scan({ payload: { response_mode: 'direct_post.jwt' } });
    expect(await screen.findByText(en.request.unsupported.title, {}, SLOW)).toBeOnTheScreen();
    expect(shown()).not.toContain(NAME);
  });

  it('no connection: Try again', async () => {
    world.answers[REQUEST_URI] = new TypeError('Network request failed');
    const u = user();
    await scan();
    expect(await screen.findByTestId('request-network', {}, SLOW)).toBeOnTheScreen();
    world.change({});
    await u.press(screen.getByRole('button', { name: en.common.tryAgain }));
    expect(await screen.findByTestId('request-verifier', {}, SLOW)).toBeOnTheScreen();
  });

  it('while it is checked: says so, shows nothing else', async () => {
    const finish = pendingAnswer();
    await scan();
    expect(screen.getByTestId('request-checking')).toBeOnTheScreen();
    expect(shown()).not.toContain(NAME);
    await finish();
    expect(await screen.findByTestId('request-verifier', {}, SLOW)).toBeOnTheScreen();
  });
});

// ---------------------------------------------------------------------------
describe('Continue, Decline, expiry', () => {
  it('Decline forgets it, goes back to the scanner and tells the verifier access_denied, nothing else', async () => {
    const u = user();
    await ready();
    world.answers[RESPONSE_URI] = { text: '{}' };
    await u.press(screen.getByTestId('request-decline'));
    expect(screen).toHavePathname(ROUTES.scan);
    expect(getPendingRequest()).toBeNull();
    expect(await screen.findByText(en.request.declined)).toBeOnTheScreen();
    await waitFor(() => expect(world.posted).toHaveLength(1));
    expect(world.posted[0]).toEqual({
      url: RESPONSE_URI,
      type: 'application/x-www-form-urlencoded',
      body: `error=access_denied&state=${STATE}`,
    });
    expect(world.posted[0]!.body).not.toContain(NONCE);
    // the History (Decision 090): declined by you, with the verifier as shown, the type asked for, nothing shared
    const [entry] = await recorded();
    expect(entry).toMatchObject({
      kind: 'declined',
      outcome: null,
      notSentReason: null,
      verifier: { displayName: NAME, verifiedStatus: 'verified' },
      template: { id: 'employment-verification', version: 1 },
      credentials: [{ type: 'EmploymentCredential', issuerName: null, vaultId: null }],
      sharedClaimNames: [],
    });
    expect(JSON.stringify(entry)).not.toContain(NONCE);
    expect(JSON.stringify(entry)).not.toContain(STATE);
  });

  it('Decline without a connection: the holder leaves all the same', async () => {
    const u = user();
    await ready();
    world.answers[RESPONSE_URI] = new TypeError('Network request failed');
    await u.press(screen.getByTestId('request-decline'));
    expect(screen).toHavePathname(ROUTES.scan);
    expect(getPendingRequest()).toBeNull();
    expect(await screen.findByText(en.request.declined)).toBeOnTheScreen();
    await waitFor(() => expect(world.posted).toHaveLength(1));
  });

  it('when its time is over: "This request has expired", Continue is off, Decline sends nothing', async () => {
    await stored();
    const u = user();
    const at = Math.floor(Date.now() / 1000);
    await ready({ at, payload: { exp: at + 2 }, attestation: { exp: at + 2 } });
    expect(await screen.findByTestId('request-expired', {}, SLOW)).toHaveTextContent(
      /^This request has expired/,
    );
    expect(screen.getByTestId('request-expired').props.accessibilityRole).toBe('alert');
    expect(screen.queryByTestId('request-countdown')).toBeNull();
    expect(screen.getByTestId('request-continue')).toBeDisabled();
    expect(screen.getByTestId('request-decline')).toBeEnabled();
    const send = declines();
    await u.press(screen.getByTestId('request-decline'));
    expect(getPendingRequest()).toBeNull();
    expect(await screen.findByText(en.request.declined)).toBeOnTheScreen();
    expect(send).not.toHaveBeenCalled();
    expect(world.posted).toEqual([]);
    expect((await recorded())[0]).toMatchObject({ kind: 'declined' }); // recorded all the same
  });

  it('expired a few seconds before its end (the answer needs time to arrive)', async () => {
    await stored();
    const at = Math.floor(Date.now() / 1000);
    // 4 s left by the verifier's clock: less than the margin
    await ready({ at, payload: { exp: at + 4 }, attestation: { exp: at + 4 } });
    expect(screen.getByTestId('request-expired')).toBeOnTheScreen();
    expect(screen.getByTestId('request-continue')).toBeDisabled();
  });

  it('expiring on the consent: Share is off, and Decline there sends nothing either', async () => {
    await stored();
    const u = user();
    await ready();
    await u.press(screen.getByTestId('request-continue'));
    await screen.findByTestId('share-claims-employment-verification', {}, SLOW);
    const later = Date.now() + 10 * 60_000;
    jest.spyOn(Date, 'now').mockReturnValue(later);
    expect(await screen.findByTestId('request-expired', {}, SLOW)).toBeOnTheScreen();
    expect(screen.getByTestId('share-confirm')).toBeDisabled();
    const send = declines();
    await u.press(screen.getByTestId('share-decline'));
    expect(getPendingRequest()).toBeNull();
    expect(send).not.toHaveBeenCalled();
    expect(world.posted).toEqual([]);
    jest.restoreAllMocks();
    expect((await recorded())[0]).toMatchObject({ kind: 'declined' });
  });
});

// ---------------------------------------------------------------------------
describe('consent and Share', () => {
  const EXTRA = { ...CLAIMS, department: 'Zyx Secret Department', nic_number: '199912345678' };
  async function toConsent(u: ReturnType<typeof user>, changes?: Changes) {
    await ready(changes);
    await u.press(screen.getByTestId('request-continue'));
    await screen.findByTestId('share-consent', {}, SLOW);
    await screen.findByTestId('share-claims-employment-verification', {}, SLOW);
  }
  async function enterPin(u: ReturnType<typeof user>) {
    await screen.findByTestId('pin-prompt');
    for (const digit of TEST_PIN) await u.press(screen.getByTestId(`pin-pad-key-${digit}`));
  }
  const vpTokenOf = (body: string) =>
    JSON.parse(new URLSearchParams(body).get('vp_token')!) as Record<string, string[]>;

  it('shows who asks and EXACTLY the claims that will be shared, with their values; nothing else', async () => {
    await stored({}, { claims: EXTRA });
    const u = user();
    await toConsent(u);
    expect(screen.getByText(en.share.consentTitle)).toBeOnTheScreen();
    expect(screen.getByText(en.verifier.verified)).toBeOnTheScreen();
    const card = within(screen.getByTestId('share-claims-employment-verification'));
    expect(screen.getAllByTestId(/^share-claim-/).map((row) => row.props.testID)).toEqual([
      'share-claim-full_name',
      'share-claim-employee_id',
      'share-claim-designation',
    ]);
    expect(card.getByText(CLAIMS.full_name)).toBeOnTheScreen();
    expect(card.getByText(CLAIMS.designation)).toBeOnTheScreen();
    expect(screen.getByText(/From your Employment credential, issued by/)).toBeOnTheScreen();
    expect(screen.getByText(en.share.onlyThese)).toBeOnTheScreen();
    expect(shown()).not.toContain(EXTRA.department);
    expect(shown()).not.toContain(EXTRA.nic_number);
    // Back returns to the request
    await u.press(screen.getByTestId('share-back'));
    expect(await screen.findByTestId('request-continue')).toBeOnTheScreen();
  });

  it('Share asks for authentication; cancelled: nothing is built or sent, the consent stays', async () => {
    await stored();
    const u = user();
    await toConsent(u);
    await u.press(screen.getByTestId('share-confirm'));
    expect(await screen.findByText(`Share 3 details with ${NAME}`)).toBeOnTheScreen();
    await u.press(screen.getByTestId('pin-prompt-cancel'));
    await waitFor(() => expect(screen.queryByTestId('pin-prompt')).toBeNull());
    expect(screen.getByTestId('share-consent')).toBeOnTheScreen();
    expect(screen.getByTestId('share-auth-cancelled')).toHaveTextContent(en.share.authCancelled);
    expect(world.posted).toHaveLength(0);
    expect(getPendingRequest()?.phase).toBe('ready');
    expect(await vault.activity()).toEqual([]); // nothing yet: the holder may try again
  });

  it('cancelled, then left: ONE "not sent" entry (you cancelled the confirmation) with the credential chosen', async () => {
    const id = await stored();
    const u = user();
    await toConsent(u);
    await u.press(screen.getByTestId('share-confirm'));
    await screen.findByTestId('pin-prompt');
    await u.press(screen.getByTestId('pin-prompt-cancel'));
    await screen.findByTestId('share-auth-cancelled');
    await u.press(screen.getByTestId('tab-history'));
    const [entry] = await recorded();
    expect(entry).toMatchObject({
      kind: 'not_sent',
      notSentReason: 'auth_cancelled',
      credentials: [{ type: 'EmploymentCredential', vaultId: id }],
      sharedClaimNames: [],
    });
    const row = within(await screen.findByTestId(`history-${entry!.id}`, {}, SLOW));
    expect(row.getByText(en.history.badges.not_sent)).toBeOnTheScreen();
    expect(world.posted).toHaveLength(0);
  });

  it('cancelled, then shared: ONE entry, the share', async () => {
    await stored();
    world.answers[RESPONSE_URI] = { text: '{"univault_outcome":"accepted"}' };
    const u = user();
    await toConsent(u);
    await u.press(screen.getByTestId('share-confirm'));
    await screen.findByTestId('pin-prompt');
    await u.press(screen.getByTestId('pin-prompt-cancel'));
    await screen.findByTestId('share-auth-cancelled');
    await u.press(screen.getByTestId('share-confirm'));
    await enterPin(u);
    expect(await screen.findByTestId('share-accepted', {}, SLOW)).toBeOnTheScreen();
    const entries = await recorded();
    expect(entries.map((e) => [e.kind, e.outcome])).toEqual([['shared', 'accepted']]);
  });

  it('cancelled, then declined: ONE entry, declined', async () => {
    await stored();
    const u = user();
    await toConsent(u);
    await u.press(screen.getByTestId('share-confirm'));
    await screen.findByTestId('pin-prompt');
    await u.press(screen.getByTestId('pin-prompt-cancel'));
    await screen.findByTestId('share-auth-cancelled');
    await u.press(screen.getByTestId('share-decline'));
    const entries = await recorded();
    expect(entries.map((e) => e.kind)).toEqual(['declined']);
  });

  it('Share: only the requested disclosures and a KB-JWT for this verifier and request, form-encoded; "Shared with …"; the history keeps names only', async () => {
    await stored({}, { claims: EXTRA });
    world.answers[RESPONSE_URI] = { text: '{}' };
    const u = user();
    await toConsent(u);
    await u.press(screen.getByTestId('share-confirm'));
    await enterPin(u);
    expect(await screen.findByTestId('share-shared', {}, SLOW)).toBeOnTheScreen();
    expect(screen.getByText(`Shared with ${NAME}`)).toBeOnTheScreen();
    expect(getPendingRequest()).toBeNull();
    expect(world.posted).toHaveLength(1);
    const [post] = world.posted;
    expect(post!.url).toBe(RESPONSE_URI);
    expect(post!.type).toBe('application/x-www-form-urlencoded');
    expect(new URLSearchParams(post!.body).get('state')).toBe(STATE);
    const answer = vpTokenOf(post!.body);
    expect(Object.keys(answer)).toEqual(['employment-verification']);
    const [presentation] = answer['employment-verification']!;
    expect(decodeDisclosures(presentation!).disclosures.map(({ name }) => name)).toEqual([
      'full_name',
      'employee_id',
      'designation',
    ]);
    expect(
      verifyKeyBinding(presentation!, {
        expectedAud: CLIENT_ID,
        expectedNonce: NONCE,
        now: Math.floor(Date.now() / 1000),
        maxAgeSeconds: 300,
      }).valid,
    ).toBe(true);
    // the history: verifier, type, claim names; never a value
    vault.openVault();
    const [entry] = await vault.activity();
    expect(entry).toMatchObject({
      kind: 'shared',
      outcome: 'delivered_unknown',
      verifier: { displayName: NAME },
      credentials: [{ type: 'EmploymentCredential' }],
      sharedClaimNames: ['full_name', 'employee_id', 'designation'],
    });
    expect(JSON.stringify(entry)).not.toContain(CLAIMS.full_name);
    await u.press(screen.getByTestId('share-done'));
    expect(screen).toHavePathname(ROUTES.scan);
  });

  it.each<[string, Answer | Error, string, number]>([
    [
      '400: expired or no longer valid, nothing technical',
      { status: 400, text: '{"error":"invalid_request"}' },
      'share-refused',
      1,
    ],
    [
      'a server error: the status is unknown, not sent again',
      { status: 500, text: '{}' },
      'share-unknown',
      1,
    ],
    [
      'no connection: one more try, then unknown',
      new TypeError('Network request failed'),
      'share-unknown',
      2,
    ],
  ])('%s', async (_label, reply, testID, posts) => {
    await stored();
    world.answers[RESPONSE_URI] = reply;
    const u = user();
    await toConsent(u);
    await u.press(screen.getByTestId('share-confirm'));
    await enterPin(u);
    expect(await screen.findByTestId(testID, {}, SLOW)).toBeOnTheScreen();
    expect(world.posted).toHaveLength(posts);
    expect(within(screen.getByTestId(testID)).queryByText(/400|500|invalid_request/)).toBeNull();
  });

  it('no network at all: nothing is sent, "Couldn’t reach the verifier, nothing was shared"', async () => {
    await stored();
    const u = user();
    await toConsent(u);
    const { mockSet } = jest.requireMock<{ mockSet: (state?: object) => void }>(
      '@react-native-community/netinfo',
    );
    await act(async () =>
      mockSet({ type: 'none', isConnected: false, isInternetReachable: false }),
    );
    await u.press(screen.getByTestId('share-confirm'));
    await enterPin(u);
    expect(await screen.findByTestId('share-not-sent', {}, SLOW)).toBeOnTheScreen();
    expect(screen.getByText(en.share.notSentTitle)).toBeOnTheScreen();
    expect(world.posted).toHaveLength(0);
    await act(async () => mockSet());
  });

  it('several matching credentials: the holder picks one, and its claims are shown and shared', async () => {
    await stored({}, { claims: { ...CLAIMS, designation: 'Zyx First Post' } });
    const second = await stored({}, { claims: { ...CLAIMS, designation: 'Zyx Second Post' } });
    world.answers[RESPONSE_URI] = { text: '{}' };
    const u = user();
    await toConsent(u);
    expect(screen.getByTestId('share-choose-employment-verification')).toBeOnTheScreen();
    await u.press(screen.getByTestId(`share-option-${second}`));
    expect(await screen.findByText('Zyx Second Post', {}, SLOW)).toBeOnTheScreen();
    expect(screen.queryByText('Zyx First Post')).toBeNull();
    await u.press(screen.getByTestId('share-confirm'));
    await enterPin(u);
    await screen.findByTestId('share-shared', {}, SLOW);
    const [presentation] = vpTokenOf(world.posted[0]!.body)['employment-verification']!;
    const values = decodeDisclosures(presentation!).disclosures.map(({ value }) => value);
    expect(values).toContain('Zyx Second Post');
    expect(values).not.toContain('Zyx First Post');
  });

  it('Decline from the consent: access_denied, nothing shared', async () => {
    await stored();
    world.answers[RESPONSE_URI] = { text: '{}' };
    const u = user();
    await toConsent(u);
    await u.press(screen.getByTestId('share-decline'));
    expect(screen).toHavePathname(ROUTES.scan);
    await waitFor(() => expect(world.posted).toHaveLength(1));
    expect(world.posted[0]!.body).toBe(`error=access_denied&state=${STATE}`);
  });

  it('in Sinhala: the outcome names the verifier by its Sinhala name', async () => {
    await stored();
    world.answers[RESPONSE_URI] = { text: '{}' };
    const u = user();
    await toConsent(u);
    await act(async () => void (await i18n.changeLanguage('si')));
    await u.press(screen.getByTestId('share-confirm'));
    await enterPin(u);
    expect(await screen.findByTestId('share-shared', {}, SLOW)).toBeOnTheScreen();
    expect(screen.getByText('ලංකා ටැලන්ට් බ්‍රිජ් සමඟ බෙදා ගත්තා')).toBeOnTheScreen();
  });

  it('a language the wallet does not have: claim labels fall back to English', async () => {
    await stored();
    const u = user();
    await ready();
    await act(async () => void (await i18n.changeLanguage('de')));
    expect(await screen.findByTestId('request-claim-full_name', {}, SLOW)).toHaveProp(
      'accessibilityLabel',
      'Full name, Required',
    );
    await u.press(screen.getByTestId('request-continue'));
    expect(await screen.findByTestId('share-claim-full_name', {}, SLOW)).toBeOnTheScreen();
    expect(screen.getByText('Full name')).toBeOnTheScreen();
  });

  it.each<[string, () => void]>([
    [
      'cannot be read any more',
      () => void jest.spyOn(vault, 'get').mockRejectedValue(new VaultRecordUnreadable()),
    ],
    ['was removed meanwhile', () => void jest.spyOn(vault, 'get').mockResolvedValue(null)],
  ])('the chosen credential %s: says so, and nothing is shown or sent', async (_label, breakIt) => {
    await stored();
    const u = user();
    await ready();
    breakIt();
    await u.press(screen.getByTestId('request-continue'));
    expect(await screen.findByText(en.share.unreadable, {}, SLOW)).toBeOnTheScreen();
    expect(shown()).not.toContain(CLAIMS.employee_id);
    expect(world.posted).toHaveLength(0);
  });

  it('the request forgotten while the holder authenticates: nothing is built or sent', async () => {
    await stored();
    const u = user();
    await toConsent(u);
    await u.press(screen.getByTestId('share-confirm'));
    await screen.findByTestId('pin-prompt');
    await act(async () => clearPendingRequest()); // what a lock or leaving does
    await enterPin(u);
    expect(await screen.findByTestId('request-none', {}, SLOW)).toBeOnTheScreen();
    expect(screen.queryByTestId('share-sending')).toBeNull();
    expect(world.posted).toHaveLength(0);
  });

  it('a lock on the consent forgets the request and the values', async () => {
    await stored();
    const u = user();
    await toConsent(u);
    await setAppState('background');
    await setAppState('active');
    expect(getPendingRequest()).toBeNull();
    expect(shown()).not.toContain(CLAIMS.employee_id);
  });

  it('nothing secret in logs, storage or on the screen after sharing (nonce, presentation, values)', async () => {
    const logged: string[] = [];
    for (const level of ['log', 'info', 'debug'] as const)
      jest.spyOn(console, level).mockImplementation((...args: unknown[]) => {
        logged.push(args.map(String).join(' '));
      });
    await stored();
    world.answers[RESPONSE_URI] = { text: '{}' };
    const u = user();
    await toConsent(u);
    await u.press(screen.getByTestId('share-confirm'));
    await enterPin(u);
    await screen.findByTestId('share-shared', {}, SLOW);
    const [presentation] = vpTokenOf(world.posted[0]!.body)['employment-verification']!;
    const kept = JSON.stringify([
      logged,
      screen.toJSON(),
      (AsyncStorage.setItem as jest.Mock).mock.calls,
      (AsyncStorage.multiSet as jest.Mock).mock.calls,
      [...secureStore.entries()],
      documentFiles(),
    ]);
    for (const secret of [NONCE, STATE, presentation!.slice(-40), CLAIMS.employee_id])
      expect(kept).not.toContain(secret);
  });
});

// ---------------------------------------------------------------------------
describe('authorisation of every share (Decision 048)', () => {
  const LA = LocalAuthentication as jest.Mocked<typeof LocalAuthentication>;
  const PROMPT = `Share 3 details with ${NAME}`;
  const WRONG = '582048';
  async function toConsent(u: ReturnType<typeof user>) {
    await ready();
    await u.press(screen.getByTestId('request-continue'));
    await screen.findByTestId('share-consent', {}, SLOW);
    await screen.findByTestId('share-claims-employment-verification', {}, SLOW);
  }
  async function typePin(u: ReturnType<typeof user>, pin = TEST_PIN) {
    await screen.findByTestId('pin-pad-key-1');
    for (const digit of pin) await u.press(screen.getByTestId(`pin-pad-key-${digit}`));
  }
  /** A phone with a strong fingerprint and biometric unlock turned on. */
  async function biometricOn() {
    LA.hasHardwareAsync.mockResolvedValue(true);
    LA.isEnrolledAsync.mockResolvedValue(true);
    LA.supportedAuthenticationTypesAsync.mockResolvedValue([
      LocalAuthentication.AuthenticationType.FINGERPRINT,
    ]);
    LA.getEnrolledLevelAsync.mockResolvedValue(LocalAuthentication.SecurityLevel.BIOMETRIC_STRONG);
    expect(await enableBiometricUnlock('Turn on')).toEqual({ ok: true });
    osPrompt.set('success');
  }
  const prompts = () => osPrompt.shown.filter((text) => text === PROMPT);
  afterEach(() => {
    LA.hasHardwareAsync.mockResolvedValue(false);
  });

  it('biometric first: ONE OS prompt "Share 3 details with <verifier>", no PIN; shared', async () => {
    await biometricOn();
    await stored();
    world.answers[RESPONSE_URI] = { text: '{}' };
    const u = user();
    await toConsent(u);
    await u.press(screen.getByTestId('share-confirm'));
    expect(await screen.findByTestId('share-shared', {}, SLOW)).toBeOnTheScreen();
    expect(prompts()).toHaveLength(1);
    expect(screen.queryByTestId('pin-prompt')).toBeNull();
    expect(world.posted).toHaveLength(1);
  });

  it('two shares in a row BOTH prompt: no "recently authenticated" window', async () => {
    await biometricOn();
    await stored();
    world.answers[RESPONSE_URI] = { text: '{}' };
    const u = user();
    await toConsent(u);
    await u.press(screen.getByTestId('share-confirm'));
    await screen.findByTestId('share-shared', {}, SLOW);
    await u.press(screen.getByTestId('share-done'));
    await screen.findByTestId('scan-screen');
    await detect();
    await screen.findByTestId('request-verifier', {}, SLOW);
    await waitFor(() => expect(screen.queryByTestId('request-matching')).toBeNull(), SLOW);
    await u.press(screen.getByTestId('request-continue'));
    await screen.findByTestId('share-claims-employment-verification', {}, SLOW);
    await u.press(screen.getByTestId('share-confirm'));
    expect(await screen.findByTestId('share-shared', {}, SLOW)).toBeOnTheScreen();
    expect(prompts()).toHaveLength(2);
    expect(world.posted).toHaveLength(2);
  });

  it.each(['cancel', 'error', 'lockout'] as const)(
    'biometric %s → "Use PIN": the PIN pad with the same line; the right PIN shares',
    async (outcome) => {
      await biometricOn();
      osPrompt.set(outcome);
      await stored();
      world.answers[RESPONSE_URI] = { text: '{}' };
      const u = user();
      await toConsent(u);
      await u.press(screen.getByTestId('share-confirm'));
      await screen.findByTestId('pin-prompt');
      expect(screen.getByTestId('pin-prompt-reason')).toHaveTextContent(PROMPT);
      expect(world.posted).toHaveLength(0);
      await typePin(u);
      expect(await screen.findByTestId('share-shared', {}, SLOW)).toBeOnTheScreen();
    },
  );

  it('biometric failed, then the PIN cancelled: back on the consent, "nothing was sent"', async () => {
    await biometricOn();
    osPrompt.set('error');
    await stored();
    const u = user();
    await toConsent(u);
    await u.press(screen.getByTestId('share-confirm'));
    await screen.findByTestId('pin-prompt');
    await u.press(screen.getByTestId('pin-prompt-cancel'));
    expect(await screen.findByTestId('share-auth-cancelled')).toHaveTextContent(
      en.share.authCancelled,
    );
    expect(screen.getByTestId('share-consent')).toBeOnTheScreen();
    expect(screen.queryByTestId('share-sending')).toBeNull();
    expect(world.posted).toHaveLength(0);
    expect(getPendingRequest()?.phase).toBe('ready');
  });

  it('no biometrics on this phone: the PIN pad at once, no OS prompt', async () => {
    await stored();
    world.answers[RESPONSE_URI] = { text: '{}' };
    const u = user();
    await toConsent(u);
    await u.press(screen.getByTestId('share-confirm'));
    await screen.findByTestId('pin-prompt');
    expect(screen.getByTestId('pin-prompt-reason')).toHaveTextContent(PROMPT);
    expect(osPrompt.shown).toEqual([]);
    await typePin(u);
    expect(await screen.findByTestId('share-shared', {}, SLOW)).toBeOnTheScreen();
  });

  it('a wrong PIN counts in the SAME attempt record as the app unlock; the right one then shares', async () => {
    await stored();
    world.answers[RESPONSE_URI] = { text: '{}' };
    const u = user();
    await toConsent(u);
    await u.press(screen.getByTestId('share-confirm'));
    await typePin(u, WRONG);
    await waitFor(
      () =>
        expect(JSON.parse(secureStore.get(PIN_ATTEMPTS_KEY) ?? '{}')).toMatchObject({
          failedAttempts: 1,
        }),
      SLOW,
    );
    expect(world.posted).toHaveLength(0);
    await typePin(u);
    expect(await screen.findByTestId('share-shared', {}, SLOW)).toBeOnTheScreen();
    expect(secureStore.has(PIN_ATTEMPTS_KEY)).toBe(false); // a right PIN clears the shared record
  });

  it('locked out (by wrong PINs anywhere, the unlock included): the wait is shown; leaving says so, nothing sent', async () => {
    secureStore.set(
      PIN_ATTEMPTS_KEY,
      JSON.stringify({
        failedAttempts: 5,
        lockedUntil: new Date(Date.now() + 60_000).toISOString(),
      }),
    );
    await stored();
    const u = user();
    await toConsent(u);
    await u.press(screen.getByTestId('share-confirm'));
    await screen.findByTestId('pin-prompt');
    await u.press(await screen.findByTestId('pin-prompt-cancel'));
    expect(await screen.findByTestId('share-auth-locked-out')).toHaveTextContent(
      en.share.authLockedOut,
    );
    expect(world.posted).toHaveLength(0);
  });

  it('biometrics changed (a new fingerprint): explained, the PIN shares, then an offer to turn biometric unlock on again', async () => {
    await biometricOn();
    osPrompt.set('invalidated');
    await stored();
    world.answers[RESPONSE_URI] = { text: '{}' };
    const u = user();
    await toConsent(u);
    await u.press(screen.getByTestId('share-confirm'));
    expect(await screen.findByTestId('pin-prompt-notice')).toBeOnTheScreen();
    expect(await isBiometricEnabled()).toBe(false);
    await typePin(u);
    expect(await screen.findByTestId('share-shared', {}, SLOW)).toBeOnTheScreen();
    expect(screen.getByTestId('share-reenable')).toHaveTextContent(en.share.reenableTitle, {
      exact: false,
    });
    await u.press(screen.getByTestId('share-reenable-open'));
    expect(screen).toHavePathname(ROUTES.security);
  });

  it('no offer to turn it on again when nothing changed', async () => {
    await stored();
    world.answers[RESPONSE_URI] = { text: '{}' };
    const u = user();
    await toConsent(u);
    await u.press(screen.getByTestId('share-confirm'));
    await typePin(u);
    await screen.findByTestId('share-shared', {}, SLOW);
    expect(screen.queryByTestId('share-reenable')).toBeNull();
  });

  it('the app backgrounded during the prompt (locked): the prompt ends as cancelled, the request is forgotten, nothing built or sent', async () => {
    await stored();
    const u = user();
    await toConsent(u);
    await u.press(screen.getByTestId('share-confirm'));
    await screen.findByTestId('pin-prompt');
    await setAppState('background');
    jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000); // away longer than the prompt exemption
    await setAppState('active');
    await waitFor(() => expect(getPendingRequest()).toBeNull(), SLOW);
    expect(screen.queryByTestId('share-sending')).toBeNull();
    expect(screen.queryByTestId('share-shared')).toBeNull();
    expect(world.posted).toHaveLength(0);
    // the History (Decision 090): app locked, kept in memory while locked, written after the unlock
    expect(vault.deferredActivityCount()).toBe(1);
    vault.openVault();
    await vault.onUnlocked();
    expect((await vault.activity())[0]).toMatchObject({
      kind: 'not_sent',
      notSentReason: 'app_locked',
    });
  });

  it('the request expires while the holder authenticates: back on the consent, "ended while you were confirming", nothing sent', async () => {
    await stored();
    const u = user();
    await toConsent(u);
    await u.press(screen.getByTestId('share-confirm'));
    await screen.findByTestId('pin-prompt');
    jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 10 * 60_000);
    await typePin(u);
    expect(await screen.findByTestId('share-auth-expired', {}, SLOW)).toHaveTextContent(
      en.share.authExpired,
    );
    expect(screen.queryByTestId('share-sending')).toBeNull();
    expect(world.posted).toHaveLength(0);
    await act(async () => clearPendingRequest()); // leaving
    expect((await recorded())[0]).toMatchObject({ notSentReason: 'request_expired' });
  });

  it('a proof refused when the share begins (too late): nothing read, built or sent; back on the consent with the message', async () => {
    await stored();
    const u = user();
    await toConsent(u);
    jest.spyOn(authProof, 'checkAuthProof').mockReturnValueOnce('expired');
    await u.press(screen.getByTestId('share-confirm'));
    await typePin(u);
    expect(await screen.findByTestId('share-auth-expired', {}, SLOW)).toBeOnTheScreen();
    expect(screen.getByTestId('share-consent')).toBeOnTheScreen();
    expect(getPendingRequest()?.phase).toBe('ready');
    expect(world.posted).toHaveLength(0);
    await act(async () => clearPendingRequest());
    expect((await recorded())[0]).toMatchObject({ notSentReason: 'request_expired' });
  });

  it('no PIN to check against: nothing sent, said so', async () => {
    await stored();
    const u = user();
    await toConsent(u);
    secureStore.delete(PIN_VERIFIER_KEY);
    await u.press(screen.getByTestId('share-confirm'));
    expect(await screen.findByTestId('share-auth-no-pin', {}, SLOW)).toHaveTextContent(
      en.share.authNoPin,
    );
    expect(world.posted).toHaveLength(0);
    await act(async () => clearPendingRequest('lock')); // a lock after the refusal: its reason, not app_locked
    vault.openVault();
    await vault.onUnlocked();
    expect((await recorded())[0]).toMatchObject({ notSentReason: 'auth_failed' });
  });

  it('in Sinhala: the prompt names the verifier by its Sinhala name', async () => {
    await stored();
    const u = user();
    await toConsent(u);
    await act(async () => void (await i18n.changeLanguage('si')));
    await u.press(screen.getByTestId('share-confirm'));
    await screen.findByTestId('pin-prompt');
    expect(screen.getByTestId('pin-prompt-reason')).toHaveTextContent(
      si.share.authPrompt_other
        .replace('{{verifier}}', 'ලංකා ටැලන්ට් බ්‍රිජ්')
        .replace('{{count}}', '3'),
    );
  });
});

describe('a credential that becomes invalid while the consent is open (device bug, 3 Dec 2026)', () => {
  const OPTIONAL = { payload: { dcql_query: optionalDcql() } };
  async function toConsent(u: ReturnType<typeof user>, changes?: Changes) {
    await ready(changes);
    await u.press(screen.getByTestId('request-continue'));
    await screen.findByTestId('share-consent', {}, SLOW);
    await screen.findByTestId('share-claims-employment-verification', {}, SLOW);
  }
  async function enterPin(u: ReturnType<typeof user>) {
    await screen.findByTestId('pin-prompt');
    for (const digit of TEST_PIN) await u.press(screen.getByTestId(`pin-pad-key-${digit}`));
  }
  /** What the live status channel does when the issuer revokes a credential. */
  const revoke = (id: string) =>
    act(async () => {
      await vault.applyStatuses([
        {
          id,
          credentialId: SECRETS.credentialId,
          issuerId: SECRETS.issuerId,
          value: 'revoked',
          checkedAt: new Date().toISOString(),
        },
      ]);
    });
  const notice = () => screen.queryByTestId('share-no-longer-employment-verification');
  /** The disclosed values of the share that was sent. */
  const sentValues = () => {
    const vpToken = new URLSearchParams(world.posted[0]!.body).get('vp_token')!;
    const [presentation] = (JSON.parse(vpToken) as Record<string, string[]>)[
      'employment-verification'
    ]!;
    return decodeDisclosures(presentation!).disclosures.map(({ value }) => value);
  };
  async function two() {
    const first = await stored({}, { claims: { ...CLAIMS, designation: 'Zyx First Post' } });
    const second = await stored({}, { claims: { ...CLAIMS, designation: 'Zyx Second Post' } });
    return { first, second };
  }

  it('REGRESSION: the chosen credential is revoked, others remain: no crash; the choice is cleared, "no longer valid", Share off until another is chosen', async () => {
    const { first, second } = await two();
    world.answers[RESPONSE_URI] = { text: '{}' };
    const u = user();
    await toConsent(u);
    expect(screen.getByText('Zyx First Post')).toBeOnTheScreen(); // the first is chosen
    await revoke(first);
    expect(await screen.findByTestId('share-no-longer-employment-verification')).toHaveTextContent(
      en.share.noLongerValid,
    );
    expect(screen.queryByTestId('share-claims-employment-verification')).toBeNull();
    expect(screen.queryByText('Zyx First Post')).toBeNull();
    expect(screen.queryByTestId(`share-option-${first}`)).toBeNull();
    // the remaining one is offered (even as the only option), nothing pre-selected
    expect(screen.getByTestId(`share-option-${second}`)).toHaveProp('accessibilityState', {
      checked: false,
    });
    expect(screen.getByTestId('share-confirm')).toBeDisabled();
    await u.press(screen.getByTestId(`share-option-${second}`));
    expect(await screen.findByText('Zyx Second Post', {}, SLOW)).toBeOnTheScreen();
    expect(notice()).toBeNull();
    expect(screen.getByTestId('share-confirm')).toBeEnabled();
    await u.press(screen.getByTestId('share-confirm'));
    await enterPin(u);
    await screen.findByTestId('share-shared', {}, SLOW);
    expect(world.posted).toHaveLength(1);
    expect(sentValues()).toContain('Zyx Second Post');
    expect(sentValues()).not.toContain('Zyx First Post');
  });

  it('the only credential is revoked: back to the existing no-match state with Decline; nothing sent', async () => {
    const id = await stored();
    const sent = declines();
    const u = user();
    await toConsent(u);
    await revoke(id);
    expect(await screen.findByTestId('request-unusable-employment-verification')).toBeOnTheScreen();
    expect(screen.queryByTestId('share-consent')).toBeNull();
    expect(screen.getByTestId('request-continue')).toBeDisabled();
    expect(world.posted).toHaveLength(0);
    await u.press(screen.getByTestId('request-decline'));
    expect(sent).toHaveBeenCalledTimes(1);
    expect(world.posted.every(({ body }) => !body.includes('vp_token'))).toBe(true);
  });

  it('revoked while the holder is confirming (PIN prompt open): nothing built or sent, back on the consent with the notice', async () => {
    const { first, second } = await two();
    world.answers[RESPONSE_URI] = { text: '{}' };
    const minted = jest.spyOn(authProof, 'endAuthProof');
    const u = user();
    await toConsent(u);
    await u.press(screen.getByTestId('share-confirm'));
    await screen.findByTestId('pin-prompt');
    await revoke(first);
    for (const digit of TEST_PIN) await u.press(screen.getByTestId(`pin-pad-key-${digit}`));
    await waitFor(() => expect(screen.queryByTestId('pin-prompt')).toBeNull());
    expect(await screen.findByTestId('share-no-longer-employment-verification')).toBeOnTheScreen();
    expect(screen.getByTestId('share-consent')).toBeOnTheScreen();
    expect(world.posted).toHaveLength(0); // no network call to the verifier
    expect(minted).toHaveBeenCalled(); // the proof is ended, not left lying around
    expect(getPendingRequest()?.phase).toBe('ready');
    expect(screen.getByTestId(`share-option-${second}`)).toBeOnTheScreen();
    vault.openVault();
    expect(await vault.activity()).toEqual([]);
  });

  it('revoked after the authorisation, just before signing (the re-check): nothing sent, back on the consent with the notice', async () => {
    const { first, second } = await two();
    world.answers[RESPONSE_URI] = { text: '{}' };
    const u = user();
    await toConsent(u);
    // the vault already says revoked when the share reads the credential; the screen has not heard yet
    const read = vault.get;
    let release = () => undefined as void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    jest.spyOn(vault, 'get').mockImplementation(async (id) => {
      await held; // "Sharing…" stays up meanwhile, so the consent is mounted afresh afterwards
      const record = await read(id);
      return record && id === first
        ? { ...record, status: { value: 'revoked', checkedAt: new Date().toISOString() } }
        : record;
    });
    await u.press(screen.getByTestId('share-confirm'));
    await enterPin(u);
    expect(await screen.findByTestId('share-sending', {}, SLOW)).toBeOnTheScreen();
    jest.mocked(vault.get).mockClear();
    await act(async () => release());
    expect(
      await screen.findByTestId('share-no-longer-employment-verification', {}, SLOW),
    ).toBeOnTheScreen();
    expect(world.posted).toHaveLength(0);
    expect(screen.queryByTestId(`share-option-${first}`)).toBeNull();
    expect(screen.getByTestId('share-confirm')).toBeDisabled();
    // the holder chooses the other one and shares it (a new authorisation)
    await u.press(screen.getByTestId(`share-option-${second}`));
    await screen.findByText('Zyx Second Post', {}, SLOW);
    await u.press(screen.getByTestId('share-confirm'));
    await enterPin(u);
    await screen.findByTestId('share-shared', {}, SLOW);
    expect(world.posted).toHaveLength(1);
  });

  it('a credential that was NOT chosen is revoked: nothing changes for the holder', async () => {
    const { second } = await two();
    world.answers[RESPONSE_URI] = { text: '{}' };
    const u = user();
    await toConsent(u);
    await revoke(second);
    await waitFor(() => expect(screen.queryByTestId(`share-option-${second}`)).toBeNull());
    expect(notice()).toBeNull();
    expect(screen.getByText('Zyx First Post')).toBeOnTheScreen();
    expect(screen.getByTestId('share-confirm')).toBeEnabled();
    await u.press(screen.getByTestId('share-confirm'));
    await enterPin(u);
    await screen.findByTestId('share-shared', {}, SLOW);
    expect(sentValues()).toContain('Zyx First Post');
  });

  it('the optional claims turned on for the revoked credential are off again (summary and the next choice)', async () => {
    const { first, second } = await two();
    const u = user();
    await toConsent(u, OPTIONAL);
    await u.press(screen.getByTestId('share-toggle-designation'));
    expect(screen.getByTestId('share-summary')).toHaveTextContent(
      'You’re sharing 3 of 4 requested details',
    );
    await revoke(first);
    await screen.findByTestId('share-no-longer-employment-verification');
    expect(screen.getByTestId('share-summary')).toHaveTextContent(
      'You’re sharing 2 of 4 requested details',
    );
    await u.press(screen.getByTestId(`share-option-${second}`));
    await waitFor(() =>
      expect(screen.getByTestId('share-toggle-designation')).toHaveProp('accessibilityState', {
        checked: false,
        disabled: false,
      }),
    );
    expect(screen.queryByText('Zyx Second Post')).toBeNull();
  });

  it('Sinhala: the notice in Sinhala', async () => {
    const { first } = await two();
    const u = user();
    await toConsent(u);
    await act(async () => void (await i18n.changeLanguage('si')));
    await revoke(first);
    expect(await screen.findByTestId('share-no-longer-employment-verification')).toHaveTextContent(
      si.share.noLongerValid,
    );
  });

  it('a render error in the request flow: "Something went wrong", nothing shared, a way back to the scanner', async () => {
    await stored();
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const sent = declines();
    jest.spyOn(purpose, 'purposeKey').mockImplementation(() => {
      throw new Error('render failure');
    });
    const u = user();
    await scan();
    expect(await screen.findByTestId('request-crashed', {}, SLOW)).toBeOnTheScreen();
    expect(screen.getByText(en.request.crashTitle)).toBeOnTheScreen();
    expect(screen.getByText(en.request.crashMessage)).toBeOnTheScreen();
    expect(shown()).not.toContain('render failure');
    await u.press(screen.getByText(en.scan.again));
    expect(await screen.findByTestId('scan-screen')).toBeOnTheScreen();
    expect(world.posted).toHaveLength(0);
    expect(sent).not.toHaveBeenCalled();
    expect(getPendingRequest()).toBeNull();
    consoleError.mockRestore();
  });
});

describe('the verifier’s outcome (Decision 049)', () => {
  async function shareWith(text: string, language?: 'si') {
    await stored();
    world.answers[RESPONSE_URI] = { text };
    const u = user();
    await ready();
    await u.press(screen.getByTestId('request-continue'));
    await screen.findByTestId('share-claims-employment-verification', {}, SLOW);
    if (language) await act(async () => void (await i18n.changeLanguage(language)));
    await u.press(screen.getByTestId('share-confirm'));
    await screen.findByTestId('pin-prompt');
    for (const digit of TEST_PIN) await u.press(screen.getByTestId(`pin-pad-key-${digit}`));
    return u;
  }

  it('accepted: "Accepted by <verifier>"; the History says so too', async () => {
    const u = await shareWith('{"univault_outcome":"accepted"}');
    expect(await screen.findByTestId('share-accepted', {}, SLOW)).toBeOnTheScreen();
    expect(screen.getByText(`Accepted by ${NAME}`)).toBeOnTheScreen();
    expect(
      screen.getByText(`Only the details you saw were shared, and ${NAME} accepted them.`),
    ).toBeOnTheScreen();
    await u.press(screen.getByTestId('tab-history'));
    const [entry] = await recorded();
    const row = within(await screen.findByTestId(`history-${entry!.id}`, {}, SLOW));
    expect(row.getByText(NAME)).toBeOnTheScreen();
    expect(row.getByText(en.history.badges.accepted)).toBeOnTheScreen();
  });

  it('rejected: "Not accepted by <verifier>" and whom to contact; no reason; History "Not accepted"', async () => {
    const u = await shareWith('{"univault_outcome":"rejected"}');
    expect(await screen.findByTestId('share-rejected', {}, SLOW)).toBeOnTheScreen();
    expect(screen.getByText(`Not accepted by ${NAME}`)).toBeOnTheScreen();
    expect(screen.getByText(en.share.rejectedMessage)).toBeOnTheScreen();
    expect(screen.queryByTestId('share-shared')).toBeNull();
    await u.press(screen.getByText(en.share.done));
    await u.press(screen.getByTestId('tab-history'));
    const [entry] = await recorded();
    const row = within(await screen.findByTestId(`history-${entry!.id}`, {}, SLOW));
    expect(row.getByText(en.history.badges.not_accepted)).toBeOnTheScreen();
    expect(row.getByText(NAME)).toBeOnTheScreen();
    expect((await vault.activity())[0]?.outcome).toBe('not_accepted');
  });

  it.each(['{}', '{"univault_outcome":"pending"}', 'not json'])(
    'no readable outcome (%s): "Shared with <verifier>" as before (delivered, outcome unknown)',
    async (text) => {
      await shareWith(text);
      expect(await screen.findByTestId('share-shared', {}, SLOW)).toBeOnTheScreen();
      expect(screen.getByText(`Shared with ${NAME}`)).toBeOnTheScreen();
    },
  );

  it('in Sinhala: both outcomes name the verifier by its Sinhala name', async () => {
    await shareWith('{"univault_outcome":"rejected"}', 'si');
    expect(await screen.findByTestId('share-rejected', {}, SLOW)).toBeOnTheScreen();
    expect(
      screen.getByText(si.share.rejectedTitle.replace('{{verifier}}', 'ලංකා ටැලන්ට් බ්‍රිජ්')),
    ).toBeOnTheScreen();
    expect(screen.getByText(si.share.rejectedMessage)).toBeOnTheScreen();
  });
});

// ---------------------------------------------------------------------------
describe('in memory only', () => {
  it('Back and another tab forget it', async () => {
    const u = user();
    await ready();
    await u.press(screen.getByTestId('stack-header-back'));
    expect(getPendingRequest()).toBeNull();
    await detect();
    await screen.findByTestId('request-verifier', {}, SLOW);
    await u.press(screen.getByTestId('tab-history'));
    expect(getPendingRequest()).toBeNull();
    await u.press(screen.getByTestId('tab-scan'));
    expect(await screen.findByTestId('request-none')).toBeOnTheScreen();
    await u.press(screen.getByRole('button', { name: en.scan.again }));
    expect(screen).toHavePathname(ROUTES.scan);
  });

  it('a lock forgets it: nothing is left behind the lock screen or after it', async () => {
    const u = user();
    await ready();
    await setAppState('background');
    await setAppState('active');
    expect(await screen.findByTestId('lock-screen')).toBeOnTheScreen();
    expect(getPendingRequest()).toBeNull();
    expect(shown()).not.toContain(NAME);
    await u.press(await screen.findByTestId('pin-prompt-cancel'));
    await u.press(screen.getByTestId('lock-unlock'));
    await screen.findByTestId('pin-prompt');
    for (const digit of TEST_PIN) await u.press(screen.getByTestId(`pin-pad-key-${digit}`));
    await waitFor(() => expect(screen.queryByTestId('lock-screen')).toBeNull(), SLOW);
    expect(screen.getByTestId('request-none')).toBeOnTheScreen();
  });

  it('a lock while it is being checked: the late answer is dropped', async () => {
    const finish = pendingAnswer();
    await scan();
    await setAppState('background');
    await setAppState('active');
    await screen.findByTestId('lock-screen');
    await finish();
    expect(getPendingRequest()).toBeNull();
  });

  it('a deep link without a request says so', async () => {
    await renderRouter(APP_DIR, { initialUrl: ROUTES.verificationRequest });
    expect(await screen.findByTestId('request-none')).toBeOnTheScreen();
    expect(world.asked).toEqual([]);
  });

  it('Decline without a request that was shown sends nothing', async () => {
    expect(await declineRequest()).toBe(false);
    startRequest({ clientId: CLIENT_ID, requestUri: REQUEST_URI }); // still being checked
    expect(await declineRequest()).toBe(false);
    expect(world.posted).toEqual([]);
  });

  it('a newer request replaces the older one; retry and clear without one do nothing', async () => {
    const seen: (string | null)[] = [];
    const stop = subscribePendingRequest(() => seen.push(getPendingRequest()?.phase ?? null));
    retryRequest();
    clearPendingRequest();
    expect(seen).toEqual([]);
    const target = { clientId: CLIENT_ID, requestUri: REQUEST_URI };
    startRequest(target);
    startRequest(target);
    await waitFor(() => expect(getPendingRequest()?.phase).toBe('ready'));
    stop();
    clearPendingRequest();
    expect(seen).toEqual(['checking', 'checking', 'ready']);
  });

  it('nonce, state and addresses are never in logs, routes, storage, vault files or on the screen', async () => {
    const logged: string[] = [];
    for (const level of ['log', 'info', 'debug', 'warn', 'error'] as const) {
      const original = console[level];
      jest.spyOn(console, level).mockImplementation((...args: unknown[]) => {
        logged.push(args.map(String).join(' '));
        if (level === 'warn' || level === 'error') original(...args); // keeps the guard working
      });
    }
    await stored();
    const app = await ready();
    const kept = JSON.stringify([
      logged,
      app.getPathnameWithParams(),
      screen.toJSON(),
      (AsyncStorage.setItem as jest.Mock).mock.calls,
      (AsyncStorage.multiSet as jest.Mock).mock.calls,
      [...secureStore.entries()],
      documentFiles(),
    ]);
    for (const secret of [NONCE, STATE, REQUEST_URI, 'H'.repeat(43), CLIENT_ID])
      expect(kept).not.toContain(secret);
  });
});

// ---------------------------------------------------------------------------
describe('choosing optional claims (Decision 047, mobile-wallet.md §31.1)', () => {
  // full_name, employee_id required; designation (in the credential) and work_location (not in it) optional
  const OPTIONAL = { payload: { dcql_query: optionalDcql() } };
  async function toConsent(u: ReturnType<typeof user>) {
    await ready(OPTIONAL);
    await u.press(screen.getByTestId('request-continue'));
    await screen.findByTestId('share-consent', {}, SLOW);
    await screen.findByTestId('share-claims-employment-verification', {}, SLOW);
  }
  async function enterPin(u: ReturnType<typeof user>) {
    await screen.findByTestId('pin-prompt');
    for (const digit of TEST_PIN) await u.press(screen.getByTestId(`pin-pad-key-${digit}`));
  }
  const toggle = (name: string) => screen.getByTestId(`share-toggle-${name}`);
  const summary = () => screen.getByTestId('share-summary');
  const disclosed = () => {
    const body = new URLSearchParams(world.posted.at(-1)!.body).get('vp_token')!;
    const [presentation] = (JSON.parse(body) as Record<string, string[]>)[
      'employment-verification'
    ]!;
    return decodeDisclosures(presentation!).disclosures.map(({ name }) => name);
  };

  it('the review screen marks them Optional; a credential without them still matches', async () => {
    await stored();
    await ready(OPTIONAL);
    expect(claimLabels()).toEqual([
      'Full name, Required',
      'Employee ID, Required',
      'Designation, Optional',
      'Work location, Optional',
    ]);
    expect(screen.getByTestId('request-continue')).toBeEnabled();
  });

  it('defaults: required ones locked with their values, optional ones OFF without a value, "Not in your credential"', async () => {
    await stored();
    const u = user();
    await toConsent(u);
    expect(screen.getAllByTestId(/^share-claim-/).map((row) => row.props.testID)).toEqual([
      'share-claim-full_name',
      'share-claim-employee_id',
      'share-claim-designation',
      'share-claim-work_location',
    ]);
    // required: the value, a lock and "Required", no switch; read as "required, will be shared"
    expect(screen.getByText(CLAIMS.full_name)).toBeOnTheScreen();
    expect(screen.getByTestId('share-required-full_name')).toHaveTextContent('Required');
    expect(screen.getByTestId('share-claim-full_name')).toHaveProp(
      'accessibilityLabel',
      `Full name, ${CLAIMS.full_name}. Required, will be shared.`,
    );
    expect(screen.queryByTestId('share-toggle-full_name')).toBeNull();
    // optional, in the credential: a switch, off, and no value until it is on
    expect(toggle('designation')).toHaveProp('accessibilityRole', 'switch');
    expect(toggle('designation')).toHaveProp('accessibilityLabel', 'Share Designation (optional)');
    expect(toggle('designation')).toHaveProp('accessibilityState', {
      checked: false,
      disabled: false,
    });
    expect(screen.queryByText(CLAIMS.designation)).toBeNull();
    expect(screen.getByTestId('share-off-designation')).toHaveTextContent(en.share.optionalOff);
    // optional, not in the credential: said so, and the switch cannot be turned on
    expect(screen.getByTestId('share-off-work_location')).toHaveTextContent(
      'Not in your credential',
    );
    expect(toggle('work_location')).toHaveProp('accessibilityState', {
      checked: false,
      disabled: true,
    });
    expect(screen.getByText(en.share.onlyThese)).toBeOnTheScreen();
    expect(summary()).toHaveTextContent('You’re sharing 2 of 4 requested details');
    expect(summary()).toHaveProp('accessibilityLiveRegion', 'polite');
  });

  it('turning one on shows its value and counts it; off again hides it; a disabled one stays off', async () => {
    await stored();
    const u = user();
    await toConsent(u);
    await u.press(toggle('designation'));
    expect(toggle('designation')).toHaveProp('accessibilityState', {
      checked: true,
      disabled: false,
    });
    expect(screen.getByTestId('share-value-designation')).toHaveTextContent(CLAIMS.designation);
    expect(summary()).toHaveTextContent('You’re sharing 3 of 4 requested details');
    await u.press(toggle('work_location'));
    expect(toggle('work_location')).toHaveProp('accessibilityState', {
      checked: false,
      disabled: true,
    });
    expect(summary()).toHaveTextContent('You’re sharing 3 of 4 requested details');
    await u.press(toggle('designation'));
    expect(screen.queryByText(CLAIMS.designation)).toBeNull();
    expect(summary()).toHaveTextContent('You’re sharing 2 of 4 requested details');
  });

  it('Share with the defaults: ONLY the required disclosures; the history names them', async () => {
    await stored();
    world.answers[RESPONSE_URI] = { text: '{}' };
    const u = user();
    await toConsent(u);
    await u.press(screen.getByTestId('share-confirm'));
    await enterPin(u);
    expect(await screen.findByTestId('share-shared', {}, SLOW)).toBeOnTheScreen();
    expect(disclosed()).toEqual(['full_name', 'employee_id']);
    vault.openVault();
    expect((await vault.activity())[0]!.sharedClaimNames).toEqual(['full_name', 'employee_id']);
    expect((await vault.activity())[0]!.withheldOptionalClaimNames).toEqual([
      'designation',
      'work_location',
    ]);
  });

  it('Share with the optional claim on: it is disclosed too, and named in the history', async () => {
    await stored();
    world.answers[RESPONSE_URI] = { text: '{}' };
    const u = user();
    await toConsent(u);
    await u.press(toggle('designation'));
    await u.press(screen.getByTestId('share-confirm'));
    await enterPin(u);
    expect(await screen.findByTestId('share-shared', {}, SLOW)).toBeOnTheScreen();
    expect(disclosed()).toEqual(['full_name', 'employee_id', 'designation']);
    vault.openVault();
    expect((await vault.activity())[0]!.sharedClaimNames).toEqual([
      'full_name',
      'employee_id',
      'designation',
    ]);
  });

  it('choosing another credential turns every optional claim off again', async () => {
    await stored({}, { claims: { ...CLAIMS, designation: 'Zyx First Post' } });
    const second = await stored({}, { claims: { ...CLAIMS, designation: 'Zyx Second Post' } });
    world.answers[RESPONSE_URI] = { text: '{}' };
    const u = user();
    await toConsent(u);
    await u.press(toggle('designation'));
    expect(summary()).toHaveTextContent('You’re sharing 3 of 4 requested details');
    await u.press(screen.getByTestId(`share-option-${second}`));
    await waitFor(() =>
      expect(toggle('designation')).toHaveProp('accessibilityState', {
        checked: false,
        disabled: false,
      }),
    );
    expect(screen.queryByText('Zyx Second Post')).toBeNull();
    expect(summary()).toHaveTextContent('You’re sharing 2 of 4 requested details');
    await u.press(screen.getByTestId('share-confirm'));
    await enterPin(u);
    await screen.findByTestId('share-shared', {}, SLOW);
    expect(disclosed()).toEqual(['full_name', 'employee_id']);
  });

  it('nothing leaves the phone before Share: turning claims on and off sends nothing; Decline is access_denied only', async () => {
    await stored();
    const u = user();
    await toConsent(u);
    const asked = world.asked.length;
    await u.press(toggle('designation'));
    await u.press(toggle('designation'));
    await u.press(toggle('designation'));
    expect(world.asked).toHaveLength(asked);
    expect(world.posted).toHaveLength(0);
    await u.press(screen.getByTestId('share-decline'));
    await waitFor(() => expect(world.posted).toHaveLength(1));
    expect(world.posted[0]!.body).toBe(`error=access_denied&state=${STATE}`);
  });

  it('in Sinhala', async () => {
    await stored();
    const u = user();
    await toConsent(u);
    await act(async () => void (await i18n.changeLanguage('si')));
    expect(screen.getByTestId('share-required-full_name')).toHaveTextContent(si.share.required);
    expect(screen.getByTestId('share-off-work_location')).toHaveTextContent(
      si.share.notInCredential,
    );
    expect(screen.getByTestId('share-off-designation')).toHaveTextContent(si.share.optionalOff);
    expect(screen.getByText(si.share.onlyThese)).toBeOnTheScreen();
    expect(summary()).toHaveTextContent('ඉල්ලූ විස්තර 4 න් 2 ක් ඔබ බෙදා ගනී');
    expect(toggle('designation')).toHaveProp('accessibilityLabel', expect.stringMatching(/[඀-෿]/));
  });
});
