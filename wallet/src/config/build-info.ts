/**
 * What this build is and where it runs, for Settings → About and device test reports. Public facts only: nothing about
 * the holder, the wallet's content, its keys, the API address or the phone's name.
 */
import Constants, { ExecutionEnvironment } from 'expo-constants';
import { Platform } from 'react-native';
import { getAppInfo } from './app-info';

export interface BuildInfo {
  appVersion: string;
  /** Short hash, "-dirty" when the sources differed from it; "unknown" without git. */
  commit: string;
  committedAt: string;
  sdkVersion: string;
  reactNative: string;
  /** "Android 16 (API 36)", "iOS 26.1". */
  system: string;
  environment: 'expoGo' | 'standalone';
  /** Metro's mode: in production mode Diagnostics is missing and screenshots are blocked. */
  mode: 'development' | 'production';
}

const text = (value: unknown): string =>
  typeof value === 'string' && value.length > 0 ? value : 'unknown';

export function reactNativeVersion(): string {
  const { major, minor, patch } = Platform.constants.reactNativeVersion;
  return `${major}.${minor}.${patch}`;
}

export function systemVersion(): string {
  if (Platform.OS !== 'android') return `iOS ${String(Platform.Version)}`;
  const { Release } = Platform.constants as unknown as { Release?: unknown };
  return `Android ${text(Release)} (API ${Platform.Version})`;
}

export function getBuildInfo(): BuildInfo {
  const { appVersion, sdkVersion } = getAppInfo();
  const build = (Constants.expoConfig?.extra as { build?: Record<string, unknown> } | undefined)
    ?.build;
  return {
    appVersion,
    commit: text(build?.commit),
    committedAt: text(build?.committedAt),
    sdkVersion,
    reactNative: reactNativeVersion(),
    system: systemVersion(),
    environment:
      Constants.executionEnvironment === ExecutionEnvironment.StoreClient ? 'expoGo' : 'standalone',
    mode: __DEV__ ? 'development' : 'production',
  };
}

/** The plain text of "Copy build info". English in every language: it goes into the test report. */
export function buildInfoText(info: BuildInfo): string {
  return [
    `UniVault wallet ${info.appVersion}`,
    `Commit: ${info.commit} (${info.committedAt})`,
    `Expo SDK: ${info.sdkVersion}`,
    `React Native: ${info.reactNative}`,
    `System: ${info.system}`,
    `Runs in: ${info.environment === 'expoGo' ? 'Expo Go' : 'standalone app'}`,
    `Mode: ${info.mode}`,
  ].join('\n');
}
