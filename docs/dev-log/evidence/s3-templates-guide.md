# Evidence guide: request templates (S3)

What to do for each screenshot (Decision 040, [templates.md](../../verification/templates.md)). Save each one in this folder under the file name given.

## Before you start

1. `cd backend; npm run db:seed; npm run dev` (http://localhost:4000; `db:seed` also applies migrations 0015 and 0016 and the default templates) and `cd verifier-portal; npm run dev` (http://localhost:5174).
2. Logins (synthetic, **development only**): `admin@lanka-talent-bridge.example`, `admin@ceylon-mobile.example`, `verifier-officer@bank-a.example`.
3. Never show a password.

## Screenshots

| #   | File name                  | What to do                                       | What must be visible                                                                   |
| --- | -------------------------- | ------------------------------------------------ | -------------------------------------------------------------------------------------- |
| 1   | `s3-templates-agency.png`  | Sign in as the agency's admin, Request templates | Three cards; Employment "Enabled", the other two "Not enabled"                         |
| 2   | `s3-templates-reason.png`  | Open "Designation" in the employment card        | The Required badge and the reason; "Employer: Shown as the issuer of the credential"   |
| 3   | `s3-templates-dcql.png`    | Open Technical details of the age card           | The DCQL query with only `age_over_18`                                                 |
| 4   | `s3-templates-enable.png`  | Switch "Use this template" of the age card on    | The confirmation and the badge "Enabled"                                               |
| 5   | `s3-templates-disable.png` | Switch it off again                              | "… is no longer enabled." and "Not enabled"                                            |
| 6   | `s3-templates-shop.png`    | Sign in as the phone shop's admin                | Only Age verification is enabled                                                       |
| 7   | `s3-templates-officer.png` | Sign in as the bank's officer                    | All three enabled, no switches, "Only administrators can enable or disable templates." |
| 8   | `s3-templates-sinhala.png` | Language: Sinhala                                | Names, reasons and schema labels in Sinhala                                            |
| 9   | `s3-templates-tests.png`   | `cd claims-validation; npm test`                 | All tests passed (59)                                                                  |
| 10  | `s3-templates-history.png` | Switch a template on and off as an administrator | Under the switch: Disabled, Enabled, with name and time                                |
