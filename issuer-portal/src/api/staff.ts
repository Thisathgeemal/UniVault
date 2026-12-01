/** The organisation's staff (backend GET /staff). Administrators only, read-only. */
import { z } from 'zod';
import type { ApiClient } from './client.js';

const memberSchema = z.object({
  id: z.string(),
  email: z.string(),
  displayName: z.string(),
  role: z.enum(['admin', 'officer']),
  isActive: z.boolean(),
  lastLoginAt: z.string().nullable(),
  /** Only while the account is locked. */
  lockedUntil: z.string().nullable(),
});
export type StaffMember = z.infer<typeof memberSchema>;

export const STAFF_QUERY_KEY = ['staff'] as const;

export async function fetchStaff(api: ApiClient, signal?: AbortSignal): Promise<StaffMember[]> {
  const body = await api.request<unknown>('/staff', signal ? { signal } : {});
  return z.object({ staff: z.array(memberSchema) }).parse(body).staff;
}
