import { useTranslation } from 'react-i18next';
import {
  AppText,
  Button,
  Card,
  ListItem,
  Screen,
  Section,
  useToast,
} from '../../../src/components';
import { buildInfoText, getBuildInfo } from '../../../src/config/build-info';
import { copyText } from '../../../src/offers/clipboard';

/**
 * About: what UniVault is, what this build is and where it runs (device test reports name it; "Copy build info" puts it
 * on the clipboard as plain text, nothing secret), and the bundled font's licence notice.
 */
export default function AboutScreen() {
  const { t } = useTranslation();
  const toast = useToast();
  const info = getBuildInfo();
  const rows: [testID: string, title: string, value: string][] = [
    ['app-version', t('about.appVersion'), info.appVersion],
    ['commit', t('about.commit'), info.commit],
    ['commit-date', t('about.commitDate'), info.committedAt],
    ['sdk-version', t('about.sdkVersion'), info.sdkVersion],
    ['react-native-version', t('about.reactNative'), info.reactNative],
    ['system-version', t('about.system'), info.system],
    ['environment', t('about.runsIn'), t(`about.environment.${info.environment}`)],
    ['mode', t('about.mode'), t(`about.modes.${info.mode}`)],
  ];
  const copy = async () => {
    const copied = await copyText(buildInfoText(info));
    toast.show(
      copied ? { message: t('about.copied') } : { message: t('about.copyFailed'), tone: 'danger' },
    );
  };
  return (
    <Screen testID="about-screen">
      <AppText>{t('about.description')}</AppText>
      <Section title={t('about.buildInfo')}>
        <Card>
          {rows.map(([testID, title, value]) => (
            <ListItem key={testID} testID={testID} title={title} value={value} />
          ))}
        </Card>
        <Button
          testID="copy-build-info"
          variant="secondary"
          label={t('about.copy')}
          onPress={() => void copy()}
        />
      </Section>
      <Section title={t('about.licences')}>
        <Card>
          <AppText testID="font-licence">{t('about.fontLicence')}</AppText>
        </Card>
      </Section>
    </Screen>
  );
}
