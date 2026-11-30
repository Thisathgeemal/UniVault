import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { MIN_TOUCH_TARGET } from '../theme';
import { useTheme } from '../theme/use-theme';
import { AppText } from './AppText';
import { Icon } from './Icon';

export interface CollapsibleProps {
  title: string;
  children: ReactNode;
  testID: string;
}

/** A section that is closed until its title is pressed (a button that announces expanded / collapsed). */
export function Collapsible({ title, children, testID }: CollapsibleProps) {
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  return (
    <View testID={testID} style={{ gap: theme.space(2) }}>
      <Pressable
        testID={`${testID}-toggle`}
        accessibilityRole="button"
        accessibilityLabel={title}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        style={({ pressed }) => [styles.title, { gap: theme.space(2), opacity: pressed ? 0.7 : 1 }]}
      >
        <AppText variant="h3" style={styles.text}>
          {title}
        </AppText>
        <Icon
          name={open ? 'chevron-up' : 'chevron-down'}
          size={20}
          color={theme.colors.textMuted}
        />
      </Pressable>
      {open ? children : null}
    </View>
  );
}

const styles = StyleSheet.create({
  title: { minHeight: MIN_TOUCH_TARGET, flexDirection: 'row', alignItems: 'center' },
  text: { flex: 1, flexShrink: 1 },
});
