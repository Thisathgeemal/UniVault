/**
 * "Paste offer link": the same parser as the scanner, for a phone without a usable camera. A screen, not
 * a dialog: it stays below the lock screen. The text (it may hold a one-time code) is only in this
 * screen's state and is cleared as soon as it is used, on blur and on every lock; no autocorrect,
 * autofill or suggestions. The clipboard is read only when the holder taps Paste; if that text is a valid
 * offer and still in the clipboard, it is removed from there (src/offers/clipboard.ts).
 */
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, TextInput, View } from 'react-native';
import { AppText, Button, Screen, useToast } from '../../../src/components';
import { ROUTES } from '../../../src/navigation/routes';
import { clearClipboardIfUnchanged, readClipboardOnPaste } from '../../../src/offers/clipboard';
import { PROBLEM_TEXT } from '../../../src/offers/OfferProblemState';
import { useOfferReader } from '../../../src/offers/use-offer-reader';
import { useLock } from '../../../src/security/app-lock';
import { useTheme } from '../../../src/theme/use-theme';

/** Enough for the parser to see that it is too large; more is never kept. */
const MAX_FIELD_LENGTH = 8 * 1024;

export default function PasteOfferScreen() {
  const { t } = useTranslation();
  const theme = useTheme();
  const router = useRouter();
  const { onLock } = useLock();
  const [text, setText] = useState('');
  const toast = useToast();
  /** The holder tapped Paste for this text (else the clipboard is not touched at all). */
  const fromClipboard = useRef(false);
  /** Changes when the field is forgotten: a clipboard read that is still running is then dropped. */
  const visit = useRef(0);

  const openSummary = useCallback(
    (raw: string) => {
      const clean = fromClipboard.current;
      router.replace(ROUTES.offerSummary); // replaces this screen, so that Back goes to the scanner
      if (!clean) return;
      void clearClipboardIfUnchanged(raw).then((cleared) => {
        if (cleared) toast.show({ message: t('paste.clipboardCleared') });
      });
    },
    [router, t, toast],
  );
  const openRequest = useCallback(() => router.replace(ROUTES.verificationRequest), [router]);
  const { state, read, reset } = useOfferReader(openSummary, openRequest);

  const forget = useCallback(() => {
    visit.current += 1;
    fromClipboard.current = false;
    setText('');
  }, []);
  useFocusEffect(useCallback(() => forget, [forget])); // on blur
  useEffect(() => onLock(forget), [onLock, forget]);

  const change = (next: string) => {
    if (state.kind === 'problem') reset(); // a new text: the old message goes
    setText(next);
  };

  /** Typed, or inserted by the keyboard: no longer the text of the Paste button. */
  const edit = (next: string) => {
    if (next !== text) fromClipboard.current = false;
    change(next);
  };

  const paste = async () => {
    const started = visit.current;
    const found = await readClipboardOnPaste();
    if (visit.current !== started) return; // left the screen, or locked
    if (found.trim() === '') {
      toast.show({ message: t('paste.empty') });
      return;
    }
    change(found.slice(0, MAX_FIELD_LENGTH));
    fromClipboard.current = true;
  };

  const submit = () => {
    const pasted = text;
    setText('');
    read(pasted);
  };

  return (
    <Screen testID="paste-screen">
      <View style={{ gap: theme.space(2) }}>
        <AppText variant="label" nativeID="paste-label">
          {t('paste.label')}
        </AppText>
        <TextInput
          testID="paste-input"
          accessibilityLabel={t('paste.label')}
          accessibilityLabelledBy="paste-label"
          value={text}
          onChangeText={edit}
          editable={state.kind !== 'reading'}
          multiline
          maxLength={MAX_FIELD_LENGTH}
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="off"
          spellCheck={false}
          importantForAutofill="no"
          textContentType="none"
          maxFontSizeMultiplier={2}
          style={[
            styles.input,
            theme.type('body'),
            {
              color: theme.colors.text,
              backgroundColor: theme.colors.surface,
              borderColor: theme.colors.borderStrong,
              borderRadius: theme.radius.md,
              padding: theme.space(3),
              minHeight: theme.space(24),
            },
          ]}
        />
        <AppText tone="muted">{t('paste.hint')}</AppText>
      </View>
      {state.kind === 'problem' ? (
        <AppText
          tone="error"
          accessibilityRole="alert"
          accessibilityLiveRegion="assertive"
          testID="paste-problem"
        >
          {t(`scan.problem.${PROBLEM_TEXT[state.reason]}`)}
        </AppText>
      ) : null}
      <Button
        variant="secondary"
        icon="clipboard-outline"
        label={t('paste.paste')}
        disabled={state.kind === 'reading'}
        onPress={() => void paste()}
        testID="paste-from-clipboard"
      />
      <Button
        label={t('paste.submit')}
        disabled={text.trim() === ''}
        loading={state.kind === 'reading'}
        onPress={submit}
        testID="paste-submit"
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  input: { borderWidth: 1, textAlignVertical: 'top' },
});
