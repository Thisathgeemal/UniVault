/**
 * The holder's setup state (onboarding, privacy acknowledgement, security setup) for the gate
 * (src/onboarding/gate.ts), restored before the first frame (app/_layout.tsx) and changed only
 * through the three actions below. Each action updates the state at once (the gate redirects
 * straight away) and saves it as non-secret preferences; it resolves false when saving failed.
 */
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { loadOnboardingProgress, saveOnboardingCompleted } from '../lib/preferences';
import { ensureInstallation, resetWallet } from '../security/wallet-reset';
import {
  gateRedirect,
  INITIAL_SETUP_STATE,
  PRIVACY_POLICY_VERSION,
  type GateArea,
  type SetupState,
} from './gate';
import { readSecurityStatus } from './security-setup';

export interface SetupApi {
  state: SetupState;
  /** Privacy screen, "Set up security": stores the acknowledgement (now + text version). */
  acknowledgePrivacy: (now?: Date) => Promise<boolean>;
  /**
   * After the PIN flow (and, later, biometrics): re-checks readSecurityStatus() (a PIN
   * verifier and the installation key in the secure store); resolves true when the gate may open the tabs.
   */
  completeSecuritySetup: () => Promise<boolean>;
  /**
   * Diagnostics (development builds only): back to the first onboarding screen; removes the
   * onboarding flags and every secure-store item (resetWallet()).
   */
  resetOnboarding: () => Promise<boolean>;
  /**
   * Reads everything again as at app start and mounts the app anew (locked if a PIN exists), or
   * shows StartupProblem. For a security status that turns out wrong while the app is open; with
   * 'damaged' it goes to Recovery in any case (damage the start-up check cannot see).
   */
  reload: (problem?: 'damaged') => void;
}

const SetupContext = createContext<SetupApi | null>(null);

/**
 * Reads the saved setup state; never rejects. A new installation is wiped first
 * (src/security/wallet-reset.ts); if that cannot be decided or finished now: 'unavailable'.
 */
export async function restoreSetupState(): Promise<SetupState> {
  if (!(await ensureInstallation())) return { ...INITIAL_SETUP_STATE, security: 'unavailable' };
  const progress = await loadOnboardingProgress();
  return { ...progress, security: await readSecurityStatus() };
}

const noReload = () => undefined;

export function SetupProvider({
  initial,
  onReload = noReload,
  children,
}: {
  initial: SetupState;
  /** The root layout's reload (default for tests of single screens: nothing). */
  onReload?: (problem?: 'damaged') => void;
  children: ReactNode;
}) {
  const [state, setState] = useState<SetupState>(initial);

  const acknowledgePrivacy = useCallback(async (now: Date = new Date()) => {
    const privacyAcknowledgement = { at: now.toISOString(), version: PRIVACY_POLICY_VERSION };
    setState((s) => ({ ...s, onboardingCompleted: true, privacyAcknowledgement }));
    return saveOnboardingCompleted(privacyAcknowledgement);
  }, []);

  const completeSecuritySetup = useCallback(async () => {
    const security = await readSecurityStatus();
    if (security === 'damaged' || security === 'unavailable') onReload();
    else setState((s) => ({ ...s, security }));
    return security === 'complete';
  }, [onReload]);

  const resetOnboarding = useCallback(async () => {
    const done = await resetWallet();
    if (done) setState(INITIAL_SETUP_STATE);
    return done;
  }, []);

  const api = useMemo(
    () => ({
      state,
      acknowledgePrivacy,
      completeSecuritySetup,
      resetOnboarding,
      reload: onReload,
    }),
    [state, acknowledgePrivacy, completeSecuritySetup, resetOnboarding, onReload],
  );
  return <SetupContext.Provider value={api}>{children}</SetupContext.Provider>;
}

export function useSetup(): SetupApi {
  const api = useContext(SetupContext);
  if (!api) throw new Error('useSetup() needs a <SetupProvider> above it');
  return api;
}

/** For a layout: null if the holder may be in `area`, else where the gate sends them. */
export function useGateRedirect(area: GateArea): string | null {
  return gateRedirect(useSetup().state, area);
}
