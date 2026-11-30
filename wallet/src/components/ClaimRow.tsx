import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Image, Pressable, StyleSheet, View } from 'react-native';
import type { ClaimField } from '../credentials/claim-view';
import { LIST_ROW_MIN_HEIGHT } from '../theme';
import { useTheme } from '../theme/use-theme';
import { AppText } from './AppText';
import { Button } from './Button';

export interface ClaimRowProps {
  field: ClaimField;
  /** "Photo of …", for a picture. */
  photoLabel?: string;
  onOpenPhoto?: (uri: string) => void;
  /** Copies `field.copy`; without it nothing can be copied. */
  onCopy?: (text: string) => void;
}

/**
 * One claim: label (14, text-muted) above the value (16), read as "<label>, <value>". An ID number is
 * hidden (announced as "hidden") until Show is pressed; that is this row's own state, so it is hidden
 * again whenever the row goes (the screen was left, the wallet was locked). Everything wraps.
 */
export function ClaimRow({ field, photoLabel, onOpenPhoto, onCopy }: ClaimRowProps) {
  const { t } = useTranslation();
  const theme = useTheme();
  const [revealed, setRevealed] = useState(false);
  const { name, label, lines, masked, note, photo, copy } = field;
  const hidden = masked !== undefined && !revealed;
  const shown = hidden ? masked : lines;
  const value = hidden ? t('detail.hidden') : shown.map(({ text }) => text).join(', ');

  return (
    <View
      testID={`claim-${name}`}
      style={[styles.row, { paddingVertical: theme.space(2), gap: theme.space(1) }]}
    >
      {photo ? (
        <>
          <AppText tone="muted">{label}</AppText>
          <Pressable
            testID={`claim-${name}-photo`}
            accessibilityRole="imagebutton"
            accessibilityLabel={photoLabel}
            accessibilityHint={t('detail.openPhotoHint')}
            onPress={() => onOpenPhoto?.(photo)}
            style={({ pressed }) => [styles.start, { opacity: pressed ? 0.7 : 1 }]}
          >
            <Image
              testID={`claim-${name}-thumbnail`}
              source={{ uri: photo }}
              accessible={false}
              style={{
                width: theme.space(24),
                height: theme.space(24),
                borderRadius: theme.radius.md,
                backgroundColor: theme.colors.surfaceSunken,
              }}
            />
          </Pressable>
        </>
      ) : (
        <View
          testID={`claim-${name}-text`}
          accessible
          accessibilityLabel={[label, value, ...(note ? [note] : [])].join(', ')}
          style={styles.text}
        >
          <AppText tone="muted">{label}</AppText>
          {shown.map((line, index) => (
            <AppText key={index} style={{ paddingLeft: theme.space(3 * line.indent) }}>
              {line.text}
            </AppText>
          ))}
          {note ? <AppText tone="muted">{note}</AppText> : null}
        </View>
      )}
      {masked ? (
        <View style={styles.start}>
          <Button
            variant="text"
            label={t(hidden ? 'detail.show' : 'detail.hide')}
            accessibilityLabel={t(hidden ? 'detail.showLabel' : 'detail.hideLabel', { label })}
            onPress={() => setRevealed(hidden)}
            testID={`claim-${name}-toggle`}
          />
        </View>
      ) : null}
      {copy && onCopy ? (
        <View style={styles.start}>
          <Button
            variant="text"
            icon="copy-outline"
            label={t('detail.copy')}
            accessibilityLabel={t('detail.copyLabel', { label })}
            onPress={() => onCopy(copy)}
            testID={`claim-${name}-copy`}
          />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: LIST_ROW_MIN_HEIGHT, justifyContent: 'center' },
  text: { gap: 2 },
  start: { alignSelf: 'flex-start' },
});
