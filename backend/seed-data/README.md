# Seed data (synthetic)

Fictional test records for the UniVault prototype, produced by
`scripts/generate-synthetic-data.mjs`. **No real people or organisations.**

## Regenerate

```
npm run seed:generate
```

Options (pass after `--`, e.g. `npm run seed:generate -- --employees 100`):

| Option        | Default             | Meaning                                                      |
| ------------- | ------------------- | ------------------------------------------------------------ |
| `--employees` | 50                  | Number of employee records                                   |
| `--customers` | 50                  | Number of bank-customer (KYC) records                        |
| `--shared`    | 10                  | People who are both an employee and a customer (same person) |
| `--seed`      | 2026                | Random seed – same seed gives identical output               |
| `--as-of`     | 2026-11-20          | Reference date for ages, joining dates and expiries          |
| `--out`       | `backend/seed-data` | Output folder                                                |

The script validates every record against `docs/schemas/*.schema.json` and
stops with an error if any record fails.

## Files

| File                        | Contents                                                                                                                                                                 |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `issuers.json`              | Two fictional employers and one fictional bank                                                                                                                           |
| `verifiers.json`            | Organisations that verify, with their verifier profiles and the template ids they use (enabled per id: the newest version is used, see below)                            |
| `employees.json`            | Employment credential records (`claims` = credential subject)                                                                                                            |
| `customers.json`            | KYC credential records (`claims` = credential subject)                                                                                                                   |
| `verification-history.json` | **SYNTHETIC verification history** of Lanka Talent Bridge (`agency-a`): 30 final sessions. **Hand-written**, not produced by the generator (keep it when you regenerate) |

Each record:

```
{
  "_synthetic": true,
  "record_id": "EMP-REC-0001",
  "person_id": "P0001",          // same person_id across files = same person
  "issuer_key": "employer-a",
  "credential_type": "EmploymentCredential",
  "claims": { ... }              // exactly what the issuer signs
}
```

## Verification history (synthetic)

`verification-history.json` (`_synthetic: true`, Decision 045) gives the verifier portal's History page something to show: 30 **final** verification sessions of Lanka Talent Bridge (`agency-a`), one per day over the 30 days before `npm run db:seed` runs
(`days_ago` 1–30, `time` in Asia/Colombo), started by its admin (10) and its officer (20):

| Result    | Sessions | Detail                                                                                                                                  |
| --------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| accepted  | 12       | All five checks passed                                                                                                                  |
| rejected  | 8        | `credential_revoked` (2), `invalid_signature`, `wrong_nonce`, `extra_claim`, `credential_expired`, `missing_claim`, `key_binding_stale` |
| declined  | 4        | `access_denied` (3), `wallet_error`                                                                                                     |
| expired   | 3        | Two never opened, one opened by a wallet                                                                                                |
| cancelled | 3        | Two before, one after a wallet opened the request                                                                                       |

26 use Employment verification, 4 Age verification (as if the agency used that template for a while). `src/db/seed-verification-history.ts` writes each with its history entries (`verification_session_events`) and, for accepted and rejected ones, a
`verification_results` row whose checks satisfy the database's CHECK (accepted only with all five passed). **No holder, no claim, no credential, no `verification_disclosures` row** (as after the 24-hour retention). The sessions have fixed ids: running
`npm run db:seed` again adds nothing and keeps their dates. Seeded only when this file is in the data folder (the test fixtures have none).

**Synthetic activity checks (Decision 088):** five checked sessions carry an `anomaly` (the result's anomaly fields and an `anomaly_scored` event right after the verified / rejected one, as the backend writes them; threshold 0.6421 and model `iforest-v1`), so that the verifier portal's
activity check card and history filter show every state: `…001` accepted, suspicious 0.7342 (`hour_of_day`, `org_failure_rate_24h`; admin); `…029` accepted, suspicious 0.8123 (`org_sessions_1h` and two holder fields); `…030` accepted, normal 0.3012; `…002` rejected,
normal 0.2876; `…027` accepted, Not Scored `timeout`. The others have none (as results from before scoring). A label that disagrees with its score is refused by the seed.

## Templates (enabled per id)

`verifiers.json` lists template **ids**; `db:seed` enables them (`organisation_templates`), and new requests use the newest version of each. So Bank A (`bank-a`) uses `kyc-verification` **v2** (nationality optional, Decision 047) with no change to the file;
Lanka Talent Bridge (`agency-a`) keeps `employment-verification` v1 (there is no v2, [templates.md](../../docs/verification/templates.md) §2.2.1). v1 stays in the code: sessions stored with v1, like the synthetic history's, are checked with v1.

KYC records also carry `kyc_verification_date` (an envelope claim) and
`issuance_hints.suggested_valid_until`. The hint applies the expiry rules from
`docs/schemas/credential-schemas.md` §6: 2 years by default, capped at the
18th birthday for minors and at the ID document's expiry.

## Organisations and logins

Accounts made by `npm run db:seed` (development only). One password for all: the default seed password or
`SEED_STAFF_PASSWORD`. An account signs in to the portals in which it has a role.

| Organisation (id)                                      | Verifies           | Email                                 | Issuer portal    | Verifier portal    |
| ------------------------------------------------------ | ------------------ | ------------------------------------- | ---------------- | ------------------ |
| Serendib Trading Company (`employer-a`)                | –                  | `admin@serendib-trading.example`      | `issuer_admin`   | –                  |
|                                                        |                    | `officer@serendib-trading.example`    | `issuer_officer` | –                  |
| Lanka Agro Tools Enterprises (`employer-b`)            | –                  | `admin@lanka-agro-tools.example`      | `issuer_admin`   | –                  |
|                                                        |                    | `officer@lanka-agro-tools.example`    | `issuer_officer` | –                  |
| UniVault Demo Bank (`bank-a`, issues **and** verifies) | Employment (loans) | `admin@bank-a.example`                | `issuer_admin`   | `verifier_admin`   |
|                                                        |                    | `officer@bank-a.example`              | `issuer_officer` | –                  |
|                                                        |                    | `verifier-officer@bank-a.example`     | –                | `verifier_officer` |
| Lanka Talent Bridge Recruitment (`agency-a`)           | Employment         | `admin@lanka-talent-bridge.example`   | –                | `verifier_admin`   |
|                                                        |                    | `officer@lanka-talent-bridge.example` | –                | `verifier_officer` |
| Ceylon Mobile House (`phone-shop-a`)                   | Age (18 or over)   | `admin@ceylon-mobile.example`         | –                | `verifier_admin`   |
|                                                        |                    | `officer@ceylon-mobile.example`       | –                | `verifier_officer` |

The verifiers are seeded as **verified** by UniVault (Decision 039). Running `db:seed` again leaves existing rows as they are, with one exception: an issuer in `verifiers.json` gets the
verifies capability, and its admin the `verifier_admin` role if it has no verifier role (a database seeded before 1 Dec 2026).

## Built-in test cases

- **Multi-issuer holder:** `P0001`–`P0010` appear in both files (one wallet,
  two issuers). Their KYC record names their employer.
- **Under-18 customers:** two records with `age_over_18: false`.
- **ID document types:** NIC (old and new formats), passport, driving licence.
- **Residential address differs from permanent address**, with proof type.
- **One customer with `public_position`** (relevant to PEP checks).
- **New joiners** (< 6 months) are `probationary`.

## How the "fake but realistic" values are made

- **Names:** random combinations from generic Sinhala, Tamil and Muslim name
  lists.
- **Emails:** use the reserved `example.com` and `.example` domains.
- **Phones:** follow a `+94 7X 000 XXXX` test pattern.
- **NIC numbers:** match each record's date of birth and an internal-only
  gender value. The day code counts every year as 366 days, plus 500 for
  females. The check digit is random, so numbers are format-valid but not
  authentic.
- **Gender:** never placed in credential claims.
- **Portraits:** not generated. The issuer portal should use a placeholder
  image.
