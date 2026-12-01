/** The staff of the own organisation in one portal. Administrators only, read-only. */
import { z } from 'zod';
import { roleSchema, type Portal } from '../portal.js';
import type { ApiClient } from './client.js';

/** The backend's staff list of each portal. */
const STAFF_PATHS: Record<Portal, string> = { issuer: '/staff', verifier: '/verifier/staff' };

const memberSchema = (portal: Portal) =>
  z.object({
    id: z.string(),
    email: z.string(),
    displayName: z.string(),
    role: roleSchema(portal),
    isActive: z.boolean(),
    lastLoginAt: z.string().nullable(),
    /** Only while the account is locked. */
    lockedUntil: z.string().nullable(),
  });
export type StaffMember = z.infer<ReturnType<typeof memberSchema>>;

export const STAFF_QUERY_KEY = ['staff'] as const;

export async function fetchStaff(
  api: ApiClient,
  portal: Portal,
  signal?: AbortSignal,
): Promise<StaffMember[]> {
  const body = await api.request<unknown>(STAFF_PATHS[portal], signal ? { signal } : {});
  return z.object({ staff: z.array(memberSchema(portal)) }).parse(body).staff;
}
