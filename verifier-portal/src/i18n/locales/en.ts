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
    loading: 'Loading the profile…',
    loadFailed: 'The profile could not be loaded.',
    verifiedAt: 'Verified by UniVault on {{time}}.',
    unverified: 'Not verified by UniVault yet. Holders see a warning until it is.',
    readOnly: 'Only administrators can change the profile.',
    notProvided: 'Not provided',
    fields: {
      displayName: 'Display name',
      displayNameSi: 'Display name in Sinhala',
      legalName: 'Legal name',
      businessRegistrationNo: 'Business registration number',
      website: 'Website',
      privacyPolicyUrl: 'Privacy policy',
      purpose: 'Purpose',
      contactEmail: 'Contact email',
    },
    hints: {
      displayName: 'The name holders know you by.',
      displayNameSi: 'Shown to holders who use the wallet in Sinhala.',
      legalName: 'As registered.',
      businessRegistrationNo: 'For UniVault. Holders do not see it.',
      website: 'Starts with https://. Holders see the host.',
      privacyPolicyUrl: 'Starts with https://. Holders can open it.',
      purpose: 'Why you ask holders for data, in one sentence.',
      contactEmail: 'For UniVault. Holders do not see it.',
    },
    problems: {
      required: 'Enter a value.',
      tooShort: 'Use at least 2 characters.',
      tooLong: 'Use at most {{max}} characters.',
      noHtml: 'The characters < and > are not allowed.',
      sinhala: 'Enter the name in Sinhala.',
      url: 'Enter an address that starts with https://.',
      email: 'Enter a valid email address.',
      registration: 'Use letters, digits, spaces and / . - only.',
      server: 'The server did not accept this value.',
    },
    form: {
      label: 'Organisation profile',
      summary: 'There is a problem',
      notice:
        'If you change a name, the legal name or the website, the verified badge is removed until UniVault has verified your organisation again.',
      loses: 'Saving this removes the verified badge until UniVault has verified it again.',
      save: 'Save changes',
      saving: 'Saving…',
      saved: 'The profile was saved.',
      discard: 'Discard changes',
    },
    preview: {
      title: 'How holders will see you',
      language: 'Language of the preview',
      en: 'English',
      si: 'Sinhala',
      noName: 'No name yet',
      noWebsite: 'No website',
      verified: 'Verified by UniVault',
      pending: 'Pending verification',
      privacy: 'Privacy policy',
      fallback: 'Without a Sinhala name, holders see the English one.',
    },
    keys: {
      title: 'Signing key',
      description:
        'Your requests to holders are signed with this key. The private key stays on the server and is never shown.',
      kid: 'Key ID',
      createdAt: 'Created',
      retired: 'Retired keys',
      copy: 'Copy the key ID',
      copied: 'Copied',
      none: 'There is no signing key yet. Create one before you ask holders for credentials.',
      rotate: 'Create a new key',
      rotating: 'Creating…',
      success: 'A new signing key is active.',
      failed: 'The new key could not be created.',
      envMode: 'Keys cannot be created on this server. Ask the server administrator.',
      loadFailed: 'The signing key could not be loaded.',
      confirmTitle: 'Create a new signing key?',
      confirmMessage:
        'New requests are signed with the new key. Open requests that were signed with the current key stop working: create them again.',
      cancel: 'Cancel',
    },
    history: {
      title: 'Change history',
      changed: 'Changed: {{fields}}',
      by: 'by {{name}}',
      verified: 'Verified by UniVault',
      unverified: 'Verification removed',
      none: 'No changes yet.',
      loadFailed: 'The change history could not be loaded.',
    },
  },
};

export type Messages = typeof en;
