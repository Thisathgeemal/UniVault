/**
 * English UI strings of the verifier portal (source language), without the shared ones (portal-core).
 * Keep both files in the same shape: a test fails otherwise.
 */
export const en = {
  app: {
    name: 'UniVault Verifier Portal',
    roleTag: 'Verifier portal',
  },
  login: {
    subtitle: 'For staff of organisations that check credentials.',
  },
  nav: {
    newVerification: 'New verification',
    verificationLog: 'Verification log',
    requestTemplates: 'Request templates',
    profile: 'Organisation profile',
  },
  comingSoon: {
    badge: 'Coming soon',
    dashboard: {
      title: 'Your verifications at a glance',
      description: 'How many credentials your organisation has checked, and the latest results.',
    },
    newVerification: {
      title: 'Ask a holder for a credential',
      description:
        'Choose what your organisation needs to know and show a QR code. The holder decides in the wallet what to share.',
    },
    verificationLog: {
      title: 'What your organisation has checked',
      description: 'Every verification with its time and result.',
    },
    requestTemplates: {
      title: 'Requests your organisation uses often',
      description: 'For example only "over 18", or the employer and the job title.',
    },
  },
  profile: {
    note: 'This is how holders will see your organisation.',
    loading: 'Loading the profile…',
    loadFailed: 'The profile could not be loaded.',
    organisation: 'Registered organisation',
    displayName: 'Display name',
    website: 'Website',
    description: 'Description',
    updatedAt: 'Last changed',
    notProvided: 'Not provided',
    neverChanged: 'Never changed',
    newTab: '(opens in a new tab)',
  },
};

export type Messages = typeof en;
