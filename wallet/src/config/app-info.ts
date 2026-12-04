import Constants, { ExecutionEnvironment } from 'expo-constants';
import { Platform } from 'react-native';

/** Facts about this build and device for Settings and Diagnostics (no personal data). */
export interface AppInfo {
  appVersion: string;
  sdkVersion: string;
  platform: string;
  hermes: boolean;
}

export function getAppInfo(): AppInfo {
  const config = Constants.expoConfig;
  return {
    appVersion: config?.version ?? '0.0.0',
    sdkVersion: config?.sdkVersion ?? 'unknown',
    platform: `${Platform.OS} ${String(Platform.Version)}`,
    hermes: typeof (globalThis as { HermesInternal?: unknown }).HermesInternal === 'object',
  };
}

/** The header a verifier's backend reads for its verification events (Decision 063, mobile-wallet.md). */
export const WALLET_HEADER = 'UniVault-Wallet';
const WALLET_VERSION = /^\d{1,3}\.\d{1,3}\.\d{1,3}$/;

/**
 * `UniVault-Wallet: <android|ios>/<x.y.z>`: the platform and the app version, NOTHING else (no device model, OS version,
 * installation id or anything personal). Sent only with the request_uri fetch and the response POST of a verification.
 * Any other platform is `unknown`; a version that is not x.y.z is sent as 0.0.0.
 */
export function walletHeader(): Record<string, string> {
  const platform = Platform.OS === 'android' || Platform.OS === 'ios' ? Platform.OS : 'unknown';
  const version = Constants.expoConfig?.version ?? '';
  return { [WALLET_HEADER]: `${platform}/${WALLET_VERSION.test(version) ? version : '0.0.0'}` };
}

/**
 * Diagnostics exist in development builds only. `__DEV__` is false in release builds, and
 * Metro removes the code behind it there.
 */
export const diagnosticsEnabled = (): boolean => __DEV__;

/**
 * The crypto benchmark screen: a build-time switch, also for production mode (docs/testing/mobile-crypto-performance.md).
 * Without it metro.config.js leaves the screen's code out of the bundle. Never set it for a release.
 */
export const cryptoBenchmarkEnabled = (): boolean =>
  process.env.EXPO_PUBLIC_CRYPTO_BENCHMARK === 'true';

/** The UI Kit screen (every component and state) exists in development builds only. */
export const uiKitEnabled = (): boolean => __DEV__;

/**
 * Synthetic sample history entries (src/fixtures/sample-data.ts) are shown in development builds
 * only, until the wallet records real ones. The Credentials tab shows the vault.
 */
export const sampleDataEnabled = (): boolean => __DEV__;

/**
 * Screenshots and screen recording are blocked on the PIN screens in RELEASE builds only
 * (src/security/screen-capture.ts), so development screenshots for the evidence still work.
 */
export const screenCaptureBlockingEnabled = (): boolean => !__DEV__;

/**
 * Credential offers from http addresses on a private network (the developer's PC) are accepted in
 * development builds only (src/offers/parse-offer.ts). Release builds: https only.
 */
export const privateHttpOffersAllowed = (): boolean => __DEV__;

/**
 * The wallet asks issuers for statuses by itself while it is open (src/status/StatusSync.tsx): always. Tests of
 * other features switch it off, so that they run without any network (test/setup.ts).
 */
export const statusSyncEnabled = (): boolean => true;

/**
 * "Details" under a refused verification request: the code of the check that failed (development builds only; no
 * address, key or value). Callers write `__DEV__ && requestDetailsEnabled()` inline so Metro drops it from releases.
 */
export const requestDetailsEnabled = (): boolean => __DEV__;

/** Diagnostics → "Reset onboarding" (development builds only). */
export const onboardingResetEnabled = (): boolean => __DEV__;

/**
 * True inside Expo Go (the store client). iOS Expo Go cannot use secure-store items that need
 * biometric authentication (its Info.plist has no NSFaceIDUsageDescription), so biometric unlock
 * is reported unsupported there (src/security/biometrics.ts).
 */
export const isExpoGo = (): boolean =>
  Constants.executionEnvironment === ExecutionEnvironment.StoreClient;

/**
 * The app lock starts locked on every app start once setup is complete (src/security/app-lock.tsx).
 * Always true in the app; test/setup.ts turns it off for the tests of other features (the app
 * lock tests turn it back on).
 */
export const lockOnAppStart = (): boolean => true;
