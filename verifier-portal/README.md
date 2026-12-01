# UniVault Verifier Portal

The web application for staff of organisations that **check** credentials (React 19, Vite 8, TypeScript; the same stack and versions as the
issuer portal). Today: sign-in, session, the application frame, the organisation profile (editable, with preview, signing key and history) and the staff list. Verifications are next.

Looks: [portal-ui](../portal-ui/README.md). Sign-in, session, layout: [portal-core](../portal-core/README.md). Design and flows:
[docs/frontend/verifier-portal.md](../docs/frontend/verifier-portal.md).

## Setup and running

```
cd portal-ui && npm install
cd ../portal-core && npm install
cd ../verifier-portal && npm install
cp .env.example .env          # optional: only needed to change the API URL

cd ../backend && npm run db:seed && npm run dev     # terminal 1: http://localhost:4000
cd ../verifier-portal && npm run dev                # terminal 2: http://localhost:5174
```

**CORS:** the backend's `CORS_ORIGINS` must include `http://localhost:5174` (it does by default and in `backend/.env.example`).

**Seed logins (development only),** from `npm run db:seed`; the password is the one it prints:

| Email                                 | Role    | Organisation                                   |
| ------------------------------------- | ------- | ---------------------------------------------- |
| `admin@lanka-talent-bridge.example`   | admin   | Lanka Talent Bridge Recruitment (Demo)         |
| `officer@lanka-talent-bridge.example` | officer | Lanka Talent Bridge Recruitment (Demo)         |
| `admin@ceylon-mobile.example`         | admin   | Ceylon Mobile House (Demo)                     |
| `officer@ceylon-mobile.example`       | officer | Ceylon Mobile House (Demo)                     |
| `admin@bank-a.example`                | admin   | UniVault Demo Bank (also in the issuer portal) |
| `verifier-officer@bank-a.example`     | officer | UniVault Demo Bank                             |

Issuer-only staff (for example `admin@serendib-trading.example`) get the message of a wrong password.

## Scripts

| Script              | Purpose                                                                                                                             |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `npm run dev`       | Vite dev server on http://localhost:5174 (builds portal-ui and portal-core first)                                                   |
| `npm run build`     | Type-check, production build with the CSP, and a check of the build                                                                 |
| `npm run preview`   | Serves the build on http://localhost:4174                                                                                           |
| `npm run typecheck` | `tsc --noEmit`                                                                                                                      |
| `npm test`          | 95 tests (Vitest, Testing Library, MSW); `npm run test:coverage` fails below 99 / 99 / 99 / 99 %                                    |
| `npm run test:e2e`  | 10 Playwright tests against the real backend on a throwaway database (ports 4101 and 5181; once: `npx playwright install chromium`) |

Run Vitest from PowerShell or cmd, not Git Bash. **Every `VITE_` variable is public:** never put a secret in one.
