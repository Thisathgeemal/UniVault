/**
 * English UI strings of the shared foundation (source language): sign-in, session, errors, header and
 * staff list. A portal adds its own (mergeMessages). Keep both files in the same shape: a test fails otherwise.
 */
export const sharedEn = {
  app: {
    brand: 'UniVault',
  },
  common: {
    loading: 'Loading…',
    tryAgain: 'Try again',
    backToDashboard: 'Back to the dashboard',
    reference: 'Reference: {{requestId}}',
    close: 'Close',
  },
  language: {
    label: 'Language',
    en: 'English',
    si: 'සිංහල',
    /** Development builds only (Decision 094): never saved. */
    pseudo: 'Pseudo (development)',
  },
  login: {
    title: 'Sign in',
    email: 'Email address',
    password: 'Password',
    showPassword: 'Show password',
    hidePassword: 'Hide password',
    submit: 'Sign in',
    submitting: 'Signing in…',
    fieldErrors: {
      emailRequired: 'Enter your email address.',
      emailInvalid: 'Enter a valid email address, like name@example.com.',
      passwordRequired: 'Enter your password.',
      passwordTooLong: 'The password is too long.',
    },
    errors: {
      invalidCredentials: 'The email address or password is not correct.',
      accountLocked:
        'This account is locked after too many failed sign-in attempts. Try again later.',
      accountLockedUntil:
        'This account is locked after too many failed sign-in attempts. Try again after {{time}} (Sri Lanka time).',
      rateLimited:
        'Too many sign-in attempts from this device. Wait a few minutes, then try again.',
      validation: 'Enter a valid email address and your password.',
    },
  },
  session: {
    expired: 'Your session has expired, please sign in again.',
  },
  errors: {
    network: 'Cannot reach the UniVault server. Check your connection and try again.',
    generic: 'Something went wrong. Please try again.',
    rateLimited: 'Too many requests. Wait a minute, then try again.',
    restoreFailed: {
      title: 'We could not load your session',
      message: 'The UniVault server did not respond. Check your connection and try again.',
    },
    pageCrashed: {
      title: 'This page could not be shown',
      message: 'Something went wrong on this page. Reload it, or go back to the dashboard.',
      reload: 'Reload page',
    },
    notFound: {
      title: 'Page not found',
      message: 'The page you asked for does not exist.',
    },
    notPermitted: {
      title: 'Not permitted',
      message: 'Your role does not allow access to this page. Ask an administrator if you need it.',
    },
  },
  header: {
    signOut: 'Sign out',
    account: 'Profile and settings',
    openMenu: 'Open menu',
    closeMenu: 'Close menu',
    skipToContent: 'Skip to main content',
  },
  nav: {
    label: 'Main navigation',
    dashboard: 'Dashboard',
    staff: 'Staff',
    settings: 'Settings',
  },
  roles: {
    admin: 'Administrator',
    officer: 'Officer',
  },
  settings: {
    description: 'Your profile and how this portal looks for you.',
    profile: {
      title: 'Profile',
      name: 'Name',
      email: 'Email',
      role: 'Role',
      organisation: 'Organisation',
    },
    preferences: {
      title: 'Preferences',
      language: 'Language',
      languageHint: 'Used for every page of this portal on this browser.',
      // Portals that keep the choice in the staff profile (Decision 094)
      languageHintProfile:
        'Used for every page of this portal. Saved to your profile, so it follows you to another browser.',
      saved: 'Saved to your profile.',
      saveFailed:
        'The language is used in this browser, but it could not be saved to your profile. Try choosing it again later.',
    },
  },
  staff: {
    description: 'Everyone who may sign in for your organisation.',
    loadFailed: 'The staff list could not be loaded.',
    tableCaption: 'Staff',
    you: '(you)',
    neverSignedIn: 'Never signed in',
    columns: {
      name: 'Name',
      email: 'Email',
      role: 'Role',
      status: 'Account',
      lastLogin: 'Last sign-in',
    },
    statuses: {
      active: 'Active',
      disabled: 'Disabled',
      lockedUntil: 'Locked until {{time}}',
    },
  },
};

export type SharedMessages = typeof sharedEn;
