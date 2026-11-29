/** The credential types the wallet knows (names as in the issuer portal's credentialTypes). */
export const CREDENTIAL_TYPES = ['EmploymentCredential', 'KYCCredential'] as const;
export type CredentialTypeKey = (typeof CREDENTIAL_TYPES)[number];
