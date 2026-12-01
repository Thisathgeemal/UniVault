/** Shared validation schemas for route parameters. */
import { z } from 'zod';

export const issuerIdParams = z.object({
  issuerId: z
    .string()
    .regex(/^[a-z0-9-]{3,40}$/, 'must be 3–40 lowercase letters, digits or hyphens'),
});

/** A verifier is an organisation: the same ids. */
export const verifierIdParams = z.object({ verifierId: issuerIdParams.shape.issuerId });

export const credentialIdParams = z.object({
  credentialId: z.uuid('must be a UUID'),
});

/**
 * The batch status request: 1 to 50 different credential ids and the wallet's nonce. No message contains
 * an id or the nonce.
 */
export const MAX_STATUS_IDS = 50;
export const credentialIdsBody = z.object({
  // Base64URL of 16 to 64 bytes; returned in the signed answer, never stored or logged
  nonce: z
    .string()
    .regex(/^[A-Za-z0-9_-]{22,86}$/, 'must be 16 to 64 bytes in Base64URL')
    .refine((nonce) => nonce.length % 4 !== 1, 'must be Base64URL'),
  credentialIds: z
    .array(z.uuid('must be a UUID'))
    .min(1)
    .max(MAX_STATUS_IDS)
    .refine(
      (ids) => new Set(ids.map((id) => id.toLowerCase())).size === ids.length,
      'must not contain duplicates',
    ),
});

/** Of a verification session, for the verifier's staff. */
export const verificationSessionParams = z.object({
  sessionId: z.uuid('must be a UUID'),
});
/** In request_uri and response_uri: 32 bytes. */
export const verificationHandleParams = z.object({
  handle: z.string().regex(/^[A-Za-z0-9_-]{43}$/, 'is not a verification address'),
});

export const credentialTypeSchema = z.enum(['EmploymentCredential', 'KYCCredential']);
