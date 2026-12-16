/**
 * @univault/portal-core – what the UniVault web portals share besides their looks (portal-ui): sign-in,
 * session, API client, guards, layout, status pages, staff list, dates and i18n. Configured per portal with
 * ONE PortalConfig (Decision 038).
 */
export {
  apiBaseUrlFrom,
  DEFAULT_API_BASE_URL,
  ROLES,
  roleSchema,
  type Portal,
  type PortalConfig,
  type Role,
  type StaffUser,
} from './portal.js';
export {
  createApiClient,
  SESSION_ENDED_CODES,
  type ApiClient,
  type ApiClientOptions,
  type RequestOptions,
} from './api/client.js';
export { ApiError, NETWORK_ERROR, networkError } from './api/errors.js';
export { loginSchema, type LoginInput } from './api/session.js';
export { fetchStaff, STAFF_QUERY_KEY, type StaffMember } from './api/staff.js';
export {
  ME_QUERY_KEY,
  usePortalAuth,
  type AuthContextValue,
  type AuthNotice,
  type AuthStatus,
} from './auth/auth-context.js';
export { PortalProvider } from './auth/PortalProvider.js';
export { RequireAuth } from './auth/RequireAuth.js';
export { RequireRole } from './auth/RequireRole.js';
export { loginPathFor, safeReturnTo } from './auth/return-to.js';
export { createTokenStore, tokenExpiresAt, type TokenStore } from './auth/session-store.js';
export { LanguageSwitcher } from './components/LanguageSwitcher.js';
export { usePageTitle } from './components/page-title.js';
export { PageHeader } from './components/PageHeader.js';
export { QueryProblem } from './components/QueryProblem.js';
export { RouterLink } from './components/RouterLink.js';
export {
  browserLanguage,
  DEFAULT_LANGUAGE,
  hasPseudoLanguage,
  i18n,
  isLanguage,
  LANGUAGE_STORAGE_KEY,
  mergeMessages,
  portalI18nOptions,
  PSEUDO_LANGUAGE,
  pseudoMessages,
  pseudoText,
  setupPortalI18n,
  sharedEn,
  sharedSi,
  storedLanguage,
  SUPPORTED_LANGUAGES,
  type Language,
  type MergedMessages,
  type PortalI18nOptions,
  type SharedMessages,
} from './i18n/index.js';
export { PortalLayout, type PortalLayoutProps } from './layout/PortalLayout.js';
export { PortalRoot } from './layout/PortalRoot.js';
export { apiErrorMessage, type ApiErrorMessage } from './lib/api-errors.js';
export * from './lib/format.js';
export { loginErrorMessage, type LoginErrorMessage } from './lib/login-errors.js';
export { measureClockOffset, timed, type Timed } from './lib/server-clock.js';
export { useNow } from './lib/use-now.js';
export { LoginPage, type LoginPageProps } from './pages/LoginPage.js';
export { SettingsPage } from './pages/SettingsPage.js';
export { StaffPage } from './pages/StaffPage.js';
export { NotFoundPage, NotPermittedPage, RouteErrorPage } from './pages/StatusPages.js';
export { createQueryClient } from './query-client.js';
export { canAccess, type PortalRoute } from './routes.js';
