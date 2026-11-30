/**
 * Diagnostics → "Crypto benchmark": only in bundles made with EXPO_PUBLIC_CRYPTO_BENCHMARK=true (metro.config.js blocks
 * this folder and its route otherwise; wallet/README.md). Synthetic data; the results are figures, shared only when the
 * holder of the phone presses Share.
 */
import {
  createOperations,
  describeTarget,
  formatMs,
  formatReport,
  runOperations,
  settingsFor,
  type BenchmarkReport,
  type OperationResult,
  type Progress,
} from '@univault/crypto-core/bench';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Share, StyleSheet, View } from 'react-native';
import { AppText, Badge, Button, Card, ChoiceList, Screen, useToast } from '../components';
import { delay } from '../lib/timing';
import { runCompatibilityChecks, type CompatibilityId } from './compatibility';
import { now, readEnvironment } from './environment';
import { walletPlatform } from './platform';
import type { en } from './texts';

const RUNS = ['10', '30', '100'] as const;
type Runs = (typeof RUNS)[number];

/** A turn for the user interface between two runs. */
const pause = () => delay(0);

type State =
  | { step: 'idle' }
  | { step: 'running'; progress: Progress | null }
  | { step: 'failed' }
  | { step: 'done'; report: BenchmarkReport };

export function BenchmarkScreen() {
  const { t } = useTranslation('benchmark');
  const toast = useToast();
  const [runs, setRuns] = useState<Runs>('30');
  const [state, setState] = useState<State>({ step: 'idle' });
  /** The run that may still set state: another run, Cancel or leaving the screen changes it. */
  const current = useRef(0);
  useEffect(
    () => () => {
      current.current += 1;
    },
    [],
  );

  const cancel = () => {
    current.current += 1;
    setState({ step: 'idle' });
  };

  const run = async () => {
    current.current += 1;
    const mine = current.current;
    const cancelled = () => current.current !== mine;
    setState({ step: 'running', progress: null });
    try {
      await pause();
      const settings = settingsFor(Number(runs));
      const platform = await walletPlatform();
      const compatibility = await runCompatibilityChecks(platform);
      const results = await runOperations(createOperations(platform), {
        now,
        pause,
        settings,
        cancelled,
        onProgress: (progress) => {
          if (!cancelled()) setState({ step: 'running', progress });
        },
      });
      if (results === null || cancelled()) return;
      const report: BenchmarkReport = {
        date: new Date().toISOString(),
        environment: readEnvironment(),
        settings,
        results,
        compatibility,
      };
      setState({ step: 'done', report });
    } catch {
      if (!cancelled()) setState({ step: 'failed' });
    }
  };

  const share = async (report: BenchmarkReport) => {
    try {
      await Share.share({ message: formatReport(report) });
    } catch {
      toast.show({ message: t('shareFailed'), tone: 'danger' });
    }
  };

  const running = state.step === 'running';
  return (
    <Screen testID="crypto-benchmark-screen">
      <AppText tone="muted">{t('intro')}</AppText>
      {__DEV__ ? (
        <AppText tone="error" testID="benchmark-dev-warning">
          {t('devWarning')}
        </AppText>
      ) : null}

      <Card title={t('runsTitle')}>
        <ChoiceList
          choices={RUNS.map((value) => ({
            value,
            label: t('runs', { count: Number(value) }),
            testID: `benchmark-runs-${value}`,
          }))}
          selected={runs}
          onSelect={(value) => {
            if (!running) setRuns(value);
          }}
        />
        <Button
          label={t('run')}
          loading={running}
          onPress={() => void run()}
          testID="benchmark-run"
        />
        {state.step === 'running' ? (
          <>
            <AppText accessibilityLiveRegion="polite" testID="benchmark-progress">
              {state.progress
                ? t('progress', {
                    ...state.progress,
                    operation: state.progress.operation + 1,
                    name: t(`ops.${state.progress.id as keyof typeof en.ops}`),
                  })
                : t('preparing')}
            </AppText>
            <Button
              variant="secondary"
              label={t('cancel')}
              onPress={cancel}
              testID="benchmark-cancel"
            />
          </>
        ) : null}
        {state.step === 'failed' ? (
          <AppText tone="error" testID="benchmark-failed">
            {t('failedToStart')}
          </AppText>
        ) : null}
      </Card>

      {state.step === 'done' ? (
        <Report report={state.report} onShare={() => void share(state.report)} />
      ) : null}
    </Screen>
  );
}

function Report({ report, onShare }: { report: BenchmarkReport; onShare: () => void }) {
  const { t } = useTranslation('benchmark');
  const { t: common } = useTranslation();
  return (
    <>
      <Button
        variant="secondary"
        label={t('share')}
        icon="share-outline"
        onPress={onShare}
        testID="benchmark-share"
      />
      <Card title={t('resultsTitle')} testID="benchmark-results">
        {report.results.map((result) => (
          <ResultRow key={result.id} result={result} />
        ))}
      </Card>
      <Card title={t('compatibilityTitle')} testID="benchmark-compatibility">
        {report.compatibility.map(({ id, pass, detail }) => (
          <View key={id} style={styles.row} testID={`compat-${id}`}>
            <AppText>{t(`compat.${id as CompatibilityId}`)}</AppText>
            <Badge
              tone="neutral"
              icon={pass ? 'checkmark-circle' : 'close-circle'}
              label={pass ? common('diagnostics.pass') : common('diagnostics.fail')}
            />
            <AppText variant="bodySm" tone="muted">
              {detail}
            </AppText>
          </View>
        ))}
      </Card>
      <Card title={t('environmentTitle')} testID="benchmark-environment">
        {Object.entries(report.environment).map(([name, value]) => (
          <AppText key={name} variant="bodySm" tone="muted">
            {[name, value].join(': ')}
          </AppText>
        ))}
      </Card>
    </>
  );
}

function ResultRow({ result }: { result: OperationResult }) {
  const { t } = useTranslation('benchmark');
  const name = t(`ops.${result.id as keyof typeof en.ops}`);
  if (result.state !== 'measured') {
    return (
      <View style={styles.row} testID={`result-${result.id}`}>
        <AppText>{name}</AppText>
        <AppText tone="error">{t(`status.${result.state}`, { reason: result.reason })}</AppText>
      </View>
    );
  }
  const { stats, status, target } = result;
  return (
    <View style={styles.row} testID={`result-${result.id}`}>
      <AppText>{name}</AppText>
      <AppText variant="bodySm" tone="muted">
        {t('figures', {
          median: formatMs(stats.median),
          p95: formatMs(stats.p95),
          min: formatMs(stats.min),
          max: formatMs(stats.max),
          runs: stats.runs,
        })}
      </AppText>
      {target ? (
        <>
          <Badge
            tone="neutral"
            icon={status === 'within' ? 'checkmark-circle' : 'alert-circle'}
            label={t(`status.${status}`)}
          />
          <AppText variant="bodySm" tone="muted">
            {t('target', { target: describeTarget(target) })}
          </AppText>
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { gap: 4, alignItems: 'flex-start' },
});
