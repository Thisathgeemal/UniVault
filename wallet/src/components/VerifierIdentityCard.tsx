import { componentTokens } from '@univault/portal-ui/tokens';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Linking, Pressable, StyleSheet, View } from 'react-native';
import { mixesScripts } from '../lib/scripts';
import { MIN_TOUCH_TARGET } from '../theme';
import { useTheme } from '../theme/use-theme';
import type { IdentityResult, VerifierIdentity } from '../verifier/verifier-identity';
import { AppText } from './AppText';
import { ConfirmDialog } from './ConfirmDialog';
import { ErrorState } from './ErrorState';
import { Icon } from './Icon';

const PANEL = componentTokens.disclosurePanel;

export interface VerifierIdentityCardProps {
  /** From fetchVerifierIdentity(): nothing unsigned can be shown here. */
  result: IdentityResult;
  /** Shows "Try again" for a problem of the network. */
  onRetry?: () => void;
  testID?: string;
}

/**
 * Who asks: the brand-soft panel at the top of the disclosure screen (design system). The name in the holder's
 * language (else English), large; the legal name; the host; whether UniVault has verified it; a caution when a name
 * mixes alphabets (a possible look-alike); the privacy policy. Every value was signed by the platform.
 * Without a valid identity: an error, and never a name.
 *
 * The profile's own `purpose` is NOT shown (Decision 046): it is the verifier's free text. The request screen shows the
 * purpose of the request's template, in the wallet's own words (src/verifier/purpose.ts).
 */
export function VerifierIdentityCard({ result, onRetry, testID }: VerifierIdentityCardProps) {
  const { t } = useTranslation();
  if (!result.ok) {
    const network = result.problem === 'network';
    return (
      <ErrorState
        {...(testID ? { testID } : {})}
        title={t('verifier.error.title')}
        message={t(network ? 'verifier.error.network' : 'verifier.error.invalid')}
        {...(network && onRetry ? { onRetry } : {})}
      />
    );
  }
  return <IdentityPanel identity={result.identity} testID={testID} />;
}

function IdentityPanel({
  identity,
  testID,
}: {
  identity: VerifierIdentity;
  testID: string | undefined;
}) {
  const { t, i18n } = useTranslation();
  const theme = useTheme();
  const [asking, setAsking] = useState(false);
  const name = (i18n.language === 'si' && identity.displayNameSi) || identity.displayName;
  // any name the holder may read: the one shown, the other language's and the legal name
  const mixed = [identity.displayName, identity.displayNameSi, identity.legalName].some(
    (text) => text !== null && mixesScripts(text),
  );
  const { privacyPolicyUrl } = identity;
  const link = theme.colors[PANEL.link];
  const body = { color: theme.colors[PANEL.body] };
  // verified by fetchVerifierIdentity(); looked at again where it is opened
  const privacy = privacyPolicyUrl?.startsWith('https://') ? privacyPolicyUrl : null;

  return (
    <View
      testID={testID}
      style={[
        styles.panel,
        {
          backgroundColor: theme.colors[PANEL.bg],
          borderColor: theme.colors[PANEL.border],
          borderRadius: theme.radius.md,
          padding: theme.space(4),
          gap: theme.space(2),
        },
      ]}
    >
      <AppText variant="h2" accessibilityRole="header" style={{ color: theme.colors[PANEL.title] }}>
        {name}
      </AppText>
      {identity.legalName !== name ? (
        <AppText variant="bodySm" style={body} testID={testID ? `${testID}-legal` : undefined}>
          {t('verifier.legalName', { name: identity.legalName })}
        </AppText>
      ) : null}
      {identity.host ? (
        <AppText variant="bodySm" style={body}>
          {identity.host}
        </AppText>
      ) : null}
      {identity.isVerified ? (
        // accent, not the status green: it is not the status of a credential
        <View
          accessible
          accessibilityLabel={t('verifier.verifiedLabel')}
          style={[styles.row, { gap: theme.space(2) }]}
          testID={testID ? `${testID}-verified` : undefined}
        >
          <Icon name="shield-checkmark" size={20} color={link} />
          <AppText variant="label" style={[styles.text, { color: link }]}>
            {t('verifier.verified')}
          </AppText>
        </View>
      ) : (
        <View
          accessible
          accessibilityRole="alert"
          accessibilityLabel={t('verifier.unverified')}
          testID={testID ? `${testID}-unverified` : undefined}
          style={[
            styles.row,
            {
              backgroundColor: theme.colors.statusExpiredBg,
              borderRadius: theme.radius.sm,
              padding: theme.space(2),
              gap: theme.space(2),
            },
          ]}
        >
          <Icon name="warning-outline" size={20} color={theme.colors.statusExpired} />
          <AppText variant="label" style={[styles.text, { color: theme.colors.statusExpiredText }]}>
            {t('verifier.unverified')}
          </AppText>
        </View>
      )}
      {mixed ? (
        <View
          accessible
          accessibilityRole="alert"
          accessibilityLabel={t('verifier.mixedScripts')}
          testID={testID ? `${testID}-mixed-scripts` : undefined}
          style={[
            styles.row,
            {
              backgroundColor: theme.colors.statusExpiredBg,
              borderRadius: theme.radius.sm,
              padding: theme.space(2),
              gap: theme.space(2),
            },
          ]}
        >
          <Icon name="alert-circle-outline" size={20} color={theme.colors.statusExpired} />
          <AppText variant="label" style={[styles.text, { color: theme.colors.statusExpiredText }]}>
            {t('verifier.mixedScripts')}
          </AppText>
        </View>
      ) : null}
      {privacy ? (
        <>
          <Pressable
            accessibilityRole="link"
            onPress={() => setAsking(true)}
            style={styles.link}
            testID={testID ? `${testID}-privacy` : undefined}
          >
            <AppText style={{ color: link }}>{t('verifier.privacy')}</AppText>
          </Pressable>
          <ConfirmDialog
            {...(testID ? { testID: `${testID}-dialog` } : {})}
            visible={asking}
            title={t('verifier.open.title')}
            message={t('verifier.open.message', { host: new URL(privacy).host })}
            confirmLabel={t('verifier.open.confirm')}
            onConfirm={() => {
              setAsking(false);
              void Linking.openURL(privacy).catch(() => undefined);
            }}
            onCancel={() => setAsking(false)}
          />
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { borderWidth: 1 },
  row: { flexDirection: 'row', alignItems: 'center' },
  text: { flexShrink: 1 },
  link: { minHeight: MIN_TOUCH_TARGET, justifyContent: 'center', alignSelf: 'flex-start' },
});
