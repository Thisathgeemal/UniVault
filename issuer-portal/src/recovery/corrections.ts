/**
 * Detail corrections at approval (Decision 093): the pure helpers of the case page and the corrections editor.
 */
import type { FieldIssue } from '../holders/validation.js';

/** One credential's corrections: claim name → new value, null removes the claim. */
export type ClaimChanges = Record<string, unknown>;

/** The credential's claims with corrections applied (null removes a claim). */
export function withChanges(claims: Record<string, unknown>, changes: ClaimChanges) {
  const merged: Record<string, unknown> = { ...claims };
  for (const [name, value] of Object.entries(changes)) {
    if (value === null) delete merged[name];
    else merged[name] = value;
  }
  return merged;
}

/**
 * The backend's CORRECTION_INVALID details ({ credentialId, path, code, message }[]) → issues per credential, with the
 * form's paths ("claims.x" and "holder.claims.x" → "x").
 */
export function correctionIssues(details: unknown): Record<string, FieldIssue[]> {
  const out: Record<string, FieldIssue[]> = {};
  if (!Array.isArray(details)) return out;
  for (const d of details) {
    if (!d || typeof d !== 'object') continue;
    const { credentialId, path, code, message } = d as Record<string, unknown>;
    if (typeof credentialId !== 'string' || typeof path !== 'string') continue;
    (out[credentialId] ??= []).push({
      path: path.replace(/^(holder\.)?claims\./, ''),
      code: typeof code === 'string' ? code : 'invalid',
      message: typeof message === 'string' ? message : '',
    });
  }
  return out;
}
