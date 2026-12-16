/**
 * Expo app configuration for the UniVault wallet.
 *
 * - No secrets here: everything in the app config is readable from the app bundle. Runtime
 *   settings come from EXPO_PUBLIC_* variables (also public; see .env.example).
 * - Colours come from the shared design tokens, never copied. Imported by relative path: Expo
 *   loads this file itself, without the @univault/portal-ui/tokens mapping that Metro,
 *   TypeScript and Jest use (see metro.config.js). It is the source file: no build needed.
 * - `extra.build` is the git commit of the bundle (build-info.ts), for Settings → About; public, and the only
 *   member of `extra`.
 * - Permission texts: iOS shows these strings in its permission dialogs, in the PHONE's language
 *   (`locales`: English and Sinhala from the wallet's own en.ts / si.ts, `nativePrompts.*`;
 *   Decision 092). The base Info.plist value is the English one. Android's dialogs use the
 *   system's own wording; the app explains each permission on screen before asking.
 */
import { darkColors, lightColors } from '../portal-ui/src/tokens.ts';
import { readCommitInfo } from './build-info.ts';
import { en } from './src/i18n/locales/en.ts';
import { si } from './src/i18n/locales/si.ts';
import type { ConfigContext, ExpoConfig } from 'expo/config';

/** Reverse-DNS application id for Android and iOS (`lk` = Sri Lanka). */
export const APP_ID = 'lk.univault.wallet';

export const CAMERA_PERMISSION_TEXT = en.nativePrompts.cameraPermission;
export const FACE_ID_PERMISSION_TEXT = en.nativePrompts.faceIdPermission;

/** The iOS permission texts per language (Expo writes one InfoPlist.strings per entry). */
const iosTexts = (texts: typeof si) => ({
  ios: {
    NSCameraUsageDescription: texts.nativePrompts.cameraPermission,
    NSFaceIDUsageDescription: texts.nativePrompts.faceIdPermission,
  },
});
export const NATIVE_LOCALES = { en: iosTexts(en), si: iosTexts(si) };

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: 'UniVault',
  slug: 'univault-wallet',
  version: '0.1.0',
  scheme: 'univault',
  orientation: 'portrait',
  userInterfaceStyle: 'automatic',
  icon: './assets/images/icon.png',
  ios: {
    bundleIdentifier: APP_ID,
    supportsTablet: false,
    infoPlist: {
      NSCameraUsageDescription: CAMERA_PERMISSION_TEXT,
      NSFaceIDUsageDescription: FACE_ID_PERMISSION_TEXT,
    },
  },
  android: {
    package: APP_ID,
    allowBackup: false,
    adaptiveIcon: {
      foregroundImage: './assets/images/adaptive-icon.png',
      backgroundColor: lightColors.brand,
    },
    permissions: ['android.permission.CAMERA', 'android.permission.USE_BIOMETRIC'],
  },
  plugins: [
    'expo-router',
    'expo-localization',
    'expo-font',
    // Nothing of the wallet (secure store, vault files, preferences) in Android backups or device
    // transfers: our rules replace expo-secure-store's own (Decision 028, credential-vault.md §7).
    // Development and release builds only; Expo Go has its own manifest.
    ['expo-secure-store', { configureAndroidBackup: false }],
    './plugins/with-no-android-backup.js',
    // QR scanning only: no microphone, no video
    [
      'expo-camera',
      {
        cameraPermission: CAMERA_PERMISSION_TEXT,
        microphonePermission: false,
        recordAudioAndroid: false,
      },
    ],
    [
      'expo-splash-screen',
      {
        image: './assets/images/splash-icon.png',
        imageWidth: 160,
        resizeMode: 'contain',
        backgroundColor: lightColors.bg,
        dark: {
          image: './assets/images/splash-icon-dark.png',
          backgroundColor: darkColors.bg,
        },
      },
    ],
  ],
  locales: NATIVE_LOCALES,
  experiments: {
    typedRoutes: false,
  },
  extra: { build: readCommitInfo() },
});
