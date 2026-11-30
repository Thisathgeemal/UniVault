import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { BackHandler, Image, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme } from '../theme/use-theme';
import { Button } from './Button';

export interface PhotoViewProps {
  uri: string;
  /** "Photo of …" */
  label: string;
  onClose: () => void;
}

/**
 * A credential's photo over the whole screen, with Close (and Android back). NOT a Modal: a Modal would
 * be above the lock screen and the privacy cover.
 */
export function PhotoView({ uri, label, onClose }: PhotoViewProps) {
  const { t } = useTranslation();
  const theme = useTheme();

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose();
      return true;
    });
    return () => subscription.remove();
  }, [onClose]);

  return (
    <SafeAreaView
      testID="photo-view"
      accessibilityViewIsModal
      edges={['left', 'right']}
      style={[
        StyleSheet.absoluteFill,
        { backgroundColor: theme.colors.bg, padding: theme.space(4), gap: theme.space(4) },
      ]}
    >
      <View accessible accessibilityRole="image" accessibilityLabel={label} style={styles.fill}>
        <Image testID="photo-full" source={{ uri }} resizeMode="contain" style={styles.fill} />
      </View>
      <Button
        variant="secondary"
        label={t('detail.closePhoto')}
        onPress={onClose}
        testID="photo-close"
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
