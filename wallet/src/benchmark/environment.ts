/**
 * What was measured on: device, system and software, from what the platform says about itself. Never the phone's name
 * (its owner chose it). English: it goes into the shared report.
 */
import { Platform } from 'react-native';
import { getAppInfo, isExpoGo } from '../config/app-info';

interface HermesGlobal {
  HermesInternal?: { getRuntimeProperties?: () => Record<string, unknown> };
}

export function engineVersion(): string {
  const hermes = (globalThis as HermesGlobal).HermesInternal;
  if (!hermes) return 'not Hermes';
  const properties = hermes.getRuntimeProperties?.() ?? {};
  const version = properties['OSS Release Version'] ?? 'version unknown';
  const bytecode = properties['Bytecode Version'];
  return `Hermes ${String(version)}${bytecode === undefined ? '' : `, bytecode ${String(bytecode)}`}`;
}

/** A minifier shortens the names of functions inside a module. */
export function isMinified(probe: { name: string } = minifierProbe): boolean {
  return probe.name !== ['minifier', 'Probe'].join('');
}
function minifierProbe(): void {}

const texts = (...values: unknown[]): string =>
  values.filter((v) => typeof v === 'string' && v.length > 0).join(' ');

export function deviceModel(): string {
  const constants = Platform.constants as unknown as Record<string, unknown>;
  if (Platform.OS !== 'android') return 'Apple device (add the model by hand)';
  return texts(constants.Manufacturer, constants.Model) || 'Android device (add the model by hand)';
}

export function reactNativeVersion(): string {
  const { major, minor, patch } = Platform.constants.reactNativeVersion;
  return `${major}.${minor}.${patch}`;
}

/** Milliseconds, monotonic where the engine has performance.now() (React Native installs it). */
export const hasPerformanceNow = (): boolean =>
  typeof (globalThis as { performance?: { now?: unknown } }).performance?.now === 'function';
export const now = (): number => (hasPerformanceNow() ? performance.now() : Date.now());

export function readEnvironment(): Record<string, string> {
  const { appVersion, sdkVersion } = getAppInfo();
  const system = Platform.OS === 'android' ? `Android, API level ${Platform.Version}` : 'iOS';
  const release =
    Platform.OS === 'android'
      ? texts((Platform.constants as unknown as Record<string, unknown>).Release)
      : String(Platform.Version);
  return {
    Device: deviceModel(),
    System: release ? `${system} (${release})` : system,
    App: `UniVault wallet ${appVersion}, ${isExpoGo() ? 'Expo Go' : 'own build'}`,
    'Expo SDK': sdkVersion,
    'React Native': reactNativeVersion(),
    Engine: engineVersion(),
    __DEV__: String(__DEV__),
    Minified: String(isMinified()),
    Clock: hasPerformanceNow() ? 'performance.now()' : 'Date.now(): whole milliseconds only',
    'Battery saver': 'not detectable without expo-battery: note it by hand',
  };
}
