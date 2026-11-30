import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View, type ViewStyle } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MAX_READABLE_WIDTH, SCREEN_PADDING, SECTION_GAP } from '../theme';
import { useTheme } from '../theme/use-theme';
import { AppText } from './AppText';

export interface ScreenProps {
  /** Shown as the screen's heading (announced as a header by screen readers). */
  title?: string;
  children: ReactNode;
  /** Scrolls by default, so large OS text sizes never cut content off. */
  scroll?: boolean;
  /** The children are one list that scrolls and lays itself out (SCREEN_CONTENT). */
  list?: boolean;
  testID?: string;
}

/**
 * The layout of a screen's content, for what scrolls by itself (a SectionList's contentContainerStyle):
 * space-4 at the sides and top, space-6 at the bottom, at most 560 pt wide (centred on tablets).
 */
export const SCREEN_CONTENT: ViewStyle = {
  flexGrow: 1,
  width: '100%',
  maxWidth: MAX_READABLE_WIDTH,
  alignSelf: 'center',
  paddingHorizontal: SCREEN_PADDING,
  paddingTop: SCREEN_PADDING,
  paddingBottom: SECTION_GAP,
};

/**
 * A themed, safe-area-aware page with an optional heading (h2, left-aligned). Wallet layout:
 * space-4 at the sides and top, space-6 between sections and at the bottom, content at most
 * 560 pt wide (centred on tablets).
 */
export function Screen({ title, children, scroll = true, list = false, testID }: ScreenProps) {
  const theme = useTheme();
  const content = (
    <View
      testID={testID ? `${testID}-content` : undefined}
      style={[SCREEN_CONTENT, { gap: SECTION_GAP }]}
    >
      {title ? (
        <AppText variant="h2" accessibilityRole="header">
          {title}
        </AppText>
      ) : null}
      {children}
    </View>
  );
  return (
    <SafeAreaView
      edges={['left', 'right']}
      style={[styles.root, { backgroundColor: theme.colors.bg }]}
      testID={testID}
    >
      {list ? (
        children
      ) : scroll ? (
        <ScrollView contentContainerStyle={styles.scroll}>{content}</ScrollView>
      ) : (
        content
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  scroll: { flexGrow: 1 },
});
