import { Pressable, StyleSheet, View } from 'react-native';
import { AppText } from '../components/AppText';
import { Icon } from '../components/Icon';
import { MIN_TOUCH_TARGET } from '../theme';
import { useTheme } from '../theme/use-theme';

export interface FilterChip<T extends string> {
  value: T;
  /** Already translated. */
  label: string;
}

/**
 * A single choice as a wrapping row of chips (the History tab's filters): a radio group with a label, each chip a
 * `radio` with `checked`, at least 44 pt, a tick icon on the selected one (never colour alone) and the same colour
 * pairs as ChoiceList (accent / on-accent selected, surface / text with a strong border otherwise).
 */
export function FilterChips<T extends string>({
  label,
  chips,
  selected,
  onSelect,
  testID,
}: {
  label: string;
  chips: readonly FilterChip<T>[];
  selected: T;
  onSelect: (value: T) => void;
  testID: string;
}) {
  const theme = useTheme();
  return (
    <View style={{ gap: theme.space(1) }}>
      <AppText variant="label" tone="muted">
        {label}
      </AppText>
      <View
        accessibilityRole="radiogroup"
        accessibilityLabel={label}
        testID={testID}
        style={[styles.row, { gap: theme.space(2) }]}
      >
        {chips.map((chip) => {
          const on = chip.value === selected;
          return (
            <Pressable
              key={chip.value}
              accessibilityRole="radio"
              accessibilityLabel={chip.label}
              accessibilityState={{ checked: on }}
              onPress={() => onSelect(chip.value)}
              testID={`${testID}-${chip.value}`}
              style={[
                styles.chip,
                {
                  borderRadius: theme.radius.md,
                  borderColor: on ? theme.colors.accent : theme.colors.borderStrong,
                  backgroundColor: on ? theme.colors.accent : theme.colors.surface,
                  paddingHorizontal: theme.space(3),
                  gap: theme.space(1),
                },
              ]}
            >
              {on ? <Icon name="checkmark" size={16} color={theme.colors.onAccent} /> : null}
              <AppText
                variant="label"
                style={{ color: on ? theme.colors.onAccent : theme.colors.text }}
              >
                {chip.label}
              </AppText>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap' },
  chip: {
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: MIN_TOUCH_TARGET,
    maxWidth: '100%',
  },
});
