/**
 * Holder validation in the browser: the SAME schema files and Ajv configuration as the backend
 * (precompiled at build time) and the same issue mapping and reference rule
 * (@univault/claims-validation), so the portal and POST /holders report the same problems.
 * A test runs the same samples through this and the backend validator and compares them.
 */
import {
  checkExternalRef,
  scriptIssues,
  toClaimIssues,
  type ClaimIssue,
  type ClaimIssueCode,
  type CredentialTypeName,
} from '@univault/claims-validation';
import { i18n } from '@univault/portal-core';
import type { TFunction } from 'i18next';
import { schemas, validators } from 'virtual:claims-validators';
import { EXTERNAL_REF, RECORD_TYPE_OF } from './form-model.js';

/**
 * The portal validator: claims against the credential schema, then the name rule over the schema's free-text
 * claims (Decision 094), issues exactly as the backend.
 */
export function validateClaims(type: CredentialTypeName, claims: unknown): ClaimIssue[] {
  const validate = validators[type];
  return [
    ...(validate(claims) ? [] : toClaimIssues(validate.errors)),
    ...scriptIssues(schemas[type], claims),
  ];
}

/** A problem with a form field (or with no field: path not in the form). */
export interface FieldIssue {
  /** Claim path ("permanent_address.city") or "externalRef". */
  path: string;
  code: ClaimIssueCode | string;
  message: string;
  params?: Record<string, unknown>;
}

/** age_over_18 is the server's: an issue with it is shown on the date of birth. */
const DERIVED_TO_FIELD: Record<string, string> = { age_over_18: 'date_of_birth' };

/**
 * Everything wrong with the form before it is sent: the schema issues (with a placeholder for
 * the server-calculated age_over_18, which the form never asks for) and the reference rule.
 */
export function validateHolderForm(
  type: CredentialTypeName,
  claims: Record<string, unknown>,
  externalRef: string | undefined,
): FieldIssue[] {
  const withDerived = type === 'KYCCredential' ? { ...claims, age_over_18: true } : claims;
  const recordType = RECORD_TYPE_OF[type];
  const reference = checkExternalRef(
    recordType,
    recordType === 'customer' ? externalRef : undefined,
    claims,
  );
  return [...validateClaims(type, withDerived), ...reference.issues];
}

/**
 * The backend's VALIDATION_ERROR details as field issues: "claims." is stripped so the paths
 * match the form's; anything else keeps its path (and ends up in the error summary only).
 */
export function serverFieldIssues(details: unknown): FieldIssue[] {
  if (!Array.isArray(details)) return [];
  return details.flatMap((d): FieldIssue[] => {
    if (!d || typeof d !== 'object') return [];
    const { path, code, message } = d as { path?: unknown; code?: unknown; message?: unknown };
    if (typeof path !== 'string') return [];
    const claimPath = path.startsWith('claims.') ? path.slice('claims.'.length) : path;
    return [
      {
        path: DERIVED_TO_FIELD[claimPath] ?? claimPath,
        code: typeof code === 'string' ? code : 'invalid',
        message: typeof message === 'string' ? message : '',
      },
    ];
  });
}

/** i18n key of a field: address parts share one set of labels ("address_city"). */
export function fieldKey(path: string): string {
  const parts = path.split('.');
  return parts.length > 1 ? `address_${parts[parts.length - 1]}` : path;
}

/** t() with a key built at runtime (the keys are checked by a test against en.ts). */
export const tKey = (t: TFunction, key: string, options?: Record<string, unknown>): string =>
  (t as unknown as (k: string, o?: Record<string, unknown>) => string)(key, options);

type SchemaDisplay = { display?: { claims?: Record<string, Partial<Record<string, string>>> } };

/**
 * A claim's name from the schema files' `x-univault.display` (the names wallets show), in the language or else
 * English: the fallback for a field the locale files do not name (Decision 094).
 */
export function schemaLabel(name: string, language: string): string | undefined {
  for (const schema of Object.values(schemas)) {
    const entry = (schema['x-univault'] as SchemaDisplay | undefined)?.display?.claims?.[name];
    const label = entry?.[language] ?? entry?.en;
    if (label) return label;
  }
  return undefined;
}

/**
 * A field's label: the portal's own words (holders.fields.*), else the schema's name for it (warned in development),
 * else the claim name itself.
 */
export function fieldLabel(t: TFunction, path: string): string {
  const key =
    path === EXTERNAL_REF
      ? 'holders.fields.externalRef.label'
      : `holders.fields.${fieldKey(path)}.label`;
  if (i18n.exists(key)) return tKey(t, key);
  if (import.meta.env.DEV)
    console.warn(`[i18n] no label for "${path}": the schema's name is shown`);
  return schemaLabel(path, i18n.resolvedLanguage ?? i18n.language) ?? path;
}

/**
 * The message for an issue, in the user's language. Pattern problems get the field's own
 * explanation (for the ID number: per document type).
 */
export function issueMessage(
  t: TFunction,
  issue: FieldIssue,
  claims: Record<string, unknown>,
  exists: (key: string) => boolean,
): string {
  const key = fieldKey(issue.path);
  if (issue.code === 'pattern') {
    if (issue.path === 'id_document_number' && typeof claims.id_document_type === 'string') {
      const perType = `holders.fields.id_document_number.patternErrors.${claims.id_document_type}`;
      if (exists(perType)) return tKey(t, perType);
    }
    const own = `holders.fields.${key}.patternError`;
    if (exists(own)) return tKey(t, own);
  }
  if (issue.code === 'required' && issue.path === EXTERNAL_REF) {
    return tKey(t, 'holders.fields.externalRef.requiredError');
  }
  if (issue.code === 'format' && issue.params?.format === 'email') {
    return tKey(t, 'holders.errors.email');
  }
  const generic = `holders.errors.${issue.code}`;
  if (exists(generic)) return tKey(t, generic, issue.params);
  return tKey(t, 'holders.errors.invalid');
}
