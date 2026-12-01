/**
 * The profile form: its state, what is sent (only what changed) and the checks made before. The backend decides;
 * these checks only say early what it would refuse (backend/src/routes/verifier.routes.ts).
 */
import {
  IDENTITY_FIELDS,
  PROFILE_FIELDS,
  type ProfileChanges,
  type ProfileField,
  type VerifierProfile,
} from '../api/profile.js';

export type ProfileForm = Record<ProfileField, string>;
export type ProfileErrors = Partial<Record<ProfileField, ProfileProblem>>;
export type ProfileProblem =
  | 'required'
  | 'tooShort'
  | 'tooLong'
  | 'noHtml'
  | 'sinhala'
  | 'url'
  | 'email'
  | 'registration'
  | 'server';

export const REQUIRED_FIELDS: readonly ProfileField[] = ['displayName', 'legalName'];
export const MAX_LENGTH: Record<ProfileField, number> = {
  displayName: 120,
  displayNameSi: 120,
  legalName: 200,
  businessRegistrationNo: 40,
  website: 200,
  privacyPolicyUrl: 200,
  purpose: 200,
  contactEmail: 254,
};

export const formOf = (profile: VerifierProfile): ProfileForm =>
  Object.fromEntries(PROFILE_FIELDS.map((field) => [field, profile[field] ?? ''])) as ProfileForm;

/** Only what differs; an emptied field is removed (null). */
export function changesOf(form: ProfileForm, profile: VerifierProfile): ProfileChanges {
  const changes: ProfileChanges = {};
  for (const field of PROFILE_FIELDS) {
    const value = form[field].trim() || null;
    if (value !== profile[field]) changes[field] = value;
  }
  return changes;
}

export const losesVerification = (changes: ProfileChanges, profile: VerifierProfile): boolean =>
  profile.verificationStatus === 'verified' && IDENTITY_FIELDS.some((field) => field in changes);

/** The host of an https address, or null. */
export function hostOf(value: string): string | null {
  try {
    const url = new URL(value.trim());
    return url.protocol === 'https:' ? url.host : null;
  } catch {
    return null;
  }
}

function problemOf(field: ProfileField, value: string): ProfileProblem | null {
  if (value === '') return REQUIRED_FIELDS.includes(field) ? 'required' : null;
  if (value.length > MAX_LENGTH[field]) return 'tooLong';
  switch (field) {
    case 'website':
    case 'privacyPolicyUrl':
      return hostOf(value)?.includes('.') ? null : 'url';
    case 'contactEmail':
      return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value) ? null : 'email';
    case 'businessRegistrationNo':
      return /^[A-Za-z0-9][A-Za-z0-9 /.-]+$/.test(value) ? null : 'registration';
    default:
      if (value.length < 2) return 'tooShort';
      if (/[<>]/.test(value)) return 'noHtml';
      return field === 'displayNameSi' && !/\p{Script=Sinhala}/u.test(value) ? 'sinhala' : null;
  }
}

export function validateProfile(form: ProfileForm): ProfileErrors {
  const errors: ProfileErrors = {};
  for (const field of PROFILE_FIELDS) {
    const problem = problemOf(field, form[field].trim());
    if (problem) errors[field] = problem;
  }
  return errors;
}

/** The fields a 400 of the backend names. */
export function serverErrors(details: unknown): ProfileErrors {
  const errors: ProfileErrors = {};
  for (const item of Array.isArray(details) ? (details as { path?: unknown }[]) : []) {
    const field = PROFILE_FIELDS.find((name) => name === item.path);
    if (field) errors[field] = 'server';
  }
  return errors;
}
