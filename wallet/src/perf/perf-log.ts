/**
 * The NFR-07 performance log (DEVELOPMENT BUILDS ONLY, Decision 067; docs/testing/performance/nfr-07-measurement-plan.md).
 *
 * One entry per share, with the durations of the wallet's phases measured with `performance.now()`:
 *   P1  QR decoded (startRequest) → the review screen drawn with the vault's matches
 *   reading  review drawn → Share tapped (human: reported, never part of a target)
 *   P2  Share tapped → authenticateForShare() returned a proof (human: biometric / PIN)
 *   P3  the buildPresentation() loop (createPresentation)
 *   P4  POST start → the verifier's answer read (univault_outcome)
 *
 * PRIVACY: an entry holds ONLY a random run id, the time, the template id and version, the credential type, the outcome,
 * the durations, cold / warm, the app version and the platform. Never a claim or claim name, a verifier name or address,
 * the request_uri, a token, the nonce, the state or any id of the request, the session or a credential. `toPerfRun()` builds
 * an entry field by field from that list (never a spread) and `parsePerfLog()` refuses anything else when reading.
 *
 * Off by default; turned on in Diagnostics (`univault.perfLogEnabled`). Stored in AsyncStorage (`univault.perfLog`, the
 * newest PERF_LOG_MAX_RUNS entries): non-secret figures, a documented dev-only exception of the storage rule (Decision 023 /
 * 067), removed by a wallet reset. Measuring itself is memory only. Every function starts with an inline `!__DEV__` gate, so
 * Metro drops it from release bundles, and none of them ever throws: a failure loses an entry, never a share.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { getAppInfo } from '../config/app-info';
import { FLAG_TRUE, PREFERENCE_KEYS } from '../lib/preferences';
import { secureRandomBytes } from '../lib/crypto-setup';

/** The newest entries kept; older ones are dropped. */
export const PERF_LOG_MAX_RUNS = 200;
export const PERF_LOG_VERSION = 1;

/** The outcomes a share can end with (src/verifier/share.ts ShareOutcome, plus mismatch). */
export const PERF_OUTCOMES = [
  'accepted',
  'rejected',
  'shared',
  'refused',
  'unknown',
  'not-sent',
  'mismatch',
] as const;
export type PerfOutcome = (typeof PERF_OUTCOMES)[number];

/** One entry of the log: these fields and nothing else. */
export interface PerfRun {
  v: typeof PERF_LOG_VERSION;
  /** Random, 16 hex characters: told apart in a file, linked to nothing. */
  runId: string;
  /** ISO instant the share ended. */
  at: string;
  templateId: string | null;
  templateVersion: number | null;
  credentialType: string | null;
  outcome: PerfOutcome;
  p1Ms: number | null;
  readingMs: number | null;
  p2Ms: number | null;
  p3Ms: number | null;
  p4Ms: number | null;
  /** The first verification since the app (JavaScript) started. */
  cold: boolean;
  appVersion: string;
  platform: string;
}

type Mark =
  'ready' | 'shareTapped' | 'authorised' | 'buildStart' | 'buildEnd' | 'postStart' | 'postEnd';

interface Run {
  started: number;
  cold: boolean;
  marks: Partial<Record<Mark, number>>;
}

let current: Run | null = null;
/** Verifications started since JavaScript started: the first one is cold. */
let started = 0;
/** The stored switch, once read (null: not read yet). */
let enabledCache: boolean | null = null;

const now = (): number => performance.now();
const TEMPLATE_ID = /^[a-z][a-z0-9-]{2,59}$/;
const CREDENTIAL_TYPE = /^[A-Za-z][A-Za-z0-9]{1,59}$/;
const VERSION = /^\d{1,3}\.\d{1,3}\.\d{1,3}$/;
const PLATFORMS = ['android', 'ios', 'web', 'windows', 'macos'];

/** A duration in whole milliseconds, or null when a mark is missing or the clock went backwards. */
function between(from: number | undefined, to: number | undefined): number | null {
  if (from === undefined || to === undefined || to < from) return null;
  return Math.round(to - from);
}

/** A new measurement: the QR code of a verification request was decoded (startRequest). Replaces an unfinished one. */
export function perfStart(): void {
  if (!__DEV__) return;
  started += 1;
  current = { started: now(), cold: started === 1, marks: {} };
}

/**
 * A point of the running measurement. `ready` keeps its first time (the review drawn again after a returned share is not
 * a new P1); the others keep the newest (Share tapped again after a cancelled authorisation starts P2 again).
 */
export function perfMark(mark: Mark): void {
  if (!__DEV__) return;
  if (!current) return;
  if (mark === 'ready' && current.marks.ready !== undefined) return;
  current.marks[mark] = now();
}

/** Drops the running measurement (a decline: nothing to report). */
export function perfAbandon(): void {
  if (!__DEV__) return;
  current = null;
}

/** Builds an entry from the running measurement, field by field (nothing else can reach the log). */
export function toPerfRun(
  run: Run,
  details: {
    outcome: PerfOutcome;
    templateId: string | null;
    templateVersion: number | null;
    credentialType: string | null;
  },
  at: Date,
  runId: string,
): PerfRun {
  const { marks } = run;
  const info = getAppInfo();
  return {
    v: PERF_LOG_VERSION,
    runId,
    at: at.toISOString(),
    templateId:
      details.templateId !== null && TEMPLATE_ID.test(details.templateId)
        ? details.templateId
        : null,
    templateVersion:
      details.templateVersion !== null && Number.isInteger(details.templateVersion)
        ? details.templateVersion
        : null,
    credentialType:
      details.credentialType !== null && CREDENTIAL_TYPE.test(details.credentialType)
        ? details.credentialType
        : null,
    outcome: details.outcome,
    p1Ms: between(run.started, marks.ready),
    readingMs: between(marks.ready, marks.shareTapped),
    p2Ms: between(marks.shareTapped, marks.authorised),
    p3Ms: between(marks.buildStart, marks.buildEnd),
    p4Ms: between(marks.postStart, marks.postEnd),
    cold: run.cold,
    appVersion: VERSION.test(info.appVersion) ? info.appVersion : '0.0.0',
    platform: PLATFORMS.includes(Platform.OS) ? Platform.OS : 'unknown',
  };
}

const hex = (bytes: Uint8Array): string =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

/**
 * The share is over: its entry is added to the log if the log is on. Resolves when it is written (or not); never throws.
 */
export async function perfFinish(details: {
  outcome: PerfOutcome;
  templateId: string | null;
  templateVersion: number | null;
  credentialType: string | null;
}): Promise<void> {
  if (!__DEV__) return;
  const run = current;
  current = null;
  if (!run) return;
  try {
    if (!(await loadPerfLogEnabled())) return;
    const entry = toPerfRun(run, details, new Date(), hex(secureRandomBytes(8)));
    const runs = [...(await loadPerfLog()), entry].slice(-PERF_LOG_MAX_RUNS);
    await AsyncStorage.setItem(PREFERENCE_KEYS.perfLog, JSON.stringify(runs));
  } catch {
    // storage failed: this entry is lost, nothing else changes
  }
}

const nullableMs = (v: unknown): boolean =>
  v === null || (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < 86_400_000);
const nullableText = (v: unknown, pattern: RegExp): boolean =>
  v === null || (typeof v === 'string' && pattern.test(v));
const KEYS: readonly (keyof PerfRun)[] = [
  'v',
  'runId',
  'at',
  'templateId',
  'templateVersion',
  'credentialType',
  'outcome',
  'p1Ms',
  'readingMs',
  'p2Ms',
  'p3Ms',
  'p4Ms',
  'cold',
  'appVersion',
  'platform',
];

/** True when `value` is an entry with exactly the allowed fields and values. */
export function isPerfRun(value: unknown): value is PerfRun {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const run = value as Record<string, unknown>;
  const keys = Object.keys(run).sort();
  if (keys.length !== KEYS.length || ![...KEYS].sort().every((k, i) => keys[i] === k)) return false;
  return (
    run.v === PERF_LOG_VERSION &&
    typeof run.runId === 'string' &&
    /^[0-9a-f]{16}$/.test(run.runId) &&
    typeof run.at === 'string' &&
    !Number.isNaN(Date.parse(run.at)) &&
    nullableText(run.templateId, TEMPLATE_ID) &&
    (run.templateVersion === null ||
      (typeof run.templateVersion === 'number' && Number.isInteger(run.templateVersion))) &&
    nullableText(run.credentialType, CREDENTIAL_TYPE) &&
    (PERF_OUTCOMES as readonly unknown[]).includes(run.outcome) &&
    nullableMs(run.p1Ms) &&
    nullableMs(run.readingMs) &&
    nullableMs(run.p2Ms) &&
    nullableMs(run.p3Ms) &&
    nullableMs(run.p4Ms) &&
    typeof run.cold === 'boolean' &&
    typeof run.appVersion === 'string' &&
    VERSION.test(run.appVersion) &&
    (run.platform === 'unknown' || PLATFORMS.includes(run.platform as string))
  );
}

/** The stored log, or null when the text is not a log (not JSON, not an array, too long, an entry not allowed). */
export function parsePerfLog(text: string): PerfRun[] | null {
  try {
    const value: unknown = JSON.parse(text);
    if (!Array.isArray(value) || value.length > PERF_LOG_MAX_RUNS) return null;
    return value.every(isPerfRun) ? value : null;
  } catch {
    return null;
  }
}

/** The entries (oldest first); empty when none, unreadable or not a release-safe build. */
export async function loadPerfLog(): Promise<PerfRun[]> {
  if (!__DEV__) return [];
  try {
    const text = await AsyncStorage.getItem(PREFERENCE_KEYS.perfLog);
    return text === null ? [] : (parsePerfLog(text) ?? []);
  } catch {
    return [];
  }
}

/** Whether the log is on (read once, then remembered). */
export async function loadPerfLogEnabled(): Promise<boolean> {
  if (!__DEV__) return false;
  if (enabledCache !== null) return enabledCache;
  try {
    enabledCache = (await AsyncStorage.getItem(PREFERENCE_KEYS.perfLogEnabled)) === FLAG_TRUE;
  } catch {
    enabledCache = false;
  }
  return enabledCache;
}

/** Turns the log on or off; false if storage failed (then it stays as it was). */
export async function savePerfLogEnabled(on: boolean): Promise<boolean> {
  if (!__DEV__) return false;
  try {
    if (on) await AsyncStorage.setItem(PREFERENCE_KEYS.perfLogEnabled, FLAG_TRUE);
    else await AsyncStorage.removeItem(PREFERENCE_KEYS.perfLogEnabled);
    enabledCache = on;
    return true;
  } catch {
    return false;
  }
}

/** Deletes every entry; false if storage failed. */
export async function clearPerfLog(): Promise<boolean> {
  if (!__DEV__) return false;
  try {
    await AsyncStorage.removeItem(PREFERENCE_KEYS.perfLog);
    return true;
  } catch {
    return false;
  }
}

/** The export: the entries as one JSON document (what Export shares), with the file's own version. */
export const perfLogExport = (runs: readonly PerfRun[]): string =>
  JSON.stringify({ kind: 'univault-nfr07-phone', version: PERF_LOG_VERSION, runs }, null, 2);

/** Tests only: forget the running measurement, the count and the remembered switch. */
export function resetPerfLogForTests(): void {
  current = null;
  started = 0;
  enabledCache = null;
}
