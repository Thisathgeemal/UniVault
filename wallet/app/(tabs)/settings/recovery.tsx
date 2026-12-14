import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  AppText,
  Badge,
  Button,
  Card,
  ConfirmDialog,
  ErrorState,
  Icon,
  LoadingState,
  OfflineNotice,
  SCREEN_CONTENT,
  Section,
  useToast,
} from '../../../src/components';
import { useConnectivity } from '../../../src/lib/connectivity';
import { formatDate, formatDateTime } from '../../../src/lib/format';
import { copyText } from '../../../src/offers/clipboard';
import { ROUTES } from '../../../src/navigation/routes';
import { CREDENTIAL_TYPES, type CredentialTypeKey } from '../../../src/credentials/types';
import type { RecoveryItem, RecoveryRecord } from '../../../src/recovery/record';
import {
  checkRecovery,
  closeRecoveryRequest,
  forgetRecoveryRequest,
  loadRecovery,
  restoreRecovered,
  startRecoveryRequest,
  type RestoreResult,
} from '../../../src/recovery/recovery';
import { RecoveryQr } from '../../../src/recovery/RecoveryQr';
import { spokenCode, useRecovery } from '../../../src/recovery/use-recovery';
import { useAuthenticate } from '../../../src/security/authenticate';
import { SECTION_GAP } from '../../../src/theme';
import { useTheme } from '../../../src/theme/use-theme';

/**
 * Settings → Recover credentials from a lost phone (FR-WAL-04, Decision 091; mobile-wallet.md §33):
 *
 *   1 explanation → 2 the owner's PIN / biometric of THIS wallet → 3 a request: key on this phone, the code shown large
 *   (grouped, copyable) + a QR code, its expiry → 4 waiting: one row per organisation (opened → approved → restored),
 *   pull to refresh and a check whenever the screen opens (signed; never a loop; the last known state offline) →
 *   5 Restore: ONE authentication, then each credential through the normal receive path, per credential restored or
 *   failed (Try again) → 6 confirmation with the time the old phone's key was switched off and a link to the credential.
 *
 * The request's code is public by design (staff type it in); offers stay in memory (src/recovery/recovery.ts).
 */
export default function RecoveryScreen() {
  const { t, i18n } = useTranslation();
  const theme = useTheme();
  const router = useRouter();
  const toast = useToast();
  const authenticate = useAuthenticate();
  const online = useConnectivity() !== 'offline';
  const recovery = useRecovery();
  const [starting, setStarting] = useState(false);
  const [startProblem, setStartProblem] = useState<string | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [closing, setClosing] = useState(false);

  useFocusEffect(
    useCallback(() => {
      void (async () => {
        await loadRecovery();
        await checkRecovery();
      })();
    }, []),
  );

  const refresh = useCallback(() => void checkRecovery({ force: true }), []);

  const start = async () => {
    setStartProblem(null);
    const auth = await authenticate({ reason: t('recovery.authReason') });
    if (!auth.ok) {
      setStartProblem(t(`recovery.authFailed.${auth.reason}`));
      return;
    }
    setStarting(true);
    const problem = await startRecoveryRequest().catch(() => 'failed' as const);
    setStarting(false);
    if (problem) setStartProblem(t(`recovery.problems.${problem}`));
    else await checkRecovery(); // an organisation may already have used the code (rare) — and the first state
  };

  const restore = async () => {
    const auth = await authenticate({ reason: t('recovery.restoreReason') });
    if (!auth.ok) {
      toast.show({ message: t(`recovery.authFailed.${auth.reason}`), tone: 'danger' });
      return;
    }
    await restoreRecovered();
  };

  const retry = async () => {
    await checkRecovery({ force: true });
    await restore();
  };

  const close = async () => {
    setClosing(true);
    const problem = await closeRecoveryRequest().catch(() => 'failed' as const);
    setClosing(false);
    setConfirmCancel(false);
    if (problem) toast.show({ message: t(`recovery.problems.${problem}`), tone: 'danger' });
  };

  const typeName = (type: string): string =>
    (CREDENTIAL_TYPES as readonly string[]).includes(type)
      ? t(`credentialTypes.${type as CredentialTypeKey}`)
      : t('recovery.unknownType');

  if (!recovery.loaded) {
    return (
      <Frame testID="recovery-screen">
        {recovery.problem === 'locked' ? (
          <ErrorState
            message={t('recovery.loadFailed')}
            onRetry={() => void loadRecovery()}
            testID="recovery-load-failed"
          />
        ) : (
          <LoadingState testID="recovery-loading" />
        )}
      </Frame>
    );
  }

  const record = recovery.record;

  // 1 + 2 (+ 3 while creating): what happens, then the owner's check
  if (!record) {
    return (
      <Frame testID="recovery-screen">
        <View testID="recovery-explain" style={{ gap: SECTION_GAP }}>
          <AppText variant="h3" accessibilityRole="header">
            {t('recovery.explain.title')}
          </AppText>
          <AppText>{t('recovery.explain.body')}</AppText>
          <Card>
            {(['step1', 'step2', 'step3', 'step4'] as const).map((step, index) => (
              <View key={step} style={styles.step}>
                <AppText variant="h3" accessibilityElementsHidden importantForAccessibility="no">
                  {String(index + 1)}
                </AppText>
                <AppText style={styles.flex}>{t(`recovery.explain.${step}`)}</AppText>
              </View>
            ))}
          </Card>
          <AppText tone="muted">{t('recovery.explain.privacy')}</AppText>
          {!online ? (
            <OfflineNotice message={t('recovery.offlineStart')} testID="recovery-offline" />
          ) : null}
          {startProblem ? (
            <AppText tone="error" accessibilityLiveRegion="polite" testID="recovery-start-problem">
              {startProblem}
            </AppText>
          ) : null}
          <Button
            label={t('recovery.start')}
            onPress={() => void start()}
            loading={starting}
            disabled={!online}
            testID="recovery-start"
          />
        </View>
      </Frame>
    );
  }

  const open = record.status === 'open';
  const restored = record.items.filter((item) => item.restored && item.vaultId);
  const failed = Object.entries(recovery.results).filter(([, r]) => r.state === 'failed');
  const allRestored = record.items.length > 0 && record.items.every((item) => item.restored);

  return (
    <Frame
      testID="recovery-screen"
      refresh={open ? { refreshing: recovery.checking, onRefresh: refresh } : undefined}
    >
      {open ? (
        <CodeCard record={record} language={i18n.language} />
      ) : (
        <Card>
          <View style={styles.row} testID={`recovery-ended-${record.status}`}>
            <Icon name="information-circle-outline" color={theme.colors.textMuted} />
            <AppText style={styles.flex} accessibilityLiveRegion="polite">
              {t(`recovery.ended.${record.status}`)}
            </AppText>
          </View>
        </Card>
      )}

      {open && recovery.problem && recovery.problem !== 'locked' ? (
        <OfflineNotice
          message={t('recovery.checkFailed', {
            when: record.checkedAt
              ? formatDateTime(record.checkedAt, i18n.language)
              : t('recovery.never'),
          })}
          testID="recovery-check-failed"
        />
      ) : null}

      <Section title={t('recovery.itemsTitle')}>
        {record.items.length === 0 ? (
          <AppText tone="muted" testID="recovery-no-items">
            {open ? t('recovery.noItems') : t('recovery.noItemsEnded')}
          </AppText>
        ) : (
          <Card>
            {record.items.map((item) => (
              <ItemRow
                key={item.itemId}
                item={item}
                typeName={typeName(item.credentialType)}
                ready={recovery.ready.includes(item.itemId)}
                result={recovery.results[item.itemId]}
                language={i18n.language}
                onOpen={
                  item.vaultId ? () => router.push(ROUTES.credential(item.vaultId!)) : undefined
                }
              />
            ))}
          </Card>
        )}
        {open ? (
          <AppText tone="muted">
            {recovery.checking
              ? t('recovery.checking')
              : record.checkedAt
                ? t('recovery.lastChecked', {
                    when: formatDateTime(record.checkedAt, i18n.language),
                  })
                : t('recovery.pullHint')}
          </AppText>
        ) : null}
      </Section>

      {restored.length > 0 ? (
        <Section title={t('recovery.doneTitle')}>
          <View style={{ gap: theme.space(3) }} testID="recovery-confirmations">
            {restored.map((item) => (
              <Card key={item.itemId}>
                <View
                  style={{ gap: theme.space(2) }}
                  testID={`recovery-confirmation-${item.itemId}`}
                >
                  <AppText>
                    {t('recovery.restoredLine', {
                      type: typeName(item.credentialType),
                      issuer: item.issuerName,
                    })}
                    {item.deactivatedAt
                      ? ` ${t('recovery.oldKeyOff', { when: formatDateTime(item.deactivatedAt, i18n.language) })}`
                      : ''}
                  </AppText>
                  <Button
                    variant="text"
                    label={t('recovery.openCredential')}
                    onPress={() => router.push(ROUTES.credential(item.vaultId!))}
                    testID={`recovery-open-${item.itemId}`}
                  />
                </View>
              </Card>
            ))}
          </View>
        </Section>
      ) : null}

      {open ? (
        <View style={{ gap: theme.space(3) }}>
          {recovery.ready.length > 0 ? (
            <Button
              label={t('recovery.restore', { count: recovery.ready.length })}
              onPress={() => void restore()}
              loading={recovery.restoring}
              testID="recovery-restore"
            />
          ) : failed.length > 0 && !recovery.restoring ? (
            <Button
              label={t('recovery.retry')}
              onPress={() => void retry()}
              disabled={!online}
              testID="recovery-retry"
            />
          ) : null}
          {allRestored ? (
            <Button
              variant="secondary"
              label={t('recovery.finish')}
              onPress={() => void close()}
              loading={closing}
              testID="recovery-finish"
            />
          ) : (
            <Button
              variant="destructive"
              label={t('recovery.cancel')}
              onPress={() => setConfirmCancel(true)}
              disabled={recovery.restoring}
              testID="recovery-cancel"
            />
          )}
        </View>
      ) : (
        <View style={{ gap: theme.space(3) }}>
          <Button
            label={t('recovery.startAgain')}
            variant="secondary"
            onPress={() => void forgetRecoveryRequest()}
            testID="recovery-start-again"
          />
        </View>
      )}

      <ConfirmDialog
        visible={confirmCancel}
        title={t('recovery.cancelTitle')}
        message={t('recovery.cancelMessage')}
        confirmLabel={t('recovery.cancelConfirm')}
        destructive
        loading={closing}
        onConfirm={() => void close()}
        onCancel={() => setConfirmCancel(false)}
        testID="recovery-cancel-dialog"
      />
    </Frame>
  );
}

/** The screen frame: Screen's layout with an optional pull to refresh. */
function Frame({
  children,
  testID,
  refresh,
}: {
  children: React.ReactNode;
  testID: string;
  refresh?: { refreshing: boolean; onRefresh: () => void } | undefined;
}) {
  const theme = useTheme();
  return (
    <SafeAreaView
      edges={['left', 'right']}
      style={[styles.flex, { backgroundColor: theme.colors.bg }]}
      testID={testID}
    >
      <ScrollView
        testID={`${testID}-scroll`}
        contentContainerStyle={[SCREEN_CONTENT, { gap: SECTION_GAP }]}
        refreshControl={
          refresh ? (
            <RefreshControl
              refreshing={refresh.refreshing}
              onRefresh={refresh.onRefresh}
              tintColor={theme.colors.accent}
              colors={[theme.colors.accent]}
              progressBackgroundColor={theme.colors.surface}
            />
          ) : undefined
        }
      >
        {children}
      </ScrollView>
    </SafeAreaView>
  );
}

/** 3: the code, large and grouped, Copy, the QR code and when it ends. */
function CodeCard({ record, language }: { record: RecoveryRecord; language: string }) {
  const { t } = useTranslation();
  const theme = useTheme();
  const toast = useToast();
  const copy = async () => {
    const ok = await copyText(record.publicCode);
    toast.show({
      message: t(ok ? 'recovery.copied' : 'recovery.notCopied'),
      tone: ok ? 'success' : 'danger',
    });
  };
  return (
    <Card>
      <View style={{ gap: theme.space(3) }} testID="recovery-code-card">
        <AppText variant="h3" accessibilityRole="header">
          {t('recovery.codeTitle')}
        </AppText>
        <AppText
          variant="h2"
          selectable
          style={styles.code}
          accessibilityLabel={t('recovery.codeSpoken', { code: spokenCode(record.publicCode) })}
          testID="recovery-code"
        >
          {record.publicCode}
        </AppText>
        <Button
          variant="secondary"
          icon="copy-outline"
          label={t('recovery.copy')}
          onPress={() => void copy()}
          testID="recovery-copy"
        />
        <View style={styles.qr}>
          <RecoveryQr
            value={record.publicCode}
            label={t('recovery.qrLabel')}
            testID="recovery-qr"
          />
        </View>
        <AppText>{t('recovery.giveCode')}</AppText>
        <AppText tone="muted" testID="recovery-expiry">
          {t('recovery.expires', { date: formatDate(record.expiresAt, language) })}
        </AppText>
      </View>
    </Card>
  );
}

const CASE_ICON = {
  opened: 'hourglass-outline',
  approved: 'checkmark-circle-outline',
  completed: 'checkmark-done-outline',
  cancelled: 'close-circle-outline',
  expired: 'time-outline',
} as const;

/** 4 / 5: one organisation's credential: its case's state, and the restore result. */
function ItemRow({
  item,
  typeName,
  ready,
  result,
  language,
  onOpen,
}: {
  item: RecoveryItem;
  typeName: string;
  ready: boolean;
  result: RestoreResult | undefined;
  language: string;
  onOpen: (() => void) | undefined;
}) {
  const { t } = useTranslation();
  const theme = useTheme();
  const state = item.restored
    ? 'restored'
    : result?.state === 'working'
      ? 'working'
      : result?.state === 'failed'
        ? 'failed'
        : ready
          ? 'ready'
          : item.caseStatus;
  return (
    <View
      style={[styles.item, { borderBottomColor: theme.colors.border }]}
      testID={`recovery-item-${item.itemId}`}
    >
      <AppText variant="h3">{item.issuerName}</AppText>
      <AppText tone="muted">{typeName}</AppText>
      <View style={styles.row}>
        <Badge
          tone="neutral"
          icon={
            state in CASE_ICON
              ? CASE_ICON[state as keyof typeof CASE_ICON]
              : state === 'failed'
                ? 'alert-circle-outline'
                : 'refresh-circle-outline'
          }
          label={t(`recovery.itemStates.${state}`)}
          testID={`recovery-item-state-${item.itemId}`}
        />
      </View>
      {result?.state === 'failed' ? (
        <AppText tone="error" testID={`recovery-item-failed-${item.itemId}`}>
          {t(`recovery.failures.${result.reason}`)}
        </AppText>
      ) : null}
      {item.deactivatedAt && !item.restored ? (
        <AppText tone="muted">
          {t('recovery.oldKeyOffShort', { when: formatDateTime(item.deactivatedAt, language) })}
        </AppText>
      ) : null}
      {onOpen ? (
        <Button
          variant="text"
          label={t('recovery.openCredential')}
          onPress={onOpen}
          testID={`recovery-item-open-${item.itemId}`}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  step: { flexDirection: 'row', gap: 12, paddingVertical: 8 },
  code: { letterSpacing: 2, textAlign: 'left' },
  qr: { alignItems: 'flex-start' },
  item: { gap: 4, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth },
});
