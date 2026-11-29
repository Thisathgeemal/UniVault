import { CameraView } from 'expo-camera';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../theme/use-theme';

export interface ViewfinderProps {
  torch: boolean;
  /** The text of a QR code. The camera reports the same code many times: the caller takes the first. */
  onCode: (text: string) => void;
  onCameraError: () => void;
}

/**
 * The camera with a frame. Mounted only while scanning (focused, active, unlocked, nothing decoded
 * yet): unmounting it stops the camera. QR codes only; no picture or video is ever taken.
 */
export function Viewfinder({ torch, onCode, onCameraError }: ViewfinderProps) {
  const { t } = useTranslation();
  const theme = useTheme();
  return (
    <View
      testID="viewfinder"
      accessible
      accessibilityRole="image"
      accessibilityLabel={t('scan.viewfinder')}
      style={[styles.box, { backgroundColor: theme.colors.brand, borderRadius: theme.radius.lg }]}
    >
      <CameraView
        testID="camera"
        style={StyleSheet.absoluteFill}
        facing="back"
        enableTorch={torch}
        barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
        onBarcodeScanned={({ data }) => onCode(data)}
        onMountError={onCameraError}
      />
      <View
        pointerEvents="none"
        style={[styles.frame, { borderColor: theme.colors.onBrand, borderRadius: theme.radius.md }]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    width: '100%',
    aspectRatio: 1,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  frame: { width: '70%', aspectRatio: 1, borderWidth: 3 },
});
