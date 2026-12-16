import { useTranslation } from 'react-i18next';
import { AppText, Card, ChoiceList, Screen, useToast } from '../../../src/components';
import {
  chooseLanguage,
  choosePseudoLocale,
  isLanguage,
  PSEUDO_LOCALE,
  SUPPORTED_LANGUAGES,
  type Language,
} from '../../../src/i18n';

type Choice = Language | typeof PSEUDO_LOCALE;

/**
 * Language: English / සිංහල as a radio group. The choice applies at once and is saved
 * (AsyncStorage, preference only) so the next start opens in it. Development builds add the
 * pseudo-locale (Decision 092): applied at once, never saved.
 */
export default function LanguageScreen() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const current: Choice =
    i18n.language === PSEUDO_LOCALE
      ? PSEUDO_LOCALE
      : isLanguage(i18n.language)
        ? i18n.language
        : 'en';

  const choose = async (choice: Choice) => {
    if (choice === i18n.language) return;
    if (choice === PSEUDO_LOCALE) {
      await choosePseudoLocale();
      return;
    }
    const saved = await chooseLanguage(choice);
    // i18n.t, not the render's t: the message must be in the language just chosen
    toast.show({
      message: saved ? i18n.t('settings.languageSaved') : i18n.t('settings.languageNotSaved'),
      tone: saved ? 'success' : 'danger',
    });
  };

  const choices: { value: Choice; label: string; testID: string; accessibilityLanguage: string }[] =
    SUPPORTED_LANGUAGES.map((language) => ({
      value: language,
      label: t(`language.${language}`),
      testID: `language-${language}`,
      accessibilityLanguage: language,
    }));
  // inline __DEV__: a release build drops the pseudo-locale choice
  if (__DEV__) {
    choices.push({
      value: PSEUDO_LOCALE,
      label: t('language.pseudo'),
      testID: 'language-pseudo',
      accessibilityLanguage: 'en',
    });
  }

  return (
    <Screen testID="language-screen">
      <AppText tone="muted">{t('settings.languageHint')}</AppText>
      <Card>
        <ChoiceList choices={choices} selected={current} onSelect={(c) => void choose(c)} />
      </Card>
    </Screen>
  );
}
