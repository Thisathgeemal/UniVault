import { useTranslation } from 'react-i18next';
import { cryptoBenchmarkEnabled } from '../../../src/config/app-info';
import { TabStack } from '../../../src/navigation/TabStack';

export const unstable_settings = { anchor: 'index' };

/** Diagnostics and UI kit are declared always; the screens themselves refuse release builds. */
export default function SettingsStack() {
  const { t } = useTranslation();
  return (
    <TabStack
      screens={[
        { name: 'index', title: t('settings.title') },
        { name: 'language', title: t('settings.language') },
        { name: 'appearance', title: t('settings.appearance') },
        { name: 'security', title: t('security.title') },
        { name: 'lock-delay', title: t('lockDelay.title') },
        { name: 'history', title: t('historySettings.title') },
        { name: 'recovery', title: t('recovery.title') },
        { name: 'about', title: t('about.title') },
        { name: 'diagnostics', title: t('diagnostics.title') },
        { name: 'ui-kit', title: t('uiKit.title') },
        // its file is not there otherwise (metro.config.js)
        ...(cryptoBenchmarkEnabled()
          ? [{ name: 'crypto-benchmark', title: t('diagnostics.benchmarkTitle') }]
          : []),
      ]}
    />
  );
}
