# English and Sinhala in the portals

How the issuer and verifier portals are bilingual (Decision 094; the wallet: Decision 092 and
[mobile-wallet.md](../frontend/mobile-wallet.md) §34). Written for developers who add a page or a text to a portal.

## 1. Architecture

| Piece                            | Where                                                      | What it does                                                                                                                |
| -------------------------------- | ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Shared texts ("common")          | `portal-core/src/i18n/locales/en.ts`, `si.ts`              | `sharedEn` / `sharedSi`: sign-in, session, errors, header, shared menu items, roles, Settings, staff list, language names   |
| A portal's texts (the app's own) | `<portal>/src/i18n/locales/en.ts`, `si.ts`                 | `en` / `si`: everything only that portal shows. Import-free files (the wallet's tests and the review scripts read them)     |
| Merge and set-up                 | `<portal>/src/i18n/index.ts`                               | `mergeMessages(shared, own)` = ONE i18next `translation` namespace, typed (`CustomTypeOptions`); `setupI18n()`              |
| i18n helpers                     | `portal-core/src/i18n/index.ts`                            | `setupPortalI18n()`, `portalI18nOptions()`, `storedLanguage()`, `browserLanguage()`, `applyLanguage()`, pseudo-locale       |
| Switcher                         | portal-ui `LanguageSelect`, portal-core `LanguageSwitcher` | A native `<select>` with a hidden label; options carry their own `lang`; on the login page. Settings has radios             |
| Staff profile preference         | `PortalConfig.languagePreference`, `PortalProvider`        | Applied once per session at sign-in; a change while signed in is saved by `PATCH /auth/me` (issuer portal on, verifier off) |
| Dates, times, numbers            | `portal-core/src/lib/format.ts`                            | Asia/Colombo, own Sinhala month names and relative times, `(UTC+05:30)` on request, `Intl` `si-LK` / `en-LK` → `en-GB`      |
| Font                             | `<portal>/src/main.tsx`, `index.css`                       | Noto Sans Sinhala 400 / 600 (@fontsource, woff2, swap); first in `html:lang(si)`                                            |
| Lint                             | `eslint.config.js`                                         | `univault/no-literal-ui-string` on the portal packages                                                                      |

Why one namespace and not separate `common` / `issuer` namespaces: every `t()` call and typed key stays as it is, and the parity tests
already check each file pair. The "common namespace" is portal-core's file pair, the "app namespace" the portal's.

### 1.1 Which language a page starts in

1. A saved choice on this browser (`localStorage` `univault.language`: `en` | `si`, the only thing a portal keeps there).
2. Else the browser's language: any `si*` in `navigator.languages` → Sinhala.
3. Else English.

After sign-in, a portal with `languagePreference` applies the staff profile's `preferredLanguage` once per session (it then becomes this
browser's saved choice too). A profile without one (null) keeps the browser's choice: signing in never writes the profile by itself.
A change made while signed in (Settings, or the switcher where there is one) is saved to the profile; Settings says "Saved to your
profile" or that saving failed (the language still changes on this browser). `<html lang>` follows every change.

### 1.2 Development aids

Only when `import.meta.env.DEV` (inline in `main.tsx`, so the build drops them):

- **Pseudo-locale `en-XA`** ("Pseudo (development)" in the switcher): every English text accented, about 30 % longer and in brackets,
  placeholders, `$t()` nesting and tags kept. Text that is not accented is not translated; text that is cut off is too tight. Never saved.
- **Missing-key warning:** a key missing in the current language logs `[i18n] missing text "<key>" (<languages>): shown in English`.
- **Claim labels:** a holder field without `holders.fields.<name>.label` shows the schema's `x-univault.display` name (in the language,
  else English) and logs a warning.

## 2. Rules

- **No literal UI text in a portal.** Every visible text, `aria-label`, `alt`, title, placeholder and toast goes through `t()`. The lint
  rule fails JSX text with letters, literal text props and attributes, and literal branches of `?:` / `&&` / `||` there. It runs on every
  `.tsx` of issuer-portal, verifier-portal, portal-core and portal-ui and on the portals' own `.ts` (route lists, label helpers). Not on:
  the locale files, portal-core's API modules (developer messages inside `ApiError`, never shown) and portal-ui's token data. An
  exception needs an inline `eslint-disable-next-line univault/no-literal-ui-string -- <why>`; today there are two (a cva variant named
  `text`, an anomaly label code that `ActivityBadge` words).
- **portal-ui stays text-free:** labels are passed in.
- **Every key in en AND si.** New Sinhala text gets `// needs native-speaker review (Decision NNN)`. The tests check key parity, Sinhala
  script in every Sinhala value (names excepted) and identical `{{placeholders}}`.
- **Backend text is never shown.** API errors are mapped from their `code` to local text (`apiErrorMessage()`, the portal's own mapping
  functions); a request id may be shown as a reference.
- **Dates, times, lists and numbers only through `lib/format.ts`** (Chromium has no Sinhala date data).
- **Sinhala data entry:** free-text claims accept Sinhala, Tamil and English letters and their mixes; another alphabet mixed in (Cyrillic,
  Greek look-alikes) is refused with `mixedScripts` by BOTH the portal and the backend (`scriptIssues()` over the schema's
  `x-univault.scriptCheckedFields`; [credential-schemas.md](../schemas/credential-schemas.md)). IDs, codes and e-mail addresses keep
  their ASCII patterns. Sinhala text is stored and signed as typed (ZWJ conjuncts such as ්‍ය kept; the round-trip test checks the bytes).

## 3. Adding a text

1. Add the key to the portal's `src/i18n/locales/en.ts` (or portal-core's when both portals show it), in the group of its screen.
2. Add the same key to `si.ts` with the Sinhala text and the review marker. Keep every `{{placeholder}}`.
3. Use it: `t('group.key')`; for a key built at runtime, `tKey(t, key)` (issuer portal) and a test that the keys exist.
4. `npm run lint` and the portal's `npm test` (parity, script, placeholders).
5. A portal-core text: rebuild portal-core (`npm run build`) before the portals' tests.

A new holder field: its label in `holders.fields.<name>.label` (en, si; a test compares them with the schema's `x-univault.display`); a
free-text field also goes into the schema's `x-univault.scriptCheckedFields`.

## 4. Review

The native-speaker review uses the same package as the wallet ([review-guide.md](review-guide.md)):

```
npm run i18n:export-review                                   # all sheets: wallet, portal-core, issuer-portal
npm run i18n:export-review -- --app issuer-portal            # one sheet
npm run i18n:import-review -- --app issuer-portal --csv <reviewed.csv> [--dry-run]
npm run i18n:import-review -- --app portal-core --csv <reviewed.csv>
```

The sheets are `docs/i18n/review/portal-core-strings.csv|xlsx` (shared texts: both portals) and `issuer-portal-strings.csv|xlsx`; the
screen column names the page. Terms follow [glossary.md](glossary.md). The verifier portal's texts are not in the package yet (TODO).
