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
import { AppState, type AppStateStatus } from 'react-native';
import * as appInfo from '../src/config/app-info';
import { i18n } from '../src/i18n';
import { en } from '../src/i18n/locales/en';
import { si } from '../src/i18n/locales/si';
import { ROUTES } from '../src/navigation/routes';
import { getPublicJwk } from '../src/security/keys';
import type { NewVaultRecord, StatusCache } from '../src/vault/record';
import * as vault from '../src/vault/vault';
import * as verificationRequest from '../src/verifier/verification-request';
import { VaultRecordUnreadable } from '../src/vault/errors';
import {
  clearPendingRequest,
  declineRequest,
  getPendingRequest,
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
import { secureStore, TEST_PIN } from './setup-state';
import { documentFiles, newRecord, readRaw, STATUS, writeRaw } from './vault-helpers';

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
  clearPendingRequest();
  globalThis.fetch = realFetch;
  delete process.env.EXPO_PUBLIC_API_BASE_URL;
  jest.restoreAllMocks();
  await i18n.changeLanguage('en');
});

const user = () => userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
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
    expect(await screen.findByText(en.share.authReason)).toBeOnTheScreen();
    await u.press(screen.getByTestId('pin-prompt-cancel'));
    await waitFor(() => expect(screen.queryByTestId('pin-prompt')).toBeNull());
    expect(screen.getByTestId('share-consent')).toBeOnTheScreen();
    expect(world.posted).toHaveLength(0);
    expect(getPendingRequest()?.phase).toBe('ready');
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
    const [entry] = await vault.shares();
    expect(entry).toMatchObject({
      verifierName: NAME,
      credentialTypes: ['EmploymentCredential'],
      claimNames: ['full_name', 'employee_id', 'designation'],
      result: 'shared',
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
