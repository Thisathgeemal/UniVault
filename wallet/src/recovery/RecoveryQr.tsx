/**
 * The recovery request code as a QR code (Decision 091): encoded on the phone (qrcode 1.5.4, the portals' version; no
 * network), drawn with react-native-svg, dark modules on the light surface in light AND dark mode (scanners expect dark
 * on light), with a 4-module quiet zone. It carries ONLY the public code (RQ-XXXX-XXXX): what the holder reads out to
 * staff anyway; never a key, an id or an offer.
 */
import { lightColors } from '@univault/portal-ui/tokens';
import QRCode from 'qrcode';
import { useMemo } from 'react';
import { View } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';

export const QR_QUIET_ZONE = 4;

/** One SVG path for the dark modules, offset by the quiet zone (one unit = one module). */
export function qrPathOf(value: string): { side: number; path: string } {
  const { modules } = QRCode.create(value, { errorCorrectionLevel: 'M' });
  const parts: string[] = [];
  for (let row = 0; row < modules.size; row += 1) {
    for (let column = 0; column < modules.size; column += 1) {
      if (modules.get(row, column))
        parts.push(`M${column + QR_QUIET_ZONE} ${row + QR_QUIET_ZONE}h1v1h-1z`);
    }
  }
  return { side: modules.size + 2 * QR_QUIET_ZONE, path: parts.join('') };
}

export interface RecoveryQrProps {
  value: string;
  /** The accessible name: what it is for, never the encoded value. */
  label: string;
  size?: number;
  testID?: string;
}

export function RecoveryQr({ value, label, size = 200, testID }: RecoveryQrProps) {
  const { side, path } = useMemo(() => qrPathOf(value), [value]);
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={label} testID={testID}>
      <Svg width={size} height={size} viewBox={`0 0 ${side} ${side}`}>
        <Rect x={0} y={0} width={side} height={side} fill={lightColors.surface} />
        <Path d={path} fill={lightColors.text} />
      </Svg>
    </View>
  );
}
