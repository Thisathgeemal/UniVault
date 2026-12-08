/**
 * The NFR-07 performance log (src/perf/perf-log.ts, Decision 067): off by default, durations only, at most 200 entries,
 * cold = the first verification since JavaScript started; a real share through sharePendingRequest() records P3 and P4 and
 * nothing of the request; Diagnostics turns it on, exports it through the share sheet and clears it.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { screen, userEvent, waitFor } from '@testing-library/react-native';
import { Share } from 'react-native';
import DiagnosticsScreen from '../app/(tabs)/settings/diagnostics';
import * as appInfo from '../src/config/app-info';
import { en } from '../src/i18n/locales/en';
import { PREFERENCE_KEYS } from '../src/lib/preferences';
import {
  clearPerfLog,
  isPerfRun,
  loadPerfLog,
  loadPerfLogEnabled,
  parsePerfLog,
  perfAbandon,
  PERF_LOG_MAX_RUNS,
  perfFinish,
  perfLogExport,
  perfMark,
  perfStart,
  resetPerfLogForTests,
  savePerfLogEnabled,
  toPerfRun,
  type PerfRun,
} from '../src/perf/perf-log';
import { mintAuthProof } from '../src/security/auth-proof';
import { getPublicJwk } from '../src/security/keys';
import * as vault from '../src/vault/vault';
import { parseRequestLink } from '../src/verifier/parse-request';
import {
  clearPendingRequest,
  declineRequest,
  getPendingRequest,
  sharePendingRequest,
  startRequest,
} from '../src/verifier/pending-request';
import { issueSdJwt } from './receive-helpers';
import { renderWithProviders } from './render';
import {
  CLIENT_ID,
  link,
  NONCE,
  PLATFORM,
  RequestWorld,
  RESPONSE_URI,
  STATE,
} from './request-helpers';
import { newRecord } from './vault-helpers';

const DETAILS = {
  outcome: 'accepted' as const,
  templateId: 'employment-verification',
  templateVersion: 1,
  credentialType: 'EmploymentCredential',
};
const getItem = AsyncStorage.getItem as jest.Mock;
const setItem = AsyncStorage.setItem as jest.Mock;
const realFetch = globalThis.fetch;

/** performance.now() answers these values in turn (then keeps the last). */
function clock(...values: number[]) {
  let i = 0;
  return jest
    .spyOn(performance, 'now')
    .mockImplementation(() => values[Math.min(i++, values.length - 1)]!);
}

/** A complete measurement: start 0, review 400, Share 2400, authorised 3400, build 3410–3460, POST 3470–3590. */
function measure() {
  clock(0, 400, 2400, 3400, 3410, 3460, 3470, 3590);
  perfStart();
  perfMark('ready');
  perfMark('shareTapped');
  perfMark('authorised');
  perfMark('buildStart');
  perfMark('buildEnd');
  perfMark('postStart');
  perfMark('postEnd');
}

const entry = (overrides: Partial<PerfRun> = {}): PerfRun => ({
  v: 1,
  runId: '0123456789abcdef',
  at: '2026-12-08T10:00:00.000Z',
  templateId: 'employment-verification',
  templateVersion: 1,
  credentialType: 'EmploymentCredential',
  outcome: 'accepted',
  p1Ms: 400,
  readingMs: 2000,
  p2Ms: 1000,
  p3Ms: 50,
  p4Ms: 120,
  cold: true,
  appVersion: '0.1.0',
  platform: 'ios',
  ...overrides,
});

beforeEach(() => {
  resetPerfLogForTests();
});
afterEach(() => {
  clearPendingRequest();
  globalThis.fetch = realFetch;
  delete process.env.EXPO_PUBLIC_API_BASE_URL;
  jest.restoreAllMocks();
  vault.closeVault();
});

describe('measuring (memory) and the log (AsyncStorage)', () => {
  it('off by default: a whole measurement writes nothing', async () => {
    measure();
    await perfFinish(DETAILS);
    expect(await loadPerfLogEnabled()).toBe(false);
    expect(setItem).not.toHaveBeenCalled();
    expect(await loadPerfLog()).toEqual([]);
  });

  it('on: one entry with P1–P4 and the reading time; the first run is cold, the next warm', async () => {
    expect(await savePerfLogEnabled(true)).toBe(true);
    expect(await AsyncStorage.getItem(PREFERENCE_KEYS.perfLogEnabled)).toBe('true');
    measure();
    await perfFinish(DETAILS);
    clock(1000, 1300, 1400, 1500, 1500, 1540, 1550, 1650);
    perfStart();
    perfMark('ready');
    perfMark('shareTapped');
    perfMark('authorised');
    perfMark('buildStart');
    perfMark('buildEnd');
    perfMark('postStart');
    perfMark('postEnd');
    await perfFinish({ ...DETAILS, outcome: 'rejected' });

    const [first, second] = await loadPerfLog();
    expect(first).toMatchObject({
      v: 1,
      templateId: 'employment-verification',
      templateVersion: 1,
      credentialType: 'EmploymentCredential',
      outcome: 'accepted',
      p1Ms: 400,
      readingMs: 2000,
      p2Ms: 1000,
      p3Ms: 50,
      p4Ms: 120,
      cold: true,
      appVersion: '0.1.0',
    });
    expect(first!.runId).toMatch(/^[0-9a-f]{16}$/);
    expect(second).toMatchObject({ outcome: 'rejected', cold: false, p1Ms: 300, p4Ms: 100 });
    expect(second!.runId).not.toBe(first!.runId);
  });

  it('marks: ready keeps its first time, Share tapped again restarts P2; missing marks are null', async () => {
    await savePerfLogEnabled(true);
    clock(0, 100, 1000, 1500, 1800);
    perfStart(); // 0
    perfMark('ready'); // 100
    perfMark('ready'); // drawn again (a returned share): ignored, the clock is not even read
    perfMark('shareTapped'); // 1000
    perfMark('shareTapped'); // 1500: tapped again after a cancel
    perfMark('authorised'); // 1800
    await perfFinish({ ...DETAILS, outcome: 'not-sent' });
    expect((await loadPerfLog())[0]).toMatchObject({
      p1Ms: 100,
      readingMs: 1400,
      p2Ms: 300,
      p3Ms: null,
      p4Ms: null,
    });
  });

  it('nothing to finish (never started, declined, or finished already): nothing written', async () => {
    await savePerfLogEnabled(true);
    perfMark('ready'); // no measurement running: ignored
    await perfFinish(DETAILS);
    perfStart();
    perfAbandon();
    await perfFinish(DETAILS);
    expect(await loadPerfLog()).toEqual([]);
  });

  it(`keeps the newest ${PERF_LOG_MAX_RUNS} entries`, async () => {
    await savePerfLogEnabled(true);
    const full = Array.from({ length: PERF_LOG_MAX_RUNS }, (_, i) =>
      entry({ runId: i.toString(16).padStart(16, '0') }),
    );
    await AsyncStorage.setItem(PREFERENCE_KEYS.perfLog, JSON.stringify(full));
    measure();
    await perfFinish(DETAILS);
    const runs = await loadPerfLog();
    expect(runs).toHaveLength(PERF_LOG_MAX_RUNS);
    expect(runs[0]!.runId).toBe('0000000000000001'); // the oldest dropped
    expect(runs.at(-1)!.p3Ms).toBe(50);
  });

  it('storage failures lose an entry or a change, never throw', async () => {
    await savePerfLogEnabled(true);
    measure();
    setItem.mockRejectedValueOnce(new Error('disk full'));
    await expect(perfFinish(DETAILS)).resolves.toBeUndefined();
    expect(await loadPerfLog()).toEqual([]);

    getItem.mockRejectedValueOnce(new Error('gone'));
    expect(await loadPerfLog()).toEqual([]);
    (AsyncStorage.removeItem as jest.Mock).mockRejectedValueOnce(new Error('disk full'));
    expect(await savePerfLogEnabled(false)).toBe(false);
    expect(await loadPerfLogEnabled()).toBe(true); // stays as it was
    (AsyncStorage.removeItem as jest.Mock).mockRejectedValueOnce(new Error('disk full'));
    expect(await clearPerfLog()).toBe(false);
    resetPerfLogForTests();
    getItem.mockRejectedValueOnce(new Error('gone'));
    expect(await loadPerfLogEnabled()).toBe(false);
  });

  it('turned off: the switch is removed, later shares write nothing; clear deletes the entries', async () => {
    await savePerfLogEnabled(true);
    measure();
    await perfFinish(DETAILS);
    expect(await savePerfLogEnabled(false)).toBe(true);
    expect(await AsyncStorage.getItem(PREFERENCE_KEYS.perfLogEnabled)).toBeNull();
    measure();
    await perfFinish(DETAILS);
    expect(await loadPerfLog()).toHaveLength(1);
    expect(await clearPerfLog()).toBe(true);
    expect(await AsyncStorage.getItem(PREFERENCE_KEYS.perfLog)).toBeNull();
  });
});

describe('an entry holds the allowed fields only', () => {
  it('toPerfRun(): a template id, credential type or version that is not of the expected form is left out', () => {
    jest.spyOn(appInfo, 'getAppInfo').mockReturnValue({
      ...appInfo.getAppInfo(),
      appVersion: 'dev build',
    });
    const run = toPerfRun(
      { started: 0, cold: false, marks: { ready: 10, buildStart: 20, buildEnd: 15 } },
      {
        outcome: 'unknown',
        templateId: 'https://verifier.example/x',
        templateVersion: 1.5,
        credentialType: 'urn:not a type',
      },
      new Date('2026-12-08T10:00:00Z'),
      'abcdefabcdefabcd',
    );
    expect(run).toMatchObject({
      templateId: null,
      templateVersion: null,
      credentialType: null,
      p1Ms: 10,
      p3Ms: null, // the clock went backwards
      appVersion: '0.0.0',
    });
    expect(isPerfRun(run)).toBe(true);
  });

  it('parsePerfLog(): refuses any other field, a wrong value, too many entries or text that is no log', () => {
    expect(parsePerfLog(JSON.stringify([entry()]))).toEqual([entry()]);
    expect(parsePerfLog('[]')).toEqual([]);
    for (const bad of [
      { ...entry(), nonce: NONCE },
      { ...entry(), state: STATE },
      { ...entry(), responseUri: RESPONSE_URI },
      { ...entry(), clientId: CLIENT_ID },
      { ...entry(), claims: ['full_name'] },
      entry({ runId: 'not-hex' }),
      entry({ at: 'yesterday' }),
      entry({ templateId: 'Employment Verification' }),
      entry({ templateVersion: '1' as unknown as number }),
      entry({ credentialType: 'urn:x' }),
      entry({ outcome: 'great' as PerfRun['outcome'] }),
      entry({ p1Ms: -1 }),
      entry({ p3Ms: 1.5 }),
      entry({ cold: 'yes' as unknown as boolean }),
      entry({ appVersion: 'v1' }),
      entry({ platform: 'Android 15; Pixel 8' }),
      entry({ v: 2 as 1 }),
      { ...entry(), p4Ms: undefined },
      null,
      [entry()],
    ])
      expect([bad, parsePerfLog(JSON.stringify([bad]))]).toEqual([bad, null]);
    expect(parsePerfLog(JSON.stringify(Array(PERF_LOG_MAX_RUNS + 1).fill(entry())))).toBeNull();
    expect(parsePerfLog('{"runs":[]}')).toBeNull();
    expect(parsePerfLog('not json')).toBeNull();
  });

  it('an unreadable stored log reads as empty (and is replaced by the next entry)', async () => {
    await AsyncStorage.setItem(PREFERENCE_KEYS.perfLog, '[{"nonce":"x"}]');
    expect(await loadPerfLog()).toEqual([]);
  });

  it('the export: a versioned document of the entries', () => {
    expect(JSON.parse(perfLogExport([entry()]))).toEqual({
      kind: 'univault-nfr07-phone',
      version: 1,
      runs: [entry()],
    });
  });
});

describe('a real share (sharePendingRequest) with the log on', () => {
  async function readyRequest() {
    process.env.EXPO_PUBLIC_API_BASE_URL = `${PLATFORM}/api/v1`;
    const world = new RequestWorld();
    globalThis.fetch = world.fetch;
    jest.spyOn(appInfo, 'privateHttpOffersAllowed').mockReturnValue(true);
    const parsed = parseRequestLink(link(), { allowPrivateHttp: true });
    if (!parsed.ok) throw new Error(parsed.reason);
    startRequest(parsed.link);
    for (let i = 0; i < 200 && getPendingRequest()?.phase !== 'ready'; i += 1)
      await new Promise((resolve) => setTimeout(resolve, 10));
    expect(getPendingRequest()?.phase).toBe('ready');
    return world;
  }
  async function storedCredential() {
    vault.openVault();
    const record = await newRecord({ credentialType: 'EmploymentCredential' });
    const sdJwt = issueSdJwt(await getPublicJwk(record.holderKid), {
      claims: { full_name: 'Zyx Perf Person', employee_id: 'ZX-1', designation: 'Clerk' },
    });
    return vault.put({ ...record, sdJwt });
  }

  it('records the template, the type, the outcome, P3 and P4; nothing of the request or the credential', async () => {
    await savePerfLogEnabled(true);
    const id = await storedCredential();
    const world = await readyRequest();
    world.answers[RESPONSE_URI] = { text: '{"univault_outcome":"accepted"}' };
    perfMark('ready');
    const summary = await sharePendingRequest(
      mintAuthProof({ nonce: NONCE, signatures: 1, now: Date.now() }),
      [{ queryId: 'employment-verification', credentialId: id }],
    );
    expect(summary).toMatchObject({ outcome: 'accepted' });
    await waitFor(async () => expect(await loadPerfLog()).toHaveLength(1));
    const [run] = await loadPerfLog();
    expect(run).toMatchObject({
      templateId: 'employment-verification',
      templateVersion: 1,
      credentialType: 'EmploymentCredential',
      outcome: 'accepted',
      cold: true,
    });
    expect(run!.p1Ms).toBeGreaterThanOrEqual(0);
    expect(run!.p3Ms).toBeGreaterThanOrEqual(0);
    expect(run!.p4Ms).toBeGreaterThanOrEqual(0);
    const stored = (await AsyncStorage.getItem(PREFERENCE_KEYS.perfLog))!;
    for (const secret of [
      NONCE,
      STATE,
      RESPONSE_URI,
      CLIENT_ID,
      id,
      'Zyx Perf Person',
      'full_name',
      PLATFORM,
      'Lanka Talent Bridge',
    ])
      expect([secret, stored.includes(secret)]).toEqual([secret, false]);
  });

  it('offline: not-sent without P4; a decline records nothing', async () => {
    await savePerfLogEnabled(true);
    const id = await storedCredential();
    await readyRequest();
    await sharePendingRequest(
      mintAuthProof({ nonce: NONCE, signatures: 1, now: Date.now() }),
      [{ queryId: 'employment-verification', credentialId: id }],
      { offline: true },
    );
    await waitFor(async () => expect(await loadPerfLog()).toHaveLength(1));
    expect((await loadPerfLog())[0]).toMatchObject({ outcome: 'not-sent', p4Ms: null });

    const world = await readyRequest();
    world.answers[RESPONSE_URI] = { text: '{}' };
    await declineRequest();
    await perfFinish(DETAILS); // nothing left to finish
    expect(await loadPerfLog()).toHaveLength(1);
  });
});

describe('Diagnostics → Performance log', () => {
  it('off at first; on records the switch; Export shares the JSON; Clear asks, then deletes', async () => {
    const user = userEvent.setup();
    const shared = jest
      .spyOn(Share, 'share')
      .mockResolvedValue({ action: 'sharedAction', activityType: undefined });
    await renderWithProviders(<DiagnosticsScreen />);
    const toggle = await screen.findByTestId('perf-log-switch');
    await waitFor(() => expect(toggle).toBeEnabled());
    expect(toggle).not.toBeChecked();
    expect(screen.getByTestId('perf-log-count')).toHaveTextContent('0 runs recorded (0 cold)');
    expect(screen.getByTestId('perf-log-export')).toBeDisabled();

    await user.press(toggle);
    await waitFor(() => expect(screen.getByTestId('perf-log-switch')).toBeChecked());
    expect(await AsyncStorage.getItem(PREFERENCE_KEYS.perfLogEnabled)).toBe('true');
    expect(shared).not.toHaveBeenCalled();
  });

  it('with entries: count, the latest figures, Export through the share sheet, Clear after confirming', async () => {
    const user = userEvent.setup();
    await AsyncStorage.setItem(
      PREFERENCE_KEYS.perfLog,
      JSON.stringify([entry(), entry({ runId: 'fedcba9876543210', cold: false, p4Ms: null })]),
    );
    const shared = jest
      .spyOn(Share, 'share')
      .mockResolvedValue({ action: 'sharedAction', activityType: undefined });
    await renderWithProviders(<DiagnosticsScreen />);
    expect(await screen.findByTestId('perf-log-count')).toHaveTextContent(
      '2 runs recorded (1 cold)',
    );
    expect(screen.getByTestId('perf-log-latest')).toHaveTextContent(
      'Latest (ms): P1 400 · P2 1000 · P3 50 · P4 –',
    );

    await user.press(screen.getByTestId('perf-log-export'));
    expect(shared).toHaveBeenCalledTimes(1);
    const message = shared.mock.calls[0]![0] as { message: string };
    expect(JSON.parse(message.message).runs).toHaveLength(2);

    await user.press(screen.getByTestId('perf-log-clear'));
    expect(await screen.findByText(en.diagnostics.perfClearTitle)).toBeOnTheScreen();
    await user.press(screen.getByTestId('perf-log-clear-dialog-confirm'));
    expect(await screen.findByText(en.diagnostics.perfCleared)).toBeOnTheScreen();
    expect(screen.getByTestId('perf-log-count')).toHaveTextContent('0 runs recorded (0 cold)');
    expect(await AsyncStorage.getItem(PREFERENCE_KEYS.perfLog)).toBeNull();
  });

  it('a failed export says so', async () => {
    const user = userEvent.setup();
    await AsyncStorage.setItem(PREFERENCE_KEYS.perfLog, JSON.stringify([entry()]));
    jest.spyOn(Share, 'share').mockRejectedValue(new Error('no share sheet'));
    await renderWithProviders(<DiagnosticsScreen />);
    await user.press(await screen.findByTestId('perf-log-export'));
    expect(await screen.findByText(en.diagnostics.perfExportFailed)).toBeOnTheScreen();
  });

  it('a switch that could not be saved says so and stays off', async () => {
    const user = userEvent.setup();
    await renderWithProviders(<DiagnosticsScreen />);
    const toggle = await screen.findByTestId('perf-log-switch');
    await waitFor(() => expect(toggle).toBeEnabled());
    setItem.mockRejectedValueOnce(new Error('disk full'));
    await user.press(toggle);
    expect(await screen.findByText(en.diagnostics.perfNotSaved)).toBeOnTheScreen();
    expect(screen.getByTestId('perf-log-switch')).not.toBeChecked();
  });
});
