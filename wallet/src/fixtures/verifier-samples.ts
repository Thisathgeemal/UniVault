/**
 * Synthetic verifier identities for the UI kit (development builds only). The cast is the only place outside
 * src/verifier that makes one: these were signed by nobody and are shown nowhere else.
 */
import type { IdentityResult, VerifierIdentity } from '../verifier/verifier-identity';

const identity = {
  verifierId: 'https://platform.example/api/v1/verifiers/sample',
  displayName: 'Sample Recruitment (Demo)',
  displayNameSi: 'නියැදි බඳවා ගැනීම් (ආදර්ශන)',
  legalName: 'Sample Recruitment (Private) Limited (Demo)',
  host: 'sample-recruitment.example',
  purpose: 'To check where you work before a job interview.',
  privacyPolicyUrl: 'https://sample-recruitment.example/privacy',
  isVerified: true,
  keys: [],
} as unknown as VerifierIdentity;

export const VERIFIER_SAMPLES: {
  id: 'verified' | 'unverified' | 'invalid';
  result: IdentityResult;
}[] = [
  { id: 'verified', result: { ok: true, identity } },
  { id: 'unverified', result: { ok: true, identity: { ...identity, isVerified: false } } },
  { id: 'invalid', result: { ok: false, problem: 'invalid' } },
];
