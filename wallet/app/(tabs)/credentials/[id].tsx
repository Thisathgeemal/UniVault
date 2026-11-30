import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import {
  AppText,
  Button,
  Card,
  ClaimRow,
  Collapsible,
  ConfirmDialog,
  CredentialSkeleton,
  EmptyState,
  ErrorState,
  OfflineNotice,
  PhotoView,
  Screen,
  Section,
  StatusBadge,
  UnreadableCredentialCard,
  useToast,
} from '../../../src/components';
import { buildClaimView, type ClaimField } from '../../../src/credentials/claim-view';
import { lastCheckedText, offlineText } from '../../../src/credentials/last-checked';
import { refreshStatuses } from '../../../src/credentials/refresh-statuses';
import { issuerHostOf } from '../../../src/credentials/sections';
import { isStale } from '../../../src/credentials/stale';
import { displayStatus, type WalletStatus } from '../../../src/credentials/status';
import { useRemoveCredential } from '../../../src/credentials/use-remove-credential';
import { isLanguage } from '../../../src/i18n';
import { formatDate } from '../../../src/lib/format';
import { useConnectivity } from '../../../src/lib/connectivity';
import { useNow } from '../../../src/lib/use-now';
import { ROUTES } from '../../../src/navigation/routes';
import { copyText } from '../../../src/offers/clipboard';
import { useLock } from '../../../src/security/app-lock';
import { announcing } from '../../../src/status/announcing';
import { useReportRefresh } from '../../../src/status/use-announce';
import { useTheme } from '../../../src/theme/use-theme';
import { useVaultRecord, type DecodedCredential } from '../../../src/vault/use-vault';

/**
 * Credential detail, from the vault by the id in the route (nothing else is in the route). The decrypted
 * credential exists only while this screen is shown and the wallet unlocked (useVaultRecord): then
 * everything below, revealed values and the open photo included, is unmounted.
 */
export default function CredentialDetailScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const toast = useToast();
  const { locked } = useLock();
  const removeCredential = useRemoveCredential();
  const { id: param } = useLocalSearchParams<{ id: string }>();
  const id = String(param);
  const { data, reload } = useVaultRecord(id);
  const backToList = useCallback(() => router.dismissTo(ROUTES.credentials), [router]);

  /** authenticate(), then record and holder key. */
  const remove = async (): Promise<void> => {
    if ((await removeCredential(id)) !== 'removed') return;
    toast.show({ message: t('detail.removed') });
    backToList();
  };

  if (data.state === 'loading') {
    return (
      <Screen testID="credential-detail-screen">
        {locked ? null : <CredentialSkeleton testID="credential-detail-loading" />}
      </Screen>
    );
  }

  if (data.state === 'unreadable') {
    return (
      <Screen testID="credential-detail-screen">
        <UnreadableCredentialCard
          testID="credential-detail-unreadable"
          problem="unreadable"
          onRemove={remove}
        />
        <Button variant="secondary" label={t('credentials.backToList')} onPress={backToList} />
      </Screen>
    );
  }

  if (data.state === 'failed') {
    return (
      <Screen testID="credential-detail-screen">
        <ErrorState
          message={t('credentials.loadFailed')}
          onRetry={() => void reload()}
          testID="credential-detail-failed"
        />
      </Screen>
    );
  }

  if (!data.value) {
    return (
      <Screen testID="credential-detail-screen">
        <EmptyState
          icon="document-outline"
          title={t('credentials.notFoundTitle')}
          message={t('credentials.notFoundMessage')}
          action={{ label: t('credentials.backToList'), onPress: backToList }}
        />
      </Screen>
    );
  }

  return <CredentialDetail id={id} credential={data.value} reload={reload} onRemove={remove} />;
}

/** States the organisation no longer considers valid. */
const FINAL: readonly WalletStatus[] = ['expired', 'revoked', 'replaced'];

function CredentialDetail({
  id,
  credential: { record, decoded },
  reload,
  onRemove,
}: {
  id: string;
  credential: DecodedCredential;
  reload: () => Promise<void>;
  onRemove: () => Promise<void>;
}) {
  const { t, i18n } = useTranslation();
  const theme = useTheme();
  const toast = useToast();
  const now = useNow();
  const offline = useConnectivity() === 'offline';
  const locale = isLanguage(i18n.language) ? i18n.language : 'en';
  const [photo, setPhoto] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);

  const view = buildClaimView(
    { ...decoded, holderKid: record.holderKid, receivedAt: record.receivedAt },
    record.claimLabels ?? [],
    locale,
    now,
  );
  const status = displayStatus(record, now);
  const stale = isStale(record, now);
  const report = useReportRefresh();
  const lastChecked = lastCheckedText(
    t,
    record.status?.checkedAt,
    now,
    i18n.language,
    'lastCheckedLong',
  );
  const photoLabel = t('detail.photoOf', { name: view.holderName ?? record.holderDisplayName });
  const closePhoto = useCallback(() => setPhoto(null), []);

  const copy = async (text: string) => {
    const copied = await copyText(text);
    toast.show(
      copied
        ? { message: t('detail.copied') }
        : { message: t('detail.copyFailed'), tone: 'danger' },
    );
  };

  const check = async () => {
    setChecking(true);
    const result = await refreshStatuses([id], { onChanges: announcing.add });
    await reload();
    setChecking(false);
    report(result);
  };

  const remove = async () => {
    setConfirming(false); // before the prompt: see useRemoveCredential()
    setBusy(true);
    await onRemove();
    setBusy(false);
  };

  const rows = (fields: readonly ClaimField[]) =>
    fields.map((field, index) => (
      <ClaimRow
        key={`${index}-${field.name}`}
        field={field}
        photoLabel={photoLabel}
        onOpenPhoto={setPhoto}
        onCopy={(text) => void copy(text)}
      />
    ));

  return (
    <View style={styles.root}>
      <View
        style={styles.root}
        accessibilityElementsHidden={photo !== null}
        importantForAccessibility={photo === null ? 'auto' : 'no-hide-descendants'}
      >
        <Screen testID="credential-detail-screen">
          {offline ? (
            <OfflineNotice
              testID="credential-detail-offline"
              message={offlineText(t, record.status?.checkedAt, now, i18n.language)}
            />
          ) : null}
          <View
            testID="credential-detail-header"
            style={{
              backgroundColor: theme.colors.brand,
              borderRadius: theme.radius.lg,
              padding: theme.space(4),
              gap: theme.space(2),
            }}
          >
            <AppText variant="h3" tone="onBrand" accessibilityRole="header">
              {t(`credentialTypes.${record.credentialType}`)}
            </AppText>
            <AppText tone="onBrand">{record.issuer.name}</AppText>
            <AppText variant="bodySm" tone="onBrandMuted">
              {issuerHostOf(record.issuer.id)}
            </AppText>
            <StatusBadge status={status} />
          </View>

          <Section title={t('detail.statusTitle')} testID="credential-detail-status">
            <AppText testID="credential-detail-sentence">
              {t(`detail.status.${status}`, { date: formatDate(record.expiresAt, i18n.language) })}
            </AppText>
            {lastChecked ? (
              <AppText tone="muted" testID="credential-detail-checked">
                {stale && offline ? `${lastChecked}. ${t('detail.connect')}` : lastChecked}
              </AppText>
            ) : null}
            <View style={styles.start}>
              <Button
                variant="text"
                label={t('detail.checkNow')}
                disabled={offline}
                loading={checking}
                onPress={() => void check()}
                testID="credential-detail-check"
              />
            </View>
            {offline ? (
              <AppText tone="muted" testID="credential-detail-why">
                {t('offline.you')}
              </AppText>
            ) : null}
          </Section>

          <Section title={t('detail.always')} testID="credential-detail-always">
            <Card>{rows(view.always)}</Card>
          </Section>

          <View testID="credential-detail-choose" style={{ gap: theme.space(4) }}>
            <AppText variant="h3" accessibilityRole="header">
              {t('claims.youChoose')}
            </AppText>
            {view.choose.map((group) => (
              <Card key={group.id} title={group.title} testID={`claim-group-${group.id}`}>
                {rows(group.fields)}
              </Card>
            ))}
          </View>

          <Collapsible title={t('detail.technical')} testID="credential-detail-technical">
            <Card>{rows(view.technical)}</Card>
          </Collapsible>

          <Button
            variant="destructive"
            label={t('detail.remove')}
            loading={busy}
            onPress={() => setConfirming(true)}
            testID="credential-detail-remove"
          />
          <ConfirmDialog
            visible={confirming}
            title={t('detail.removeTitle')}
            message={t(
              FINAL.includes(status)
                ? 'credentials.unreadable.confirmMessage'
                : 'detail.removeMessage',
            )}
            confirmLabel={t('credentials.unreadable.remove')}
            destructive
            onConfirm={() => void remove()}
            onCancel={() => setConfirming(false)}
            testID="credential-detail-dialog"
          />
        </Screen>
      </View>
      {photo ? <PhotoView uri={photo} label={photoLabel} onClose={closePhoto} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  start: { alignSelf: 'flex-start' },
});
