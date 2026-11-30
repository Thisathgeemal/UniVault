import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../theme/use-theme';
import { AppText } from './AppText';
import { Button } from './Button';
import { ConfirmDialog } from './ConfirmDialog';
import { Icon } from './Icon';

export interface UnreadableCredentialCardProps {
  /** Its file cannot be read, or is not there any more. */
  problem: 'unreadable' | 'missing';
  /** What is known about it (type and issuer), already translated. */
  details?: string;
  /** Authenticates and deletes the record; the card shows a spinner until it resolves. */
  onRemove: () => Promise<void>;
  testID: string;
}

/**
 * A credential whose vault file cannot be read or is missing (an error, so the revoked colours): a
 * plain text without technical words, and Remove behind a confirmation. Nothing is removed without
 * the holder.
 */
export function UnreadableCredentialCard({
  problem,
  details,
  onRemove,
  testID,
}: UnreadableCredentialCardProps) {
  const { t } = useTranslation();
  const theme = useTheme();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const text = { color: theme.colors.statusRevokedText };

  const remove = async () => {
    setConfirming(false); // onRemove asks the holder to authenticate: no second Modal over this one
    setBusy(true);
    await onRemove();
    setBusy(false);
  };

  return (
    <View
      testID={testID}
      style={[
        styles.card,
        {
          backgroundColor: theme.colors.statusRevokedBg,
          borderColor: theme.colors.statusRevoked,
          borderRadius: theme.radius.lg,
          padding: theme.space(4),
          gap: theme.space(3),
        },
      ]}
    >
      <View style={[styles.row, { gap: theme.space(2) }]}>
        <Icon name="alert-circle-outline" color={theme.colors.statusRevoked} />
        <AppText variant="h3" style={[styles.title, text]}>
          {t(`credentials.${problem}.title`)}
        </AppText>
      </View>
      {details ? <AppText style={text}>{details}</AppText> : null}
      <AppText style={text}>{t(`credentials.${problem}.message`)}</AppText>
      <Button
        variant="secondary"
        label={t('credentials.unreadable.remove')}
        loading={busy}
        onPress={() => setConfirming(true)}
        testID={`${testID}-remove`}
      />
      <ConfirmDialog
        visible={confirming}
        title={t('credentials.unreadable.confirmTitle')}
        message={t(`credentials.${problem}.confirmMessage`)}
        confirmLabel={t('credentials.unreadable.remove')}
        destructive
        onConfirm={() => void remove()}
        onCancel={() => setConfirming(false)}
        testID={`${testID}-dialog`}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1 },
  row: { flexDirection: 'row', alignItems: 'center' },
  title: { flex: 1, flexShrink: 1 },
});
