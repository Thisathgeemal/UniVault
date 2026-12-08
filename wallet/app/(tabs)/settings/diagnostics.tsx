/**
 * Diagnostics (DEVELOPMENT BUILDS ONLY): build facts, the configured API URL, a crypto-core
 * check on a bundled synthetic SD-JWT, RS256 test signatures (pass / fail, average time), an API reachability check (GET /health), the PIN hashing
 * time (scrypt with the default parameters), the holder keys (public facts and a self-test), the
 * vault (count, sample, self-test, raw ciphertext, corrupt one record), the NFR-07 performance log (on / off, export,
 * clear; Decision 067) and
 * "Reset onboarding" (clears the onboarding and privacy flags and deletes the PIN verifier, the
 * attempt record and every holder key; keeps language and appearance;
 * the gate then opens onboarding).
 * In a release build (`__DEV__` false) the screen shows only "not available" (or the way to the crypto
 * benchmark, if the bundle was made with EXPO_PUBLIC_CRYPTO_BENCHMARK=true); the inline
 * `!__DEV__` gate lets Metro drop everything below it from release bundles.
 */
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Share, StyleSheet, View } from 'react-native';
import {
  AppText,
  Badge,
  Button,
  Card,
  ConfirmDialog,
  ListItem,
  Screen,
  Toggle,
  useToast,
} from '../../../src/components';
import {
  cryptoBenchmarkEnabled,
  diagnosticsEnabled,
  getAppInfo,
  onboardingResetEnabled,
} from '../../../src/config/app-info';
import { getApiConfig } from '../../../src/config/env';
import { runCryptoCoreCheck, type CryptoCheckResult } from '../../../src/lib/crypto-check';
import { formatDate } from '../../../src/lib/format';
import {
  clearPerfLog,
  loadPerfLog,
  loadPerfLogEnabled,
  perfLogExport,
  savePerfLogEnabled,
  type PerfRun,
} from '../../../src/perf/perf-log';
import { runRs256Check, type Rs256CheckResult } from '../../../src/lib/rs256-check';
import { runKeySelfTest, type KeySelfTestResult } from '../../../src/security/key-self-test';
import { ROUTES } from '../../../src/navigation/routes';
import { listKeys, type HolderKeyInfo } from '../../../src/security/keys';
import { DEFAULT_KDF_PARAMS, measurePinHashing } from '../../../src/security/pin';
import { useSetup } from '../../../src/onboarding/SetupProvider';
import {
  addMixedSamples,
  addSampleCredential,
  corruptOneRecord,
  runVaultSelfTest,
  showRawFile,
  type VaultSelfTestResult,
} from '../../../src/vault/dev-tools';
import { useVaultListWhileMounted } from '../../../src/vault/use-vault';
import { useLock } from '../../../src/security/app-lock';
import {
  setDevScreenCaptureBlock,
  useDevScreenCaptureBlock,
} from '../../../src/security/screen-capture';
import { checkHealth, getApiClient, type HealthResult } from '../../../src/services/api-client';

function Row({
  label,
  value,
  mono = false,
  testID,
}: {
  label: string;
  value: string;
  /** Addresses and ids in mono (the only screen in the wallet that uses it). */
  mono?: boolean;
  testID?: string;
}) {
  return (
    <View style={styles.row}>
      <AppText tone="muted">{label}</AppText>
      <AppText variant={mono ? 'mono' : 'body'} testID={testID} selectable>
        {value}
      </AppText>
    </View>
  );
}

function ResultBadge({ pass, testID }: { pass: boolean | null; testID: string }) {
  const { t } = useTranslation();
  if (pass === null)
    return <Badge label={t('diagnostics.notRun')} tone="neutral" testID={testID} />;
  return (
    <Badge
      label={pass ? t('diagnostics.pass') : t('diagnostics.fail')}
      // a check result, like a verification: passed = valid colours, failed = revoked colours
      tone={pass ? 'valid' : 'revoked'}
      icon={pass ? 'checkmark-circle' : 'close-circle'}
      testID={testID}
    />
  );
}

/**
 * PIN hashing time: one scrypt derivation with the DEFAULT parameters on random throwaway data
 * (never a PIN), so the real time on a phone can be compared with the 250–500 ms target
 * (docs/security/wallet-pin.md §5). Informational: no pass / fail.
 */
function PinHashingCard() {
  const { t } = useTranslation();
  const [ms, setMs] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const { N, r, p } = DEFAULT_KDF_PARAMS;

  const run = async () => {
    setBusy(true);
    try {
      setMs((await measurePinHashing()).ms);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title={t('diagnostics.pinTitle')} testID="pin-hashing">
      <AppText variant="bodySm" tone="muted">
        {t('diagnostics.pinDescription')}
      </AppText>
      <AppText variant="mono" testID="pin-hashing-params">
        {t('diagnostics.pinParams', { N, r, p, mib: (128 * r * N) / 2 ** 20 })}
      </AppText>
      {ms !== null ? (
        <AppText variant="h3" testID="pin-hashing-result">
          {t('diagnostics.pinResult', { ms })}
        </AppText>
      ) : null}
      <Button
        variant="secondary"
        label={busy ? t('common.running') : t('diagnostics.run')}
        accessibilityLabel={t('diagnostics.runLabel', { name: t('diagnostics.pinTitle') })}
        loading={busy}
        onPress={() => void run()}
        testID="run-pin-hashing"
      />
    </Card>
  );
}

/** RS256 in pure JavaScript (Decision 030): published signatures and the time one takes on this phone. */
function Rs256Card() {
  const { t } = useTranslation();
  const [result, setResult] = useState<Rs256CheckResult | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async () => {
    setBusy(true);
    try {
      setResult(await runRs256Check());
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title={t('diagnostics.rs256Title')} testID="rs256-check">
      <AppText tone="muted">{t('diagnostics.rs256Description')}</AppText>
      <ResultBadge pass={result ? result.pass : null} testID="rs256-result" />
      {result ? (
        <>
          <AppText testID="rs256-vectors">
            {t('diagnostics.rs256Result', { passed: result.passed, total: result.total })}
          </AppText>
          <AppText testID="rs256-average">
            {t('diagnostics.rs256Average', { ms: result.averageMs })}
          </AppText>
        </>
      ) : null}
      <Button
        variant="secondary"
        label={busy ? t('common.running') : t('diagnostics.run')}
        accessibilityLabel={t('diagnostics.runLabel', { name: t('diagnostics.rs256Title') })}
        loading={busy}
        onPress={() => void run()}
        testID="run-rs256-check"
      />
    </Card>
  );
}

/** "AbCdEfGh…WxYz": enough to recognise a kid (a public value). */
const shortKid = (kid: string) => `${kid.slice(0, 8)}…${kid.slice(-4)}`;

/** Holder keys: public facts only (src/security/keys.ts), and a self-test on a temporary key. */
function HolderKeysCard() {
  const { t, i18n } = useTranslation();
  /** null = not read yet. */
  const [keys, setKeys] = useState<HolderKeyInfo[] | 'unreadable' | null>(null);
  const [result, setResult] = useState<KeySelfTestResult | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    listKeys().then(
      (found) => active && setKeys(found),
      () => active && setKeys('unreadable'),
    );
    return () => {
      active = false;
    };
  }, []);

  const run = async () => {
    setBusy(true);
    setResult(await runKeySelfTest());
    setKeys(await listKeys().catch(() => 'unreadable' as const));
    setBusy(false);
  };

  const list = Array.isArray(keys) ? keys : null;
  const installation = list?.find((key) => key.purpose === 'installation');
  return (
    <Card title={t('diagnostics.keysTitle')} testID="holder-keys">
      <AppText tone="muted">{t('diagnostics.keysDescription')}</AppText>
      {keys === 'unreadable' ? (
        <AppText tone="error" testID="holder-keys-unreadable">
          {t('diagnostics.keysUnreadable')}
        </AppText>
      ) : null}
      {list ? (
        <>
          <Row
            label={t('diagnostics.keysCount')}
            value={String(list.length)}
            testID="holder-keys-count"
          />
          <Row
            label={t('diagnostics.keysInstallation')}
            value={installation ? shortKid(installation.kid) : t('diagnostics.keysNone')}
            mono={installation !== undefined}
            testID="holder-keys-kid"
          />
        </>
      ) : null}
      {installation ? (
        <>
          <Row
            label={t('diagnostics.keysAlgorithm')}
            value={`${installation.publicJwk.alg} (${installation.publicJwk.crv})`}
            testID="holder-keys-algorithm"
          />
          <Row
            label={t('diagnostics.keysCreated')}
            value={formatDate(installation.createdAt, i18n.language)}
            testID="holder-keys-created"
          />
        </>
      ) : null}
      <ResultBadge pass={result ? result.pass : null} testID="holder-keys-result" />
      {result ? (
        <AppText variant="caption" tone="muted">
          {t('diagnostics.duration', { ms: result.durationMs })}
        </AppText>
      ) : null}
      {result?.failure ? (
        <AppText tone="error">{t('diagnostics.reason', { reason: result.failure })}</AppText>
      ) : null}
      <Button
        variant="secondary"
        label={busy ? t('common.running') : t('diagnostics.keysRun')}
        loading={busy}
        onPress={() => void run()}
        testID="run-key-self-test"
      />
    </Card>
  );
}

/** The credential vault (development builds only): never a credential's contents. */
function VaultCard() {
  const { t } = useTranslation();
  const toast = useToast();
  const { data, reload } = useVaultListWhileMounted();
  const [result, setResult] = useState<VaultSelfTestResult | null>(null);
  const [raw, setRaw] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  /** Runs one tool; null = the vault is empty, a string = a message to show. */
  const act = async (tool: () => Promise<string | null | void>) => {
    setBusy(true);
    try {
      const message = await tool();
      if (message !== undefined) toast.show({ message: message ?? t('diagnostics.vaultEmpty') });
    } catch {
      toast.show({ message: t('diagnostics.vaultFailed'), tone: 'danger' });
    }
    await reload();
    setBusy(false);
  };

  const items = data.state === 'ready' ? data.value : null;
  const buttons = [
    [
      'vault-add',
      t('diagnostics.vaultAdd'),
      async () => {
        await addSampleCredential();
        return t('diagnostics.vaultAdded');
      },
    ],
    [
      'vault-mixed',
      t('diagnostics.vaultMixed'),
      async () => {
        await addMixedSamples();
        return t('diagnostics.vaultMixedAdded');
      },
    ],
    [
      'vault-self-test',
      t('diagnostics.vaultSelfTest'),
      async () => {
        setResult(await runVaultSelfTest());
      },
    ],
    [
      'vault-raw',
      t('diagnostics.vaultRaw'),
      async () => {
        const content = await showRawFile();
        setRaw(content);
        return content === null ? null : undefined;
      },
    ],
    [
      'vault-corrupt',
      t('diagnostics.vaultCorrupt'),
      async () => ((await corruptOneRecord()) ? t('diagnostics.vaultCorrupted') : null),
    ],
  ] as const;

  return (
    <Card title={t('diagnostics.vaultTitle')} testID="vault-card">
      <AppText tone="muted">{t('diagnostics.vaultDescription')}</AppText>
      {items ? (
        <>
          <Row
            label={t('diagnostics.vaultCount')}
            value={String(items.length)}
            testID="vault-count"
          />
          <Row
            label={t('diagnostics.vaultUnreadable')}
            value={String(items.filter((item) => item.state !== 'readable').length)}
            testID="vault-unreadable"
          />
        </>
      ) : null}
      <ResultBadge pass={result ? result.pass : null} testID="vault-result" />
      {result ? (
        <AppText variant="caption" tone="muted">
          {t('diagnostics.duration', { ms: result.durationMs })}
        </AppText>
      ) : null}
      {result?.failure ? (
        <AppText tone="error">{t('diagnostics.reason', { reason: result.failure })}</AppText>
      ) : null}
      {raw ? (
        <AppText variant="mono" selectable testID="vault-raw-content">
          {raw}
        </AppText>
      ) : null}
      {buttons.map(([testID, label, tool]) => (
        <Button
          key={testID}
          variant="secondary"
          label={label}
          disabled={busy}
          onPress={() => void act(tool)}
          testID={testID}
        />
      ))}
    </Card>
  );
}

/**
 * "Block screenshots and recents preview" (development builds only, off by default, not saved):
 * turns on the release builds' whole-wallet screen-capture block to try it in Expo Go.
 */
function ScreenCaptureCard() {
  const { t } = useTranslation();
  const on = useDevScreenCaptureBlock();
  return (
    <Card title={t('diagnostics.captureTitle')} testID="capture-block">
      <View style={styles.switchRow}>
        <AppText style={styles.switchLabel}>{t('diagnostics.captureSwitch')}</AppText>
        <Toggle
          testID="capture-block-switch"
          label={t('diagnostics.captureSwitch')}
          value={on}
          onValueChange={setDevScreenCaptureBlock}
        />
      </View>
      <AppText tone="muted">{t('diagnostics.captureHint')}</AppText>
    </Card>
  );
}

/**
 * The NFR-07 performance log (Decision 067; docs/dev-log/evidence/s3-nfr07-performance-guide.md): off by default; when on,
 * every share adds its durations (P1 scan → review, P2 authorisation, P3 createPresentation, P4 POST → answer). Export
 * opens the share sheet with the JSON (durations, template, type, outcome only); Clear deletes every entry.
 */
function PerformanceLogCard() {
  const { t } = useTranslation();
  const toast = useToast();
  const [on, setOn] = useState<boolean | null>(null);
  const [runs, setRuns] = useState<PerfRun[]>([]);
  const [confirming, setConfirming] = useState(false);

  const reload = useCallback(async () => {
    setOn(await loadPerfLogEnabled());
    setRuns(await loadPerfLog());
  }, []);
  useEffect(() => {
    let active = true;
    // Both loaders never reject (they answer off / [] on a storage failure).
    void Promise.all([loadPerfLogEnabled(), loadPerfLog()]).then(([enabled, log]) => {
      if (!active) return;
      setOn(enabled);
      setRuns(log);
    });
    return () => {
      active = false;
    };
  }, []);

  const toggle = async (next: boolean) => {
    if (await savePerfLogEnabled(next)) setOn(next);
    else toast.show({ message: t('diagnostics.perfNotSaved'), tone: 'danger' });
  };
  const exportLog = async () => {
    try {
      await Share.share({ message: perfLogExport(runs), title: t('diagnostics.perfExportTitle') });
    } catch {
      toast.show({ message: t('diagnostics.perfExportFailed'), tone: 'danger' });
    }
  };
  const clear = async () => {
    const done = await clearPerfLog();
    setConfirming(false);
    await reload();
    toast.show({
      message: done ? t('diagnostics.perfCleared') : t('diagnostics.perfNotSaved'),
      tone: done ? 'success' : 'danger',
    });
  };
  const latest = runs.at(-1);
  const ms = (value: number | null | undefined) =>
    value === null || value === undefined ? '–' : String(value);

  return (
    <Card title={t('diagnostics.perfTitle')} testID="perf-log">
      <AppText tone="muted">{t('diagnostics.perfDescription')}</AppText>
      <View style={styles.switchRow}>
        <AppText style={styles.switchLabel}>{t('diagnostics.perfSwitch')}</AppText>
        <Toggle
          testID="perf-log-switch"
          label={t('diagnostics.perfSwitch')}
          value={on === true}
          disabled={on === null}
          onValueChange={(next) => void toggle(next)}
        />
      </View>
      <AppText testID="perf-log-count">
        {t('diagnostics.perfCount', {
          count: runs.length,
          cold: runs.filter((run) => run.cold).length,
        })}
      </AppText>
      {latest ? (
        <AppText variant="mono" testID="perf-log-latest">
          {t('diagnostics.perfLatest', {
            p1: ms(latest.p1Ms),
            p2: ms(latest.p2Ms),
            p3: ms(latest.p3Ms),
            p4: ms(latest.p4Ms),
          })}
        </AppText>
      ) : null}
      <Button
        variant="secondary"
        label={t('diagnostics.perfExport')}
        disabled={runs.length === 0}
        onPress={() => void exportLog()}
        testID="perf-log-export"
      />
      <Button
        variant="text"
        label={t('diagnostics.perfClear')}
        disabled={runs.length === 0}
        onPress={() => setConfirming(true)}
        testID="perf-log-clear"
      />
      <ConfirmDialog
        visible={confirming}
        title={t('diagnostics.perfClearTitle')}
        message={t('diagnostics.perfClearMessage', { count: runs.length })}
        confirmLabel={t('diagnostics.perfClear')}
        destructive
        onConfirm={() => void clear()}
        onCancel={() => setConfirming(false)}
        testID="perf-log-clear-dialog"
      />
    </Card>
  );
}

/** Reset onboarding (development builds only), behind a confirmation. */
function ResetOnboardingCard() {
  const { t } = useTranslation();
  const toast = useToast();
  const { resetOnboarding } = useSetup();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  const reset = async () => {
    setBusy(true);
    const done = await resetOnboarding();
    setBusy(false);
    setConfirming(false);
    toast.show({
      message: done ? t('diagnostics.resetDone') : t('diagnostics.resetFailed'),
      tone: done ? 'success' : 'danger',
    });
  };

  return (
    <Card title={t('diagnostics.resetTitle')} testID="reset-onboarding">
      <AppText tone="muted">{t('diagnostics.resetDescription')}</AppText>
      <Button
        variant="secondary"
        label={t('diagnostics.resetButton')}
        onPress={() => setConfirming(true)}
        testID="reset-onboarding-button"
      />
      <ConfirmDialog
        visible={confirming}
        title={t('diagnostics.resetConfirmTitle')}
        message={t('diagnostics.resetConfirmMessage')}
        confirmLabel={t('diagnostics.resetConfirm')}
        destructive
        loading={busy}
        onConfirm={() => void reset()}
        onCancel={() => setConfirming(false)}
        testID="reset-onboarding-dialog"
      />
    </Card>
  );
}

/** The way to the benchmark (EXPO_PUBLIC_CRYPTO_BENCHMARK=true only). */
function BenchmarkCard() {
  const { t } = useTranslation();
  const router = useRouter();
  if (!cryptoBenchmarkEnabled()) return null;
  return (
    <Card>
      <ListItem
        testID="crypto-benchmark-link"
        icon="speedometer-outline"
        title={t('diagnostics.benchmarkTitle')}
        subtitle={t('diagnostics.benchmarkHint')}
        onPress={() => router.push(ROUTES.cryptoBenchmark)}
      />
    </Card>
  );
}

export default function DiagnosticsScreen() {
  const { t } = useTranslation();
  const { lastLockReason } = useLock();
  const [crypto, setCrypto] = useState<CryptoCheckResult | null>(null);
  const [cryptoBusy, setCryptoBusy] = useState(false);
  const [health, setHealth] = useState<HealthResult | null>(null);
  const [healthBusy, setHealthBusy] = useState(false);

  const runCrypto = useCallback(async () => {
    setCryptoBusy(true);
    try {
      setCrypto(await runCryptoCoreCheck());
    } finally {
      setCryptoBusy(false);
    }
  }, []);

  const runHealth = useCallback(async () => {
    setHealthBusy(true);
    try {
      setHealth(await checkHealth(getApiClient()));
    } finally {
      setHealthBusy(false);
    }
  }, []);

  if (!__DEV__ || !diagnosticsEnabled()) {
    return (
      <Screen testID="diagnostics-screen">
        {cryptoBenchmarkEnabled() ? (
          <BenchmarkCard />
        ) : (
          <AppText>{t('diagnostics.unavailable')}</AppText>
        )}
      </Screen>
    );
  }

  const info = getAppInfo();
  const api = getApiConfig();

  return (
    <Screen testID="diagnostics-screen">
      <AppText tone="muted">{t('diagnostics.intro')}</AppText>

      <Card title={t('diagnostics.environment')}>
        <Row label={t('diagnostics.appVersion')} value={info.appVersion} />
        <Row label={t('diagnostics.sdkVersion')} value={info.sdkVersion} />
        <Row label={t('diagnostics.platform')} value={info.platform} />
        <Row
          label={t('diagnostics.hermes')}
          value={info.hermes ? t('diagnostics.on') : t('diagnostics.off')}
          testID="diag-hermes"
        />
        <Row
          label={t('diagnostics.lastLock')}
          value={t(`diagnostics.lockReason.${lastLockReason ?? 'none'}`)}
          testID="diag-last-lock"
        />
        <Row
          label={t('diagnostics.apiBaseUrl')}
          value={api.apiBaseUrl ?? t(`diagnostics.apiProblem.${api.problem ?? 'missing'}`)}
          mono={api.apiBaseUrl !== null}
          testID="diag-api-url"
        />
        {api.isLoopback ? (
          <AppText tone="error" testID="diag-loopback">
            {t('diagnostics.loopbackWarning')}
          </AppText>
        ) : null}
      </Card>

      <Card title={t('diagnostics.cryptoTitle')} testID="crypto-check">
        <AppText tone="muted">{t('diagnostics.cryptoDescription')}</AppText>
        <ResultBadge pass={crypto ? crypto.pass : null} testID="crypto-result" />
        {crypto ? (
          <>
            <AppText testID="crypto-disclosures">
              {t('diagnostics.disclosures', {
                count: crypto.disclosures,
                expected: crypto.expectedDisclosures,
              })}
            </AppText>
            <AppText variant="caption" tone="muted">
              {t('diagnostics.duration', { ms: crypto.durationMs })}
            </AppText>
            {crypto.failure ? (
              <AppText tone="error">{t('diagnostics.reason', { reason: crypto.failure })}</AppText>
            ) : null}
          </>
        ) : null}
        <Button
          label={cryptoBusy ? t('common.running') : t('diagnostics.run')}
          accessibilityLabel={t('diagnostics.runLabel', { name: t('diagnostics.cryptoTitle') })}
          loading={cryptoBusy}
          onPress={() => void runCrypto()}
          testID="run-crypto-check"
        />
      </Card>

      <Card title={t('diagnostics.apiTitle')} testID="api-check">
        <AppText tone="muted">{t('diagnostics.apiDescription')}</AppText>
        <ResultBadge pass={health ? health.reachable : null} testID="api-result" />
        {health ? (
          <>
            <AppText testID="api-detail">
              {health.reachable
                ? t('diagnostics.reachable', {
                    status: health.serverStatus ?? '',
                    http: health.httpStatus,
                  })
                : t('diagnostics.unreachable', { code: health.errorCode ?? '' })}
            </AppText>
            <AppText variant="caption" tone="muted">
              {t('diagnostics.duration', { ms: health.durationMs })}
            </AppText>
          </>
        ) : null}
        {api.apiBaseUrl ? null : <AppText tone="error">{t('diagnostics.notConfigured')}</AppText>}
        {/* one primary action per screen: the crypto check is primary, this one secondary */}
        <Button
          variant="secondary"
          label={healthBusy ? t('common.running') : t('diagnostics.run')}
          accessibilityLabel={t('diagnostics.runLabel', { name: t('diagnostics.apiTitle') })}
          loading={healthBusy}
          disabled={!api.apiBaseUrl}
          onPress={() => void runHealth()}
          testID="run-api-check"
        />
      </Card>

      <BenchmarkCard />

      <Rs256Card />

      <PinHashingCard />

      <HolderKeysCard />

      <VaultCard />

      <PerformanceLogCard />

      <ScreenCaptureCard />

      {onboardingResetEnabled() ? <ResetOnboardingCard /> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { gap: 2 },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  switchLabel: { flex: 1, flexShrink: 1 },
});
