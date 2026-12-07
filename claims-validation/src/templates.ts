/**
 * The built-in verification templates (Decision 040, docs/verification/templates.md): what a verifier may
 * ask a holder for, why, and the DCQL query that asks for it (OpenID4VP 1.0, section 6).
 *
 * Templates are code. A change of one is a NEW VERSION (append it, keep the old one), and a new version of an
 * id may only ask for the same or less: organisations enabled the id, so asking for more needs a new id that
 * somebody enables again. test/templates.test.ts holds the released versions against both rules.
 *
 * Browser-safe: nothing is imported at runtime. Labels are not here but in the schema files
 * (x-univault.display); a claim path that a schema does not have is a problem of checkTemplate().
 *
 * Sinhala texts need native-speaker review (every `si` in this file, 1 Dec 2026).
 */
import type { CredentialTypeName } from './index.js';

export interface TemplateText {
  en: string;
  si: string;
}

export interface TemplateAttribute {
  /** Claims path pointer (OpenID4VP 1.0, section 7) of the claim in the credential. */
  path: readonly [string, ...string[]];
  required: boolean;
  /** Why it is asked for. */
  reason: TemplateText;
  /**
   * The only value the verifier accepts (checked by whoever checks a presentation: the policy check of
   * verifyPresentationForSession(), docs/verification/presentation-verification.md). Not in the DCQL query: it changes what is
   * accepted, never what is asked for, so it may be stated for a released version.
   */
  expected?: string | number | boolean;
}

export interface VerificationTemplate {
  id: string;
  version: number;
  name: TemplateText;
  /** What the verifier uses the answer for (for staff: the verifier portal). */
  purpose: TemplateText;
  /**
   * The purpose in the holder's words, shown by the wallet before anything is shared (Decision 046). Display only: not
   * in the DCQL query, so it may be stated for a released version (docs/verification/templates.md §4). The wallet ships
   * its own copy of every one (wallet/src/verifier/purpose.ts, a test compares them) and shows it for the
   * `univault_purpose` claim of the signed request: a verifier names a template, never a text.
   */
  holderPurpose: TemplateText;
  /** The credential types that answer it: vct values (a test compares them with the schema files). */
  credentialTypes: readonly string[];
  attributes: readonly TemplateAttribute[];
  /** Issuer ids, or any issuer that UniVault knows. Checked by the verifier: DCQL cannot say it here. */
  acceptedIssuers: 'any' | readonly string[];
  /** Set when the issuer itself is part of the answer: what it is called (it is no claim). */
  issuerLabel?: TemplateText;
  /**
   * How old the credential's status may be, in seconds, for this template (Decision 060): STRICTER than the platform's
   * STATUS_MAX_AGE_SECONDS, never looser. The limit applied is the smaller of the two (and is stored with the result).
   * Policy only, like `expected`: not in the DCQL query, so it changes what is accepted, never what is asked for
   * (templates.md §4.1). A whole number from 1 to PLATFORM_STATUS_MAX_AGE_SECONDS: checkTemplate() refuses anything else.
   */
  maxStatusAgeSeconds?: number;
}

/**
 * The platform's maximum status age (the default of the backend's STATUS_MAX_AGE_SECONDS, Decision 057): no template may
 * allow an older status. A template's own limit must be at most this (checkTemplate(), the backend does not start
 * otherwise); a deployment that sets STATUS_MAX_AGE_SECONDS lower gets the lower limit (the smaller one is applied).
 */
export const PLATFORM_STATUS_MAX_AGE_SECONDS = 300;

const EMPLOYMENT_VCT = 'urn:univault:vct:EmploymentCredential:1';
const KYC_VCT = 'urn:univault:vct:KYCCredential:1';

/** Every released version, oldest first. Never edit a released one. */
export const VERIFICATION_TEMPLATES: readonly VerificationTemplate[] = [
  {
    id: 'employment-verification',
    version: 1,
    name: { en: 'Employment verification', si: 'රැකියා සත්‍යාපනය' },
    purpose: {
      en: 'To check where a person works and in which position.',
      si: 'පුද්ගලයෙකු සේවය කරන ස්ථානය සහ තනතුර පරීක්ෂා කිරීමට.',
    },
    holderPurpose: {
      en: 'Confirm your employment details',
      si: 'ඔබගේ රැකියා විස්තර තහවුරු කරන්න',
    },
    credentialTypes: [EMPLOYMENT_VCT],
    attributes: [
      {
        path: ['full_name'],
        required: true,
        reason: {
          en: 'To know whose employment it is.',
          si: 'රැකියාව අයත් පුද්ගලයා කවුදැයි දැන ගැනීමට.',
        },
      },
      {
        path: ['employee_id'],
        required: true,
        reason: {
          en: 'To name the employment without doubt if the employer has to be asked.',
          si: 'සේවා යෝජකයාගෙන් විමසීමට සිදු වුවහොත් රැකියාව නිවැරදිව හඳුනා ගැනීමට.',
        },
      },
      {
        path: ['designation'],
        required: true,
        reason: {
          en: 'To compare the position with the one that was stated.',
          si: 'ප්‍රකාශ කළ තනතුර සමඟ සැසඳීමට.',
        },
      },
    ],
    acceptedIssuers: 'any',
    issuerLabel: { en: 'Employer', si: 'සේවා යෝජකයා' },
  },
  {
    id: 'kyc-verification',
    version: 1,
    name: { en: 'KYC verification', si: 'KYC සත්‍යාපනය' },
    purpose: {
      en: 'To identify a new customer (customer due diligence).',
      si: 'නව පාරිභෝගිකයෙකු හඳුනා ගැනීමට (පාරිභෝගික නිසි විමසුම).',
    },
    holderPurpose: { en: 'Confirm your identity', si: 'ඔබගේ අනන්‍යතාව තහවුරු කරන්න' },
    credentialTypes: [KYC_VCT],
    attributes: [
      {
        path: ['full_name'],
        required: true,
        reason: { en: 'To identify the customer.', si: 'පාරිභෝගිකයා හඳුනා ගැනීමට.' },
      },
      {
        path: ['id_document_type'],
        required: true,
        reason: {
          en: 'To know which document the number belongs to.',
          si: 'අංකය අයත් ලේඛනය කුමක්දැයි දැන ගැනීමට.',
        },
      },
      {
        path: ['id_document_number'],
        required: true,
        reason: {
          en: 'To identify the customer uniquely.',
          si: 'පාරිභෝගිකයා අනන්‍යව හඳුනා ගැනීමට.',
        },
      },
      {
        path: ['date_of_birth'],
        required: true,
        reason: {
          en: 'To tell people of the same name apart.',
          si: 'එකම නම ඇති පුද්ගලයන් වෙන් කර හඳුනා ගැනීමට.',
        },
      },
      {
        path: ['nationality'],
        required: true,
        reason: {
          en: 'Required for customer due diligence.',
          si: 'පාරිභෝගික නිසි විමසුම සඳහා අවශ්‍ය වේ.',
        },
      },
      {
        path: ['permanent_address'],
        required: true,
        reason: {
          en: 'To record the address, as customer due diligence requires.',
          si: 'පාරිභෝගික නිසි විමසුමට අවශ්‍ය පරිදි ලිපිනය සටහන් කිරීමට.',
        },
      },
    ],
    acceptedIssuers: 'any',
    // Decision 060 (4 Dec 2026, synthetic example): a bank relies on a status at most a minute old. Policy only: no
    // new version (templates.md §4.1 changelog)
    maxStatusAgeSeconds: 60,
  },
  {
    id: 'age-verification',
    version: 1,
    name: { en: 'Age verification (18+)', si: 'වයස සත්‍යාපනය (18+)' },
    purpose: {
      en: 'To check that a person is 18 or older, without the date of birth.',
      si: 'උපන් දිනය නොමැතිව, පුද්ගලයෙකු වයස අවුරුදු 18 හෝ ඊට වැඩි දැයි පරීක්ෂා කිරීමට.',
    },
    // "18 or older", not "over 18": age_over_18 is true from the 18th birthday (Decision 005)
    holderPurpose: {
      en: 'Confirm you are 18 or older',
      si: 'ඔබ වයස අවුරුදු 18 හෝ ඊට වැඩි බව තහවුරු කරන්න',
    },
    credentialTypes: [KYC_VCT],
    attributes: [
      {
        path: ['age_over_18'],
        required: true,
        reason: {
          en: 'The only thing that has to be known: 18 or older, yes or no.',
          si: 'දැනගත යුතු එකම දේ: වයස අවුරුදු 18 හෝ ඊට වැඩිද යන්න.',
        },
        // age_over_18 may be false (Decision 005): a holder under 18 answers truthfully and is refused
        expected: true,
      },
    ],
    acceptedIssuers: 'any',
  },
  {
    id: 'kyc-verification',
    version: 2,
    name: { en: 'KYC verification', si: 'KYC සත්‍යාපනය' },
    purpose: {
      en: 'To identify a new customer (customer due diligence).',
      si: 'නව පාරිභෝගිකයෙකු හඳුනා ගැනීමට (පාරිභෝගික නිසි විමසුම).',
    },
    holderPurpose: { en: 'Confirm your identity', si: 'ඔබගේ අනන්‍යතාව තහවුරු කරන්න' },
    credentialTypes: [KYC_VCT],
    attributes: [
      {
        path: ['full_name'],
        required: true,
        reason: { en: 'To identify the customer.', si: 'පාරිභෝගිකයා හඳුනා ගැනීමට.' },
      },
      {
        path: ['id_document_type'],
        required: true,
        reason: {
          en: 'To know which document the number belongs to.',
          si: 'අංකය අයත් ලේඛනය කුමක්දැයි දැන ගැනීමට.',
        },
      },
      {
        path: ['id_document_number'],
        required: true,
        reason: {
          en: 'To identify the customer uniquely.',
          si: 'පාරිභෝගිකයා අනන්‍යව හඳුනා ගැනීමට.',
        },
      },
      {
        path: ['date_of_birth'],
        required: true,
        reason: {
          en: 'To tell people of the same name apart.',
          si: 'එකම නම ඇති පුද්ගලයන් වෙන් කර හඳුනා ගැනීමට.',
        },
      },
      {
        // v2 (Decision 047): optional. The holder decides; a bank that needs it asks for it another way
        path: ['nationality'],
        required: false,
        reason: {
          en: 'Helps customer due diligence; it may be left out.',
          si: 'පාරිභෝගික නිසි විමසුමට උපකාරී වේ; එය ඉවත් කළ හැක.',
        },
      },
      {
        path: ['permanent_address'],
        required: true,
        reason: {
          en: 'To record the address, as customer due diligence requires.',
          si: 'පාරිභෝගික නිසි විමසුමට අවශ්‍ය පරිදි ලිපිනය සටහන් කිරීමට.',
        },
      },
    ],
    acceptedIssuers: 'any',
    // Decision 060 (4 Dec 2026, synthetic example): a bank relies on a status at most a minute old. Policy only: no
    // new version (templates.md §4.1 changelog)
    maxStatusAgeSeconds: 60,
  },
];

/** The newest version of every template. */
export function currentTemplates(
  all: readonly VerificationTemplate[] = VERIFICATION_TEMPLATES,
): VerificationTemplate[] {
  return [...new Map(all.map((template) => [template.id, template])).values()];
}

/** A template by id: the newest version, or the given one. */
/**
 * THE status age limit of a verification with this template (Decision 060): the platform's limit, or the template's own
 * when it is stricter. Never more than the platform allows, whatever the template says.
 */
export function effectiveStatusMaxAge(
  platformMaxSeconds: number,
  template: Pick<VerificationTemplate, 'maxStatusAgeSeconds'>,
): number {
  const own = template.maxStatusAgeSeconds;
  return own !== undefined && own < platformMaxSeconds ? own : platformMaxSeconds;
}

export function findTemplate(
  id: string,
  version?: number,
  all: readonly VerificationTemplate[] = VERIFICATION_TEMPLATES,
): VerificationTemplate | undefined {
  return all.filter((t) => t.id === id && (version === undefined || t.version === version)).at(-1);
}

// ---------------------------------------------------------------------------
// The purpose of a request (Decision 046)

/**
 * UniVault's extension claim of a signed request object: WHICH template's purpose applies, never its text. Not an
 * OpenID4VP parameter; wallets that do not know it ignore it (OpenID4VP 1.0 §5: unknown parameters are ignored).
 */
export const PURPOSE_CLAIM = 'univault_purpose';

/** snake_case, like the other claims of a request object. */
export interface PurposeClaim {
  template_id: string;
  version: number;
}

/** The value of `univault_purpose` for a request made from this template. */
export const purposeClaim = ({ id, version }: VerificationTemplate): PurposeClaim => ({
  template_id: id,
  version,
});

// ---------------------------------------------------------------------------
// DCQL (OpenID4VP 1.0, section 6)

export interface DcqlClaimsQuery {
  /** Only with claim_sets (section 6.3: required then, optional otherwise). */
  id?: string;
  path: string[];
}
export interface DcqlCredentialQuery {
  id: string;
  format: 'dc+sd-jwt';
  meta: { vct_values: string[] };
  claims: DcqlClaimsQuery[];
  claim_sets?: string[][];
}
export interface DcqlQuery {
  credentials: DcqlCredentialQuery[];
}

/**
 * Every optional attribute doubles the number of claim sets (Decision 047): at most 3, so at most 8 sets. A template
 * with more is a problem of checkTemplate() (the backend does not start) and toDcqlQuery() refuses it.
 */
export const MAX_OPTIONAL_ATTRIBUTES = 3;

const claimId = (path: readonly string[]) => path.join('-');

/**
 * The query of a template: one credential of one of its types, with its claims. Holder binding is required,
 * which is the default (section 6.1). acceptedIssuers is not in it: the trusted_authorities types (section
 * 6.1.1) need X.509, trusted lists or OpenID Federation, and a verifier has to check the issuer anyway.
 *
 * Optional attributes become claim_sets (Decision 047): ONE set per combination of optional attributes, each with all
 * required claims, every claim with an id. The set with most claims comes first: the verifier's preference (section
 * 6.4.1). Which set is answered is the holder's choice in the UniVault wallet (optional claims are off until the holder
 * turns them on); the policy check accepts any listed set and nothing else (presentation-verification.md §3.5).
 * Without optional attributes there are no ids and no claim_sets: the query of such a template is unchanged.
 */
export function toDcqlQuery(template: VerificationTemplate): DcqlQuery {
  const required = template.attributes.filter((a) => a.required);
  const optional = template.attributes.filter((a) => !a.required);
  if (required.length === 0) throw new Error('no required attribute');
  if (optional.length > MAX_OPTIONAL_ATTRIBUTES)
    throw new Error(`more than ${MAX_OPTIONAL_ATTRIBUTES} optional attributes`);
  const claimSets = optional
    .reduce<TemplateAttribute[][]>(
      (sets, attribute) => sets.flatMap((set) => [[...set, attribute], set]),
      [[]],
    )
    .sort((a, b) => b.length - a.length)
    .map((set) =>
      template.attributes
        .filter((a) => a.required || set.includes(a))
        .map(({ path }) => claimId(path)),
    );
  return {
    credentials: [
      {
        id: template.id,
        format: 'dc+sd-jwt',
        meta: { vct_values: [...template.credentialTypes] },
        claims: template.attributes.map(({ path }) => ({
          ...(optional.length > 0 ? { id: claimId(path) } : {}),
          path: [...path],
        })),
        ...(optional.length > 0 ? { claim_sets: claimSets } : {}),
      },
    ],
  };
}

// ---------------------------------------------------------------------------
// Templates and schema files

/** What a template needs to know of a schema file. */
export interface TemplateSchema {
  vct: string;
  claims: readonly string[];
  selectivelyDisclosable: readonly string[];
  display: {
    name: Record<string, string>;
    claims: Record<string, Record<string, string> | undefined>;
  };
}
export type TemplateSchemas = Record<CredentialTypeName, TemplateSchema>;

/** Of a schema file as read from docs/schemas. */
export function templateSchemaOf(file: Record<string, unknown>): TemplateSchema {
  const meta = file['x-univault'] as Omit<TemplateSchema, 'claims'>;
  return {
    vct: meta.vct,
    claims: Object.keys(file.properties as Record<string, unknown>),
    selectivelyDisclosable: meta.selectivelyDisclosable,
    display: meta.display,
  };
}

const schemaOf = (vct: string, schemas: TemplateSchemas) =>
  Object.values(schemas).find((schema) => schema.vct === vct);

/** What is wrong with a template ([] = nothing). Run by the tests and by the backend when it starts. */
export function checkTemplate(template: VerificationTemplate, schemas: TemplateSchemas): string[] {
  const problems: string[] = [];
  if (!/^[a-z][a-z0-9-]{2,59}$/.test(template.id)) problems.push('the id is not accepted');
  if (template.credentialTypes.length === 0) problems.push('no credential type');
  if (!template.holderPurpose.en.trim() || !template.holderPurpose.si.trim())
    problems.push('no purpose for holders in both languages');
  const { maxStatusAgeSeconds } = template;
  if (
    maxStatusAgeSeconds !== undefined &&
    (!Number.isInteger(maxStatusAgeSeconds) ||
      maxStatusAgeSeconds < 1 ||
      maxStatusAgeSeconds > PLATFORM_STATUS_MAX_AGE_SECONDS)
  )
    problems.push(
      `maxStatusAgeSeconds must be a whole number from 1 to the platform maximum (${PLATFORM_STATUS_MAX_AGE_SECONDS})`,
    );
  const paths = template.attributes.map(({ path }) => claimId(path));
  // OpenID4VP 1.0, section 6.1: the same claim must not be pointed to more than once
  if (new Set(paths).size !== paths.length) problems.push('a claim is asked for twice');
  for (const vct of template.credentialTypes) {
    const schema = schemaOf(vct, schemas);
    if (!schema) {
      problems.push(`${vct}: no schema has this type`);
      continue;
    }
    for (const { path } of template.attributes) {
      const [claim] = path;
      const where = `${vct}: ${path.join('.')}`;
      // A claim is disclosed as a whole (an address too): a path below it would ask for less than is shown
      if (path.length > 1) problems.push(`${where} is not disclosed on its own`);
      if (!schema.claims.includes(claim)) problems.push(`${where} is not in the schema`);
      else if (!schema.selectivelyDisclosable.includes(claim))
        problems.push(`${where} is not selectively disclosable`);
      const label = schema.display.claims[claim];
      if (!label?.en || !label.si) problems.push(`${where} has no label in both languages`);
    }
  }
  try {
    toDcqlQuery(template);
  } catch (error) {
    problems.push((error as Error).message);
  }
  return problems;
}

export interface DescribedTemplate extends Omit<
  VerificationTemplate,
  'credentialTypes' | 'attributes'
> {
  credentialTypes: { vct: string; name: TemplateText }[];
  attributes: (TemplateAttribute & { label: TemplateText })[];
  dcql: DcqlQuery;
}

const bothLanguages = (text: Record<string, string>): TemplateText => ({
  en: text.en!,
  si: text.si!,
});

/** A template with the names of the schema files. Only for one that checkTemplate() finds no problem in. */
export function describeTemplate(
  template: VerificationTemplate,
  schemas: TemplateSchemas,
): DescribedTemplate {
  const types = template.credentialTypes.map((vct) => schemaOf(vct, schemas)!);
  return {
    ...template,
    credentialTypes: types.map(({ vct, display }) => ({ vct, name: bothLanguages(display.name) })),
    attributes: template.attributes.map((attribute) => ({
      ...attribute,
      label: bothLanguages(types[0]!.display.claims[attribute.path[0]]!),
    })),
    dcql: toDcqlQuery(template),
  };
}
