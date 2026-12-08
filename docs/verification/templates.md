# Verification request templates

**Sprint:** S3 · **Requirements:** FR-VER-01, FR-VER-03, NFR-08 · **Decision:**
[040](../dev-log/decisions.md#decision-040-built-in-versioned-verification-templates-that-compile-to-dcql-per-organisation-enablement), [046](../dev-log/decisions.md#decision-046-the-purpose-of-a-request-is-template-defined-and-signed-no-free-text) (purpose shown to holders), [047](../dev-log/decisions.md#decision-047-optional-claims-via-dcql-claim_sets-max-3-default-off-in-wallet) (optional claims)
**Code:** `claims-validation/src/templates.ts` (definitions, DCQL, checks, `purposeClaim()`), `backend/src/services/templates.service.ts` (enablement), `verifier-portal/src/pages/TemplatesPage.tsx`, `wallet/src/verifier/purpose.ts` (the holder's words)
**Tests:** `claims-validation/test/templates.test.ts`, `backend/test/verifier-templates.test.ts`, `verifier-portal/test/templates.test.tsx`, `verifier-portal/e2e/templates.spec.ts`, `wallet/test/purpose.test.ts`

## 1. What a template is

A built-in, versioned list of claims for one purpose. Verifiers choose a template; they cannot write a query. Templates are code
(`@univault/claims-validation/templates`, browser-safe); the database only records which ones an organisation has enabled.

| Member            | Meaning                                                                                               |
| ----------------- | ----------------------------------------------------------------------------------------------------- |
| `id`, `version`   | The id is enabled; the version says what exactly was asked for                                        |
| `name`, `purpose` | English and Sinhala (`purpose` is written for staff: the verifier portal)                             |
| `holderPurpose`   | The purpose in the **holder's** words, English and Sinhala, shown by the wallet (section 4.2)         |
| `credentialTypes` | `vct` values that can answer                                                                          |
| `attributes`      | Claim path, required or optional, and the reason (English and Sinhala); the **label** is the schema's |
| `acceptedIssuers` | `any` (any UniVault issuer of the type), or issuer ids                                                |
| `issuerLabel`     | Only where the issuer is part of the answer ("Employer")                                              |
| `expected`        | Of an attribute: the only value accepted (checked by the policy check, not in the DCQL query)         |

## 2. The templates

### 2.1 `employment-verification` v1

Purpose: to check where a person works and in which position. Credential: `urn:univault:vct:EmploymentCredential:1`. Issuers: any.

| Attribute   | Claim         | Required | Reason                                                               |
| ----------- | ------------- | -------- | -------------------------------------------------------------------- |
| Full name   | `full_name`   | Yes      | To know whose employment it is                                       |
| Employee ID | `employee_id` | Yes      | To name the employment without doubt if the employer has to be asked |
| Designation | `designation` | Yes      | To compare the position with the one that was stated                 |
| Employer    | (no claim)    | –        | The issuer (`iss`, `issuer_name`), always visible: Decision 004      |

### 2.2 `kyc-verification` v1

Purpose: to identify a new customer (customer due diligence). Credential: `urn:univault:vct:KYCCredential:1`. Issuers: any.

| Attribute          | Claim                | Required | Reason                                                    |
| ------------------ | -------------------- | -------- | --------------------------------------------------------- |
| Full name          | `full_name`          | Yes      | To identify the customer                                  |
| ID document type   | `id_document_type`   | Yes      | To know which document the number belongs to              |
| ID document number | `id_document_number` | Yes      | To identify the customer uniquely                         |
| Date of birth      | `date_of_birth`      | Yes      | To tell people of the same name apart                     |
| Nationality        | `nationality`        | Yes      | Required for customer due diligence                       |
| Permanent address  | `permanent_address`  | Yes      | To record the address, as customer due diligence requires |

**Nothing is optional in v1 (decided with the developer, 1 Dec).** All six claims are required by the schema and selectively disclosable, so every KYC credential can answer. The price: a verifier does not see a different current address
(`residential_address`). The address is disclosed as one claim, so no part of it can be asked for.

### 2.2.1 `kyc-verification` v2 (3 Dec 2026, Decision 047)

The claims of v1, **`nationality` optional**: the same claims, none more, so the same id (section 4). The other five stay required.

| Attribute   | Claim         | Required | Reason                                            |
| ----------- | ------------- | -------- | ------------------------------------------------- |
| Nationality | `nationality` | **No**   | Helps customer due diligence; it may be left out. |

Why the nationality: it is in every KYC credential (schema-required) and its own disclosure, and customer due diligence needs it for some banks and not for others; the other five identify the customer and record the address. In the UniVault wallet it is
**off until the holder turns it on** (Decision 047, [mobile-wallet.md](../frontend/mobile-wallet.md) §31.1); the policy check accepts both claim sets (section 3.2).

**No `employment-verification` v2.** The Employment credential's other claims are banned from templates (`department`, `portrait`) or not needed to confirm an employment (`nic_number`, `work_email`, `work_phone`, `work_location`, `employment_type`,
`date_of_joining`); and an optional claim that v1 did not ask for is still asking for **more**, which needs a new id (section 4), not a version.

### 2.3 `age-verification` v1

Purpose: to check that a person is 18 or older, without the date of birth. Credential: `urn:univault:vct:KYCCredential:1`. Issuers: any.

| Attribute | Claim         | Required | Reason                                                      |
| --------- | ------------- | -------- | ----------------------------------------------------------- |
| Over 18   | `age_over_18` | Yes      | The only thing that has to be known: 18 or older, yes or no |

The **Employment credential has neither `age_over_18` nor a date of birth**, so only the KYC credential answers. A test fails when another schema gets the claim and is not listed. `age_over_18` can be `false`: the verifier reads the value.
The attribute has `expected: true` (2 Dec 2026): `verifyPresentationForSession()`'s policy check refuses `false` (`claim_value_not_accepted`,
[presentation-verification.md](presentation-verification.md) §3.5). It changes what is accepted, not what is asked for, so version 1 states it; it is not in the DCQL query.

**Left out of all templates (data minimisation, tested):** `department`, `portrait`, `mobile_number`, `occupation`. Nationality was added on 1 Dec, before v1 was used; from the first use on, asking for more needs a new id (section 4).

### 2.4 Who has enabled what (seed)

| Organisation                    | Enabled                                                           |
| ------------------------------- | ----------------------------------------------------------------- |
| Phone shop (`phone-shop-a`)     | `age-verification`                                                |
| Recruitment agency (`agency-a`) | `employment-verification`                                         |
| Bank (`bank-a`)                 | `kyc-verification`, `employment-verification`, `age-verification` |

Any other organisation: nothing, until an administrator enables it. Enabling concerns the **id**: Bank A's new KYC requests use v2 (the newest version) with no change to the seed; Lanka Talent Bridge (`agency-a`) has no new version to use (section 2.2.1).
v1 stays in the code: sessions stored with v1 are asked and checked with v1.

## 3. DCQL

`toDcqlQuery(template)` gives an OpenID4VP 1.0 query (Final, 9 July 2025):

```json
{
  "credentials": [
    {
      "id": "kyc-verification",
      "format": "dc+sd-jwt",
      "meta": { "vct_values": ["urn:univault:vct:KYCCredential:1"] },
      "claims": [
        { "path": ["full_name"] },
        { "path": ["id_document_type"] },
        { "path": ["id_document_number"] },
        { "path": ["date_of_birth"] },
        { "path": ["nationality"] },
        { "path": ["permanent_address"] }
      ]
    }
  ]
}
```

`employment-verification`: the same shape with `urn:univault:vct:EmploymentCredential:1` and `full_name`, `employee_id`, `designation`. `age-verification`: the KYC type and `age_over_18` only.

### 3.1 Rules used

| Rule                                                                                   | Section           |
| -------------------------------------------------------------------------------------- | ----------------- |
| `credentials` non-empty; `id` of letters, digits, `_` and `-`, unique                  | 6, 6.1            |
| `format` is `dc+sd-jwt`                                                                | B.3.1; HAIP 5.3.2 |
| `meta.vct_values` required, non-empty; several types are alternatives                  | B.3.5             |
| `claims[].path` is a claims path pointer; a claim only once                            | 6.1, 6.3, 7       |
| `claims` without `claim_sets`: all of them are requested                               | 6.4.1             |
| `claims` must be there: without it no selectively disclosable claim is requested       | 6.4.1             |
| Holder binding: `require_cryptographic_holder_binding` is true when left out           | 6.1, B.3          |
| Only the minimal claims for the purpose; the purpose told before the data is collected | 15.4.2, 15.3      |

### 3.2 Optional claims (Decision 047)

Only `kyc-verification` v2 has one. For such a template, **every combination of the optional claims becomes one `claim_sets` entry**, each with all required claims, **the largest first** (the verifier's order of preference, 6.4.1), and every claim gets an `id`
(its path joined with `-`; required with `claim_sets`, 6.3). **At most 3 optional claims** (`MAX_OPTIONAL_ATTRIBUTES`: at most 8 sets): `checkTemplate()` reports more (the backend does not start) and `toDcqlQuery()` refuses it. A template without optional
claims gets no ids and no `claim_sets`: its query is byte for byte what it was (a test pins the three v1 queries as strings).

`kyc-verification` v2:

```json
{
  "credentials": [
    {
      "id": "kyc-verification",
      "format": "dc+sd-jwt",
      "meta": { "vct_values": ["urn:univault:vct:KYCCredential:1"] },
      "claims": [
        { "id": "full_name", "path": ["full_name"] },
        { "id": "id_document_type", "path": ["id_document_type"] },
        { "id": "id_document_number", "path": ["id_document_number"] },
        { "id": "date_of_birth", "path": ["date_of_birth"] },
        { "id": "nationality", "path": ["nationality"] },
        { "id": "permanent_address", "path": ["permanent_address"] }
      ],
      "claim_sets": [
        [
          "full_name",
          "id_document_type",
          "id_document_number",
          "date_of_birth",
          "nationality",
          "permanent_address"
        ],
        [
          "full_name",
          "id_document_type",
          "id_document_number",
          "date_of_birth",
          "permanent_address"
        ]
      ]
    }
  ]
}
```

**Which set is answered:** the UniVault wallet leaves optional claims off until the holder turns them on (mobile-wallet.md §31.1), so it may answer a later set than the first; whether that is what 6.4.1's "SHOULD return the first option it can satisfy" allows is our reading: the holder's
consent decides what the wallet "can" satisfy (verify). **What is accepted:** any listed set and nothing else (presentation-verification.md §3.5).

### 3.3 Issuers are not in the query

`trusted_authorities` (6.1.1) knows X.509 key identifiers (`aki`), ETSI trusted lists and OpenID Federation; UniVault uses none of them, and a verifier has to check the issuer of what it gets anyway. `acceptedIssuers` is applied when a presentation is checked
(next task).

### 3.4 HAIP 1.0

HAIP 1.0 (Final, 24 December 2025) §5 requires DCQL as in OpenID4VP section 6 and `dc+sd-jwt` (§5.3.2): both hold. UniVault is **not HAIP-conformant** elsewhere, among other things: no `x5c` in credentials (§6.1.1), no `x509_hash` client identifier prefix and no `aki` trusted authorities (§5);
the issuers' RS256 is not in its minimum set of algorithms (§7: ES256; an ecosystem may add others).

## 4. Versions

- A released version is never edited; a change is a **new version** of the id. A test pins what each version asks for.
- A new version asks for the same or less (tested). Asking for **more needs a new id**: organisations enabled the old one for what it asked then.
- Enabling concerns the id; requests use the newest version and store id and version, and a session is asked and checked with its stored version (so v1 of `kyc-verification` stays in the code).
- Making a required claim optional asks for the same claims (a new version); adding an optional claim that the version before did not ask for is asking for more (a new id).
- The backend checks every template against the schema files when it starts, and does not start with a claim that a schema does not have, that is not selectively disclosable, or that has no label in both languages.

### 4.1 Changelog

| Date       | Template                  | Change                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ---------- | ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 Dec 2026 | all three, v1             | Released.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 2 Dec 2026 | `age-verification` v1     | Gained the value rule `age_over_18 = true` (`expected: true` on the attribute; checked by the policy check of `verifyPresentationForSession()`, `claim_value_not_accepted`). **No new version:** a version records what is ASKED for, and this asks for exactly the same claim (the DCQL query is unchanged, a test checks it); it only states what the template's purpose already meant (18 or older), so organisations that enabled v1 enabled this. A new version would also have left sessions of v1 accepting `false`. |
| 3 Dec 2026 | all three, v1             | Gained `holderPurpose` (section 4.2), carried as `univault_purpose` in the signed request. **No new version:** display only, not part of the DCQL query (tested); see section 4.2.                                                                                                                                                                                                                                                                                                                                          |
| 3 Dec 2026 | `kyc-verification` v2     | Released (Decision 047): v1's claims with `nationality` optional; its query has two `claim_sets`. The same `holderPurpose` as v1.                                                                                                                                                                                                                                                                                                                                                                                           |
| 3 Dec 2026 | (rule)                    | At most 3 optional claims per template (was 4, no template had one). No template changed; the v1 queries are unchanged (tested byte for byte). No `employment-verification` v2 (section 2.2.1).                                                                                                                                                                                                                                                                                                                             |
| 4 Dec 2026 | `kyc-verification` v1, v2 | Gained `maxStatusAgeSeconds: 60` (Decision 060, section 4.3): the credential status must be at most 60 s old (the platform allows 300 s). **No new version:** policy only, not part of the DCQL query (tested); it refuses more, never asks for more. Synthetic example.                                                                                                                                                                                                                                                    |

### 4.2 The purpose shown to holders (Decision 046)

| Template                     | `holderPurpose` (English)       | Sinhala (needs native-speaker review) |
| ---------------------------- | ------------------------------- | ------------------------------------- |
| `employment-verification` v1 | Confirm your employment details | ඔබගේ රැකියා විස්තර තහවුරු කරන්න             |
| `kyc-verification` v1        | Confirm your identity           | ඔබගේ අනන්‍යතාව තහවුරු කරන්න               |
| `kyc-verification` v2        | Confirm your identity           | ඔබගේ අනන්‍යතාව තහවුරු කරන්න               |
| `age-verification` v1        | Confirm you are 18 or older     | ඔබ වයස අවුරුදු 18 හෝ ඊට වැඩි බව තහවුරු කරන්න |

- **How it reaches the holder:** the signed request object carries `univault_purpose: { template_id, version }` (snake_case, like the other request claims) (an extension claim, [verification-sessions-api.md](../api/verification-sessions-api.md) §3); the wallet looks the pair up in its OWN copy of these words
  (`wallet/src/verifier/purpose.ts` and `purposes.*` in its locales; `wallet/test/purpose.test.ts` fails when they differ from this file). Unknown pair → "Purpose not provided". **No free text**: a verifier names a template, never words.
- **"18 or older", not "over 18":** `age_over_18` is true from the 18th birthday (Decision 005); "over 18" would be wrong for an 18-year-old.
- **Versioning: no new version.** A version records what is **asked for** (section 4: the DCQL query and the claims). `holderPurpose` is display only: it is not in the DCQL query (a test changes it and compares the query), `verifyPresentationForSession()`
  does not read it, and it says in the holder's words what `purpose` already said. Organisations that enabled v1 enabled this purpose. A new version would have made the three templates v2 without asking for anything different, and sessions of v1 would have had no
  words in the wallet. **A later change of the wording** is also no new version, but needs the same change in the wallet (the test) and a changelog line; old wallets show their old words (or "Purpose not provided" for a version they do not know).
- `checkTemplate()` refuses a template without `holderPurpose` in both languages.

### 4.3 Status age limit (Decision 060)

A template may set `maxStatusAgeSeconds`: how old the credential's status may be when a presentation for it is checked. It can only make the platform's limit (`STATUS_MAX_AGE_SECONDS`, default 300 s, Decision 057) **stricter**:

- `checkTemplate()` refuses anything but a whole number from 1 to `PLATFORM_STATUS_MAX_AGE_SECONDS` (300): the backend does not start with such a template (tested: 301, 3600, 0, −5, 59.5, NaN).
- The limit applied is `effectiveStatusMaxAge()` = the smaller of the platform's and the template's, and is stored with every result (`status_max_age_seconds`, Decision 061). A template that somehow said more would still get the platform limit (tested).
- Today: `kyc-verification` v1 and v2 = **60 s** (a synthetic example: a bank relying on a recent status). The others have none and use the platform limit.
- **Versioning: no new version** (section 4.1). A version records what is ASKED for; `maxStatusAgeSeconds` is not in the DCQL query (a test removes it and compares the query), it changes what is accepted, exactly like `expected` (the 2 Dec 2026 line). Both KYC versions
  get it because a session keeps its stored version (Decision 047): a stricter rule for v2 only would have left new sessions of an organisation still on v1 with the looser one. A stricter limit only refuses more, never asks for more, so organisations that enabled the
  id need not enable it again.
- The verifier portal shows it on the template's card ("Credential status: Must be no older than 60 seconds").

## 5. Enabling

Table `organisation_templates` (migration 0015); [verifier-api.md](../api/verifier-api.md) section 6. **No row means not enabled.** `assertTemplateEnabled(organisationId, templateId)` is the one check before a request: unknown → `404 TEMPLATE_NOT_FOUND`; not
enabled, or the organisation may not verify any more → `403 TEMPLATE_NOT_ENABLED`.

**History:** every change is also a row of `organisation_template_events` (migration 0016: organisation, template, on or off, staff member or the seed, time), written in the same transaction and append-only like the other audit tables. Saying the same
again, and disabling what was never enabled, is no change and no entry. The API gives the five newest to both roles (staff names, no addresses); the portal shows them under the switch.

## 6. Limitations

- The purpose is the template's; whether a verifier really uses the data for it, nobody can check. The wallet shows it from a signed id, but a verifier with its own software could name another template's purpose than the claims it asks for
  would suggest: the holder still sees every claim asked for (the review screen), and the platform's own requests always match (one template per session).
- An administrator can enable any template for the organisation: UniVault does not approve it per organisation or sector.
- The history has no version, and for the time before migration 0016 only the last change.
- No custom templates. The Sinhala texts need native-speaker review.
- Optional claims: at most 3 per template; a verifier gets no reason why an optional claim was left out, and must cope without it.
- **`age-verification` reads a value fixed at issuance** (8 Dec 2026, [kyc-age-e2e-test-plan.md](../testing/e2e/kyc-age-e2e-test-plan.md) §8): `age_over_18` is computed by the issuer from the date of birth on the
  day the credential is signed (Decision 005). A credential issued before the 18th birthday says `false` until a new one is issued (the reverse cannot happen). UniVault caps such a credential's expiry at the
  18th birthday, so the `false` never outlives it (afterwards `credential_expired`), and the bank reissues it with `true`; until then the holder cannot prove their age. Only one threshold (18). Future work:
  predicate proofs (ZKP over a signed date of birth), more thresholds (ISO mDL style `age_over_NN`), short-lived batch-issued age credentials. Tested end to end: E2E-AGE-01 / -02 (verification-test-matrix.md §13).
