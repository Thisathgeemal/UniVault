/**
 * What makes a portal a portal (Decisions 037 and 038): which backend portal it signs in to, where the API
 * is, where its token lives and what its session looks like. Everything else here is the same for all of them.
 */
import { z } from 'zod';
import type { Language } from './i18n/index.js';

export type Portal = 'issuer' | 'verifier';

export const ROLES = ['admin', 'officer'] as const;
/** A role within a portal. The backend names it per portal ("issuer_admin"): roleSchema() maps it. */
export type Role = (typeof ROLES)[number];

/** The part of a session that every portal has. */
export interface StaffUser {
  id: string;
  email: string;
  displayName: string;
  role: Role;
  /** The language chosen in the staff profile (null = never chosen; Decision 094). Only where the portal reads it. */
  preferredLanguage?: Language | null | undefined;
}

export interface PortalConfig<S extends StaffUser = StaffUser> {
  portal: Portal;
  /** Backend API base URL including /api/v1, without a slash at the end. */
  apiBaseUrl: string;
  /** sessionStorage key of the staff token: one per portal. */
  storageKey: string;
  /** The session as the backend sends it (login and GET /auth/me). Its `portal` is checked before. */
  staffSchema: z.ZodType<S>;
  /** The organisation's name, for the top bar. */
  organisationName: (user: S) => string;
  /**
   * Keep the language in the staff profile (Decision 094): apply `preferredLanguage` at sign-in and save a change
   * (PATCH /auth/me). Without it the choice stays in this browser only.
   */
  languagePreference?: boolean;
}

/** The backend's role names of one portal ("issuer_admin", "issuer_officer") as Role. */
export const roleSchema = (portal: Portal) =>
  z
    .enum([`${portal}_admin`, `${portal}_officer`])
    .transform((role): Role => (role === `${portal}_admin` ? 'admin' : 'officer'));

/** The API base URL from VITE_API_BASE_URL (or the development default), without a slash at the end. */
export const DEFAULT_API_BASE_URL = 'http://localhost:4000/api/v1';
export const apiBaseUrlFrom = (value: string | undefined): string =>
  (value || DEFAULT_API_BASE_URL).replace(/\/+$/, '');
