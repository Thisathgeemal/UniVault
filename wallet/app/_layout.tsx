/**
 * Root layout: providers for every screen.
 * - i18n: initialised synchronously at import (device language), then the SAVED state is
 *   applied before anything renders (restoreAppState: language, appearance, setup state), so
 *   there is no flash of the wrong language, the wrong theme or the wrong first screen
 * - the gesture root (react-native-gesture-handler: swipe-to-dismiss toasts), safe areas, the appearance (theme: Settings → Appearance or the phone), the setup state for
 *   the gate (src/onboarding/gate.ts), the status bar (follows the theme and the navy header),
 *   Noto Sans and Noto Sans Sinhala (bundled, expo-font), the navigation theme
 * - toasts (ToastProvider), authenticate() with its PIN prompt (AuthenticationProvider), the app
 *   lock (LockProvider: lock screen and privacy cover above the navigator) and an ErrorBoundary
 *   around the navigator. EVERY protected screen sits behind the LockProvider; the unlocked
 *   state is never persisted.
 * If the security data is damaged or the secure store is unavailable (src/onboarding/security-setup.ts),
 * StartupProblem replaces the whole app; useSetup().reload() and its buttons read everything again
 * and mount the app anew (key), so the lock always starts from the saved state.
 * The splash screen stays up until the fonts (or their failure: system font) AND the saved state
 * are ready.
 *
 * The gate lives in the layouts it protects (index, (tabs), onboarding, setup): each one
 * redirects a holder who may not be there, so a typed URL or deep link is handled the same way
 * as the app start.
 */
// One import per weight: the packages' index files require EVERY weight and italic, which would
// put about 20 unused font files (over 10 MB) into the app bundle
import { NotoSans_400Regular } from '@expo-google-fonts/noto-sans/400Regular';
import { NotoSans_500Medium } from '@expo-google-fonts/noto-sans/500Medium';
import { NotoSans_600SemiBold } from '@expo-google-fonts/noto-sans/600SemiBold';
import { NotoSansSinhala_400Regular } from '@expo-google-fonts/noto-sans-sinhala/400Regular';
import { NotoSansSinhala_600SemiBold } from '@expo-google-fonts/noto-sans-sinhala/600SemiBold';
import { useFonts } from 'expo-font';
import { Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ErrorBoundary, ToastProvider } from '../src/components';
import { setupI18n } from '../src/i18n';
import { restoreAppState, type RestoredAppState } from '../src/lib/app-state';
import { useNavigationTheme } from '../src/navigation/navigation-theme';
import { useStackScreenOptions } from '../src/navigation/stack-options';
import { StatusBarProvider } from '../src/navigation/status-bar';
import { SetupProvider } from '../src/onboarding/SetupProvider';
import { StartupProblem } from '../src/onboarding/StartupProblem';
import { LockProvider } from '../src/security/app-lock';
import { AuthenticationProvider } from '../src/security/authenticate';
import { AppearanceProvider } from '../src/theme/appearance';

setupI18n();
void SplashScreen.preventAutoHideAsync().catch(() => undefined);

function RootNavigator() {
  const { t } = useTranslation();
  const screenOptions = useStackScreenOptions();
  const navigationTheme = useNavigationTheme();
  return (
    <ThemeProvider value={navigationTheme}>
      <Stack screenOptions={screenOptions}>
        <Stack.Screen name="index" options={{ headerShown: false }} />
        <Stack.Screen name="onboarding" options={{ headerShown: false }} />
        <Stack.Screen name="setup" options={{ headerShown: false }} />
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="+not-found" options={{ title: t('notFound.title') }} />
      </Stack>
    </ThemeProvider>
  );
}

/** The saved language (applied), appearance and setup state; null until they are read. */
function useRestoredAppState() {
  const [restored, setRestored] = useState<{ state: RestoredAppState; run: number } | null>(null);
  useEffect(() => {
    let active = true;
    void restoreAppState().then((state) => {
      if (active) setRestored({ state, run: 0 });
    });
    return () => {
      active = false;
    };
  }, []);
  const reload = useCallback(async (problem?: 'damaged') => {
    const state = await restoreAppState();
    if (problem) state.setup = { ...state.setup, security: problem };
    setRestored((previous) => ({ state, run: (previous?.run ?? 0) + 1 }));
  }, []);
  return { restored, reload };
}

export default function RootLayout() {
  // The design system's families and weights (names in portal-ui/src/tokens.ts fontFamily)
  const [fontsLoaded, fontError] = useFonts({
    NotoSans_400Regular,
    NotoSans_500Medium,
    NotoSans_600SemiBold,
    NotoSansSinhala_400Regular,
    NotoSansSinhala_600SemiBold,
  });
  const { restored, reload } = useRestoredAppState();
  const ready = (fontsLoaded || fontError !== null) && restored !== null;

  useEffect(() => {
    if (ready) void SplashScreen.hideAsync().catch(() => undefined);
  }, [ready]);

  if (!ready) return null;
  const { state, run } = restored;
  const { security } = state.setup;
  if (security === 'damaged' || security === 'unavailable') {
    return (
      <SafeAreaProvider>
        <AppearanceProvider initial={state.appearance}>
          <StatusBarProvider>
            <StartupProblem status={security} onRetry={() => reload()} />
          </StatusBarProvider>
        </AppearanceProvider>
      </SafeAreaProvider>
    );
  }
  return (
    <GestureHandlerRootView key={run} style={styles.root}>
      <SafeAreaProvider>
        <AppearanceProvider initial={state.appearance}>
          <SetupProvider initial={state.setup} onReload={(problem) => void reload(problem)}>
            <StatusBarProvider>
              <ToastProvider>
                <AuthenticationProvider>
                  <LockProvider initialDelay={state.lockDelay}>
                    <ErrorBoundary>
                      <RootNavigator />
                    </ErrorBoundary>
                  </LockProvider>
                </AuthenticationProvider>
              </ToastProvider>
            </StatusBarProvider>
          </SetupProvider>
        </AppearanceProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({ root: { flex: 1 } });
