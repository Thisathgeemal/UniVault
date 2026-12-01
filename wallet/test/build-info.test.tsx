/**
 * Build info: the commit read on the computer (build-info.ts, git), in the app config, on Settings → About and on the
 * clipboard. Nothing secret, "unknown" when something cannot be read.
 */
import { screen, userEvent } from '@testing-library/react-native';
import * as Clipboard from 'expo-clipboard';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import { execFileSync } from 'node:child_process';
import { Platform } from 'react-native';
import appConfig from '../app.config';
import AboutScreen from '../app/(tabs)/settings/about';
import { buildInfoText, getBuildInfo, systemVersion } from '../src/config/build-info';
import { i18n } from '../src/i18n';
import { en } from '../src/i18n/locales/en';
import { si } from '../src/i18n/locales/si';
import { renderWithProviders } from './render';
import { TEST_BUILD } from './test-build';

jest.mock('node:child_process', () => ({ execFileSync: jest.fn() }));
const git = execFileSync as jest.Mock;
const { readCommitInfo } = jest.requireActual<typeof import('../build-info')>('../build-info');

/** What git answers, by its first argument; an Error is a failing command. */
const answers = (values: Record<string, string | Error>) =>
  git.mockImplementation((_file: string, args: string[]) => {
    const value = values[args[0]!];
    if (value === undefined || value instanceof Error) throw value ?? new Error('unexpected');
    return `${value}\n`;
  });

const constants = Constants as unknown as Record<string, unknown>;
const platform = Platform as unknown as Record<string, unknown>;
const saved = {
  expoConfig: constants.expoConfig,
  executionEnvironment: constants.executionEnvironment,
};
const android = (values: object, version = 36) => {
  jest.replaceProperty(platform, 'OS', 'android');
  jest.spyOn(Platform, 'Version', 'get').mockReturnValue(version);
  jest.spyOn(Platform, 'constants', 'get').mockReturnValue(values as never);
};
afterEach(() => {
  Object.assign(constants, saved);
  jest.restoreAllMocks();
});

describe('the commit (on the computer)', () => {
  it('short hash and commit date, with fixed git commands', () => {
    answers({ 'rev-parse': '69f7d7b', show: '2026-12-01', status: '' });
    expect(readCommitInfo()).toEqual({ commit: '69f7d7b', committedAt: '2026-12-01' });
    expect(git.mock.calls.map(([file, args]) => [file, ...(args as string[])].join(' '))).toEqual([
      'git rev-parse --short HEAD',
      'git show --no-patch --format=%cs HEAD',
      'git status --porcelain --untracked-files=no',
    ]);
  });

  it('"-dirty" when the sources differ from the commit; not when that cannot be told', () => {
    answers({ 'rev-parse': '69f7d7b', show: '2026-12-01', status: ' M wallet/app.config.ts' });
    expect(readCommitInfo().commit).toBe('69f7d7b-dirty');
    answers({ 'rev-parse': '69f7d7b', show: '2026-12-01', status: new Error('timeout') });
    expect(readCommitInfo().commit).toBe('69f7d7b');
  });

  it.each<[string, Record<string, string | Error>]>([
    ['no git', {}],
    ['not a repository', { 'rev-parse': new Error('fatal: not a git repository') }],
    ['nothing said', { 'rev-parse': '' }],
    ['not a hash', { 'rev-parse': 'C:/Users/somebody' }],
  ])('%s: "unknown", and never an error', (_why, values) => {
    answers(values);
    expect(readCommitInfo()).toEqual({ commit: 'unknown', committedAt: 'unknown' });
  });

  it.each<[string, string | Error]>([
    ['no date', new Error('x')],
    ['not a date', 'yesterday'],
  ])('%s: the hash alone', (_why, show) => {
    answers({ 'rev-parse': '69f7d7b', show, status: '' });
    expect(readCommitInfo()).toEqual({ commit: '69f7d7b', committedAt: 'unknown' });
  });

  it('the app config carries exactly that, as extra.build', () => {
    expect(appConfig({ config: {} } as never).extra).toEqual({ build: TEST_BUILD });
  });
});

describe('where it runs', () => {
  const reactNativeVersion = { major: 0, minor: 88, patch: 1, prerelease: null };

  it('Android: release and API level; unknown release', () => {
    android({ Release: '16', reactNativeVersion });
    expect(systemVersion()).toBe('Android 16 (API 36)');
    expect(getBuildInfo().reactNative).toBe('0.88.1');
    android({ reactNativeVersion });
    expect(systemVersion()).toBe('Android unknown (API 36)');
  });

  it('iOS', () => {
    jest.replaceProperty(platform, 'OS', 'ios');
    jest.spyOn(Platform as { Version: unknown }, 'Version', 'get').mockReturnValue('26.1');
    expect(systemVersion()).toBe('iOS 26.1');
  });

  it('Expo Go or a standalone app; development or production mode', () => {
    constants.executionEnvironment = ExecutionEnvironment.StoreClient;
    expect(getBuildInfo()).toMatchObject({ environment: 'expoGo', mode: 'development' });
    for (const own of [ExecutionEnvironment.Bare, ExecutionEnvironment.Standalone]) {
      constants.executionEnvironment = own;
      expect(getBuildInfo().environment).toBe('standalone');
    }
    const dev = globalThis as { __DEV__?: boolean };
    dev.__DEV__ = false;
    try {
      expect(getBuildInfo().mode).toBe('production');
    } finally {
      dev.__DEV__ = true;
    }
  });

  it.each([null, {}, { extra: {} }, { extra: { build: {} } }, { extra: { build: { commit: 7 } } }])(
    'a config without the commit (%j): unknown',
    (expoConfig) => {
      constants.expoConfig = expoConfig;
      expect(getBuildInfo()).toMatchObject({ commit: 'unknown', committedAt: 'unknown' });
    },
  );
});

describe('Settings → About', () => {
  const label = (testID: string) => screen.getByTestId(testID).props.accessibilityLabel as string;

  it('shows every value', async () => {
    constants.executionEnvironment = ExecutionEnvironment.StoreClient;
    await renderWithProviders(<AboutScreen />);
    const info = getBuildInfo();
    expect(label('app-version')).toBe(`${en.about.appVersion}, 0.1.0`);
    expect(label('commit')).toBe(`${en.about.commit}, ${TEST_BUILD.commit}`);
    expect(label('commit-date')).toBe(`${en.about.commitDate}, ${TEST_BUILD.committedAt}`);
    expect(label('sdk-version')).toBe(`${en.about.sdkVersion}, 58.0.0`);
    expect(label('react-native-version')).toBe(`${en.about.reactNative}, ${info.reactNative}`);
    expect(label('system-version')).toBe(`${en.about.system}, ${info.system}`);
    expect(label('environment')).toBe(`${en.about.runsIn}, Expo Go`);
    expect(label('mode')).toBe(`${en.about.mode}, ${en.about.modes.development}`);
  });

  it('Copy build info: the plain text, seven lines, nothing else; the clipboard is not read', async () => {
    const user = userEvent.setup();
    await renderWithProviders(<AboutScreen />);
    expect(Clipboard.setStringAsync).not.toHaveBeenCalled(); // only on a tap
    await user.press(screen.getByRole('button', { name: en.about.copy }));
    expect(await screen.findByText(en.about.copied)).toBeOnTheScreen();
    const copied = (Clipboard.setStringAsync as jest.Mock).mock.calls.map(([text]) => text);
    expect(copied).toEqual([buildInfoText(getBuildInfo())]);
    expect((copied[0] as string).split('\n').map((line) => line.split(/[: ]/)[0])).toEqual([
      'UniVault',
      'Commit',
      'Expo',
      'React',
      'System',
      'Runs',
      'Mode',
    ]);
    expect(copied[0]).not.toMatch(/https?:|\d+\.\d+\.\d+\.\d+|univault\.|key|pin|secret|token/i);
    expect(Clipboard.getStringAsync).not.toHaveBeenCalled();
  });

  it('a clipboard that does not work: said so', async () => {
    (Clipboard.setStringAsync as jest.Mock).mockRejectedValueOnce(new Error('denied'));
    const user = userEvent.setup();
    await renderWithProviders(<AboutScreen />);
    await user.press(screen.getByTestId('copy-build-info'));
    expect(await screen.findByText(en.about.copyFailed)).toBeOnTheScreen();
  });

  it('Sinhala screen, English text for the report', async () => {
    await i18n.changeLanguage('si');
    const user = userEvent.setup();
    await renderWithProviders(<AboutScreen />);
    expect(label('commit')).toBe(`${si.about.commit}, ${TEST_BUILD.commit}`);
    await user.press(screen.getByRole('button', { name: si.about.copy }));
    expect(await screen.findByText(si.about.copied)).toBeOnTheScreen();
    expect(Clipboard.setStringAsync).toHaveBeenCalledWith(
      expect.stringMatching(/^UniVault wallet 0\.1\.0\nCommit: /),
    );
  });

  it('the standalone app says so', () => {
    const info = { ...getBuildInfo(), environment: 'standalone' as const, commit: 'abc1234-dirty' };
    expect(buildInfoText(info)).toContain('\nRuns in: standalone app\n');
    expect(buildInfoText(info)).toContain(`\nCommit: abc1234-dirty (${TEST_BUILD.committedAt})\n`);
  });
});
