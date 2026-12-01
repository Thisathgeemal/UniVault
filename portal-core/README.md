# @univault/portal-core

What the UniVault web portals share **besides their looks** (those are in [portal-ui](../portal-ui/README.md)): sign-in, session, API client,
guards, layout, status pages, staff list, dates, i18n and build settings. Used by the issuer portal and the verifier portal (Decision 038).

It is built like portal-ui: compiled with `tsc` to `dist/`, linked with `file:../portal-core`, and built first by each portal's `pre…` scripts.

## Why not in portal-ui

portal-ui has no routes, API calls or text strings, needs only React, and can be used by anything. Everything here needs a router, TanStack
Query, i18next, zod and texts. Two packages keep that rule, and keep portal-ui's tests free of a backend.

## One config per portal

```ts
// src/portal.ts of a portal
export const PORTAL: PortalConfig<Staff> = {
  portal: 'verifier', // which portal the backend signs in to (Decision 037)
  apiBaseUrl: apiBaseUrlFrom(import.meta.env.VITE_API_BASE_URL),
  storageKey: 'univault.verifier-portal.token', // sessionStorage, one key per portal
  staffSchema, // the session as the backend sends it, with roleSchema('verifier')
  organisationName: (user) => user.organisation.name,
};
export const useAuth = () => usePortalAuth<Staff>();
```

| Export                                                                                | Purpose                                                                                                                                                                                                         |
| ------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PortalRoot`, `PortalProvider`, `usePortalAuth`                                       | The session: token in memory and ONE copy in sessionStorage (never localStorage), restore through `GET /auth/me`, end on a session-ending 401 or at `exp`, sign-out. A session of the other portal ends at once |
| `RequireAuth`, `RequireRole`, `PortalLayout`                                          | Session required (the one redirect to `/login?returnTo=`), role required ("Not permitted"), the AppShell with the sidebar of the portal's routes                                                                |
| `PortalRoute`, `canAccess`                                                            | A protected page: path, label key, icon, roles. ONE list per portal for guards and sidebar                                                                                                                      |
| `LoginPage`, `StaffPage`, `NotFoundPage`, `NotPermittedPage`, `RouteErrorPage`        | Shared pages. The login page gets title, subtitle and role tag; the portal comes from the config                                                                                                                |
| `createApiClient`, `ApiError`, `apiErrorMessage`, `loginErrorMessage`, `QueryProblem` | Bearer requests, the backend's error format, plain-language messages                                                                                                                                            |
| `safeReturnTo`, `loginPathFor`, `createTokenStore`, `tokenExpiresAt`                  | Internal paths only; the token's copy; `exp` for timing only                                                                                                                                                    |
| `setupPortalI18n`, `mergeMessages`, `sharedEn`, `sharedSi`, `LanguageSwitcher`        | English and Sinhala: the shared texts plus the portal's own                                                                                                                                                     |
| `PageHeader`, `usePageTitle`, `RouterLink`, `createQueryClient`, `format…`            | Page title and browser tab, links, retry policy, Sri Lanka dates and numbers                                                                                                                                    |
| `@univault/portal-core/vite`: `cspMetaTag`, `PORTAL_BUILD`, `PORTAL_DEDUPE`           | Build settings: the production CSP, chunks, one copy of every library with a context                                                                                                                            |
| `e2e/start-backend.mjs`                                                               | The real backend on a throwaway database, for the portals' Playwright tests                                                                                                                                     |

## Rules

- **Libraries are peer dependencies**, at exactly the portals' versions (a different version would be a second copy, with a second context). A
  portal's `vite.config.ts` must use `resolve: { dedupe: PORTAL_DEDUPE }`.
- A portal's `index.css` needs `@source '../../portal-core/src';`.
- A portal adds `app.roleTag` and its menu labels to the texts; a test checks that every other key used here is in `sharedEn` / `sharedSi`.
- A portal's own `locales/*.ts` import nothing (the wallet's tests read the issuer portal's).
- Nothing here knows an issuer or a verifier page.

## Scripts

```
npm run build | typecheck | test | test:coverage     # 63 tests; thresholds 98 / 94 / 98 / 99
```

Run the tests from PowerShell or cmd, not Git Bash (Sprint 1 Issue 6).
