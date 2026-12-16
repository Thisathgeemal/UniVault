/**
 * Drizzle ORM table definitions – typed access to the tables created by
 * migrations/0001–0029. The SQL migrations are the source of truth for
 * structure and constraints; test/db/schema.test.ts checks the two match.
 */
import { relations } from 'drizzle-orm';
import {
  bigint,
  boolean,
  doublePrecision,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  pgView,
  primaryKey,
  smallint,
  text,
  timestamp,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';

const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
};

export const issuerType = pgEnum('issuer_type', ['employer', 'bank']);
export const issuerKeyStatus = pgEnum('issuer_key_status', ['active', 'retired']);
/** What a staff member may do in each portal (migration 0013, Decision 037). */
export const issuerPortalRole = pgEnum('issuer_portal_role', ['issuer_admin', 'issuer_officer']);
export const verifierPortalRole = pgEnum('verifier_portal_role', [
  'verifier_admin',
  'verifier_officer',
]);
export const verifierVerificationStatus = pgEnum('verifier_verification_status', [
  'unverified',
  'verified',
]);
export const holderRecordType = pgEnum('holder_record_type', ['employee', 'customer']);
export const credentialType = pgEnum('credential_type', ['EmploymentCredential', 'KYCCredential']);
export const credentialStatus = pgEnum('credential_status', [
  'pending',
  'valid',
  'revoked',
  'superseded',
]);

/** Every organisation, with what it may do (migration 0013, Decision 037). */
export const organisations = pgTable('organisations', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  /** Which credentials it issues: set exactly when canIssue. */
  issuerType: issuerType('issuer_type'),
  emailDomain: text('email_domain'),
  canIssue: boolean('can_issue').notNull().default(true),
  canVerify: boolean('can_verify').notNull().default(false),
  ...timestamps,
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * VIEW (read-only here) of the organisations that may issue. Look an issuer up HERE, never in
 * organisations: an organisation that only verifies must not exist for wallets and issuer routes.
 */
export const issuers = pgView('issuers', {
  id: text('id').notNull(),
  name: text('name').notNull(),
  issuerType: issuerType('issuer_type').notNull(),
  emailDomain: text('email_domain'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
}).existing();

/** How a verifier presents itself to holders (migration 0013). */
export const verifierProfiles = pgTable('verifier_profiles', {
  organisationId: text('organisation_id')
    .primaryKey()
    .references(() => organisations.id),
  displayName: text('display_name').notNull(),
  displayNameSi: text('display_name_si'),
  legalName: text('legal_name').notNull(),
  businessRegistrationNo: text('business_registration_no'),
  website: text('website'),
  privacyPolicyUrl: text('privacy_policy_url'),
  /** Why it asks for data; shown to holders. */
  purpose: text('purpose'),
  /** For UniVault, never published. */
  contactEmail: text('contact_email'),
  /** Whether UniVault has verified this identity (migration 0014); verifiedAt is set exactly then. */
  verificationStatus: verifierVerificationStatus('verification_status')
    .notNull()
    .default('unverified'),
  verifiedAt: timestamp('verified_at', { withTimezone: true }),
  ...timestamps,
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const issuerKeys = pgTable('issuer_keys', {
  kid: text('kid').primaryKey(),
  issuerId: text('issuer_id')
    .notNull()
    .references(() => organisations.id),
  alg: text('alg').notNull().default('RS256'),
  publicJwk: jsonb('public_jwk').$type<Record<string, unknown>>().notNull(),
  status: issuerKeyStatus('status').notNull().default('active'),
  ...timestamps,
  retiredAt: timestamp('retired_at', { withTimezone: true }),
  /** Migration 0022 (Decision 058): never trusted again; only a retired key, and final. */
  compromisedAt: timestamp('compromised_at', { withTimezone: true }),
});

export const organisationStaff = pgTable('organisation_staff', {
  id: uuid('id').primaryKey().defaultRandom(),
  organisationId: text('organisation_id')
    .notNull()
    .references(() => organisations.id),
  email: text('email').notNull(),
  displayName: text('display_name').notNull(),
  passwordHash: text('password_hash').notNull(),
  /** Role in the issuer portal / the verifier portal; null = no access to it. At least one is set. */
  issuerRole: issuerPortalRole('issuer_role'),
  verifierRole: verifierPortalRole('verifier_role'),
  isActive: boolean('is_active').notNull().default(true),
  lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
  failedLoginAttempts: integer('failed_login_attempts').notNull().default(0),
  lockedUntil: timestamp('locked_until', { withTimezone: true }),
  /** The portal language the staff member chose (Decision 094, migration 0033); null = never chosen. */
  preferredLanguage: text('preferred_language').$type<'en' | 'si'>(),
  ...timestamps,
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const holders = pgTable('holders', {
  id: uuid('id').primaryKey().defaultRandom(),
  issuerId: text('issuer_id')
    .notNull()
    .references(() => organisations.id),
  recordType: holderRecordType('record_type').notNull(),
  externalRef: text('external_ref').notNull(),
  fullName: text('full_name').notNull(),
  claims: jsonb('claims').$type<Record<string, unknown>>().notNull(),
  /** Up by one with every change (optimistic concurrency, migration 0012). */
  version: integer('version').notNull().default(1),
  subjectRef: text('subject_ref'),
  createdByStaffId: uuid('created_by_staff_id').references(() => organisationStaff.id),
  ...timestamps,
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const credentialRecords = pgTable('credential_records', {
  id: uuid('id').primaryKey().defaultRandom(),
  issuerId: text('issuer_id')
    .notNull()
    .references(() => organisations.id),
  holderId: uuid('holder_id')
    .notNull()
    .references(() => holders.id),
  credentialType: credentialType('credential_type').notNull(),
  vct: text('vct').notNull(),
  schemaVersion: text('schema_version').notNull().default('1.0'),
  status: credentialStatus('status').notNull().default('pending'),
  claimsSnapshot: jsonb('claims_snapshot').$type<Record<string, unknown>>().notNull(),
  issuerKid: text('issuer_kid').references(() => issuerKeys.kid),
  holderKeyThumbprint: text('holder_key_thumbprint'),
  issuedAt: timestamp('issued_at', { withTimezone: true }),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  statusUpdatedAt: timestamp('status_updated_at', { withTimezone: true }).notNull().defaultNow(),
  /** Set iff status = 'revoked' (with revocationReason). */
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  revocationReason: text('revocation_reason'),
  revokedByStaffId: uuid('revoked_by_staff_id').references(() => organisationStaff.id),
  /** Set iff status = 'superseded' (migration 0005). */
  supersededAt: timestamp('superseded_at', { withTimezone: true }),
  supersededByStaffId: uuid('superseded_by_staff_id').references(() => organisationStaff.id),
  replacesCredentialId: uuid('replaces_credential_id')
    .unique()
    .references((): AnyPgColumn => credentialRecords.id),
  createdByStaffId: uuid('created_by_staff_id').references(() => organisationStaff.id),
  ...timestamps,
});

export const credentialOffers = pgTable('credential_offers', {
  id: uuid('id').primaryKey().defaultRandom(),
  credentialId: uuid('credential_id')
    .notNull()
    .references(() => credentialRecords.id),
  preAuthorizedCodeHash: text('pre_authorized_code_hash').notNull().unique(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  redeemedAt: timestamp('redeemed_at', { withTimezone: true }),
  redeemedWalletThumbprint: text('redeemed_wallet_thumbprint'),
  failedAttempts: integer('failed_attempts').notNull().default(0),
  /** Set when a newer offer for the same credential replaced this one (migration 0004). */
  invalidatedAt: timestamp('invalidated_at', { withTimezone: true }),
  /**
   * Why it was invalidated (migration 0008): 'replaced' | 'cancelled' | 'credential_revoked' |
   * 'credential_superseded'; set exactly when invalidatedAt is.
   */
  invalidationReason: text('invalidation_reason'),
  /** When the code was exchanged for an access token: it is single use (migration 0009). */
  codeRedeemedAt: timestamp('code_redeemed_at', { withTimezone: true }),
  createdByStaffId: uuid('created_by_staff_id').references(() => organisationStaff.id),
  ...timestamps,
});

/** OpenID4VCI access tokens, one per redeemed code (migration 0009). Hash only. */
export const issuanceAccessTokens = pgTable('issuance_access_tokens', {
  id: uuid('id').primaryKey().defaultRandom(),
  offerId: uuid('offer_id')
    .notNull()
    .unique()
    .references(() => credentialOffers.id),
  tokenHash: text('token_hash').notNull().unique(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  usedAt: timestamp('used_at', { withTimezone: true }),
  /** Deliveries of the credential with this token, 0 to 3 (migration 0011); > 0 exactly when used. */
  deliveries: smallint('deliveries').notNull().default(0),
  /** RFC 7638 thumbprint of the DPoP key (migration 0010); null = made before it, never accepted. */
  dpopJkt: text('dpop_jkt'),
  ...timestamps,
});

/** Server-provided DPoP nonces (migration 0010): hash only, usable until they expire. */
export const issuanceDpopNonces = pgTable('issuance_dpop_nonces', {
  nonceHash: text('nonce_hash').primaryKey(),
  issuerId: text('issuer_id')
    .notNull()
    .references(() => organisations.id),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  ...timestamps,
});

/** DPoP proofs already used (migration 0010): hash of key thumbprint and jti. */
export const issuanceDpopProofs = pgTable('issuance_dpop_proofs', {
  proofHash: text('proof_hash').primaryKey(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  ...timestamps,
});

/** Unused c_nonce values (migration 0009); the row is deleted when the nonce is used. Hash only. */
export const issuanceNonces = pgTable('issuance_nonces', {
  nonceHash: text('nonce_hash').primaryKey(),
  issuerId: text('issuer_id')
    .notNull()
    .references(() => organisations.id),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  ...timestamps,
});

/**
 * Append-only status history of each credential (migration 0005, Decision 012).
 * fromStatus is null only for creation; staffId is null for wallet-driven events.
 */
export const credentialStatusEvents = pgTable('credential_status_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  credentialId: uuid('credential_id')
    .notNull()
    .references(() => credentialRecords.id),
  issuerId: text('issuer_id')
    .notNull()
    .references(() => organisations.id),
  fromStatus: credentialStatus('from_status'),
  toStatus: credentialStatus('to_status').notNull(),
  reason: text('reason'),
  note: text('note'),
  staffId: uuid('staff_id').references(() => organisationStaff.id),
  ...timestamps,
});

/** Who changed which fields of a holder record (names only, append-only; migration 0012). */
export const holderChangeEvents = pgTable('holder_change_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  holderId: uuid('holder_id')
    .notNull()
    .references(() => holders.id),
  issuerId: text('issuer_id')
    .notNull()
    .references(() => organisations.id),
  staffId: uuid('staff_id')
    .notNull()
    .references(() => organisationStaff.id),
  changedFields: text('changed_fields').array().notNull(),
  ...timestamps,
});

/** Who changed which fields of a verifier profile (names only, append-only; migration 0014). */
export const verifierProfileChangeEvents = pgTable('verifier_profile_change_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  organisationId: text('organisation_id')
    .notNull()
    .references(() => organisations.id),
  staffId: uuid('staff_id')
    .notNull()
    .references(() => organisationStaff.id),
  changedFields: text('changed_fields').array().notNull(),
  ...timestamps,
});

/** Every change of a verifier's verification status (append-only; migration 0014). */
export const verifierVerificationEvents = pgTable('verifier_verification_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  organisationId: text('organisation_id')
    .notNull()
    .references(() => organisations.id),
  toStatus: verifierVerificationStatus('to_status').notNull(),
  cause: text('cause').$type<'cli' | 'profile_changed' | 'seed'>().notNull(),
  /** Who ran the command; set exactly for 'cli'. Never returned by the API. */
  operator: text('operator'),
  ...timestamps,
});

/** PUBLIC signing keys (ES256) of verifiers (migration 0014, Decision 039). */
export const verifierKeys = pgTable('verifier_keys', {
  kid: text('kid').primaryKey(),
  organisationId: text('organisation_id')
    .notNull()
    .references(() => organisations.id),
  alg: text('alg').notNull().default('ES256'),
  publicJwk: jsonb('public_jwk').$type<Record<string, unknown>>().notNull(),
  status: issuerKeyStatus('status').notNull().default('active'),
  ...timestamps,
  retiredAt: timestamp('retired_at', { withTimezone: true }),
});

/** The verification templates an organisation uses (migration 0015, Decision 040). No row = not enabled. */
export const organisationTemplates = pgTable(
  'organisation_templates',
  {
    organisationId: text('organisation_id')
      .notNull()
      .references(() => organisations.id),
    /** Of a template in @univault/claims-validation/templates. */
    templateId: text('template_id').notNull(),
    enabled: boolean('enabled').notNull(),
    /** Who changed it last; null = the seed. */
    updatedBy: uuid('updated_by').references(() => organisationStaff.id),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.organisationId, table.templateId] })],
);

/** Every time a template was enabled or disabled (append-only; migration 0016). */
export const organisationTemplateEvents = pgTable('organisation_template_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  organisationId: text('organisation_id')
    .notNull()
    .references(() => organisations.id),
  templateId: text('template_id').notNull(),
  enabled: boolean('enabled').notNull(),
  /** Null = the seed. */
  staffId: uuid('staff_id').references(() => organisationStaff.id),
  ...timestamps,
});

/** The lifecycle of a verification session (migration 0018, Decision 042); the rules: services/verification-session-lifecycle.ts. */
export const VERIFICATION_SESSION_STATES = [
  'pending',
  'request_retrieved',
  'response_received',
  'verified',
  'rejected',
  'declined',
  'expired',
  'cancelled',
] as const;
export type VerificationSessionState = (typeof VERIFICATION_SESSION_STATES)[number];

/** A verifier's presentation requests (migrations 0017 and 0018, Decisions 041 and 042). No holder data. */
export const verificationSessions = pgTable('verification_sessions', {
  id: uuid('id').primaryKey().defaultRandom(),
  organisationId: text('organisation_id')
    .notNull()
    .references(() => organisations.id),
  staffId: uuid('staff_id')
    .notNull()
    .references(() => organisationStaff.id),
  templateId: text('template_id').notNull(),
  templateVersion: integer('template_version').notNull(),
  /** Hash of the value in request_uri and response_uri. */
  requestHandleHash: text('request_handle_hash').notNull(),
  /** Hash of the nonce of the request that was handed out last. */
  nonceHash: text('nonce_hash'),
  state: text('state').notNull(),
  /** Change only through the lifecycle module (a CHECK lists the states; final ones never change: a trigger). */
  status: text('status').$type<VerificationSessionState>().notNull().default('pending'),
  /** +1 with every change of status (the portal polls with ?sinceVersion). */
  version: integer('version').notNull().default(1),
  /** How often the request was handed out. */
  fetches: smallint('fetches').notNull().default(0),
  ...timestamps,
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  /** First time the request was handed out. */
  requestRetrievedAt: timestamp('request_retrieved_at', { withTimezone: true }),
  /** When a presentation (vp_token) came. */
  responseReceivedAt: timestamp('response_received_at', { withTimezone: true }),
  completedAt: timestamp('completed_at', { withTimezone: true }),
  /** A fixed code for verified / rejected / declined; never free text from a wallet. */
  outcomeReasonCode: text('outcome_reason_code'),
});

/** Every change of status of a session (migration 0018): ids, states, a fixed code and the time. Append-only. */
export const verificationSessionEvents = pgTable('verification_session_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  sessionId: uuid('session_id')
    .notNull()
    .references(() => verificationSessions.id),
  organisationId: text('organisation_id')
    .notNull()
    .references(() => organisations.id),
  /** Null = created. */
  fromStatus: text('from_status').$type<VerificationSessionState>(),
  toStatus: text('to_status').$type<VerificationSessionState>().notNull(),
  reasonCode: text('reason_code'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/** A check of a presentation as stored: ids, statuses and reason codes only (a CHECK of migration 0019). */
export interface StoredCheck {
  id:
    'issuer_signature' | 'credential_integrity' | 'holder_binding' | 'revocation_status' | 'policy';
  status: 'passed' | 'failed' | 'not_checked';
  reasonCode: string | null;
  subChecks: {
    id: string;
    status: 'passed' | 'failed' | 'not_checked';
    reasonCode: string | null;
  }[];
}

/** Why an event or result has no anomaly score (migration 0028's list, Decision 082). */
export const ANOMALY_NOT_SCORED_REASONS = [
  'timeout',
  'unavailable',
  'unauthorized',
  'invalid_request',
  'invalid_response',
  'server_error',
  'circuit_open',
  'disabled',
  'queue_full',
  'error',
] as const;
export type AnomalyNotScoredReason = (typeof ANOMALY_NOT_SCORED_REASONS)[number];
export type AnomalyStatus = 'scored' | 'not_scored';
export type AnomalyLabel = 'normal' | 'suspicious';
/** The anomaly columns of verification_results and of anomaly_scored events (migration 0028). */
const anomalyColumns = () => ({
  anomalyStatus: text('anomaly_status').$type<AnomalyStatus>(),
  anomalyLabel: text('anomaly_label').$type<AnomalyLabel>(),
  anomalyScore: doublePrecision('anomaly_score'),
  anomalyThreshold: doublePrecision('anomaly_threshold'),
  anomalyModelVersion: text('anomaly_model_version'),
  anomalyContractVersion: text('anomaly_contract_version'),
  /** Request field names only (the service's top features), at most 5. */
  anomalyReasons: text('anomaly_reasons').array(),
  anomalyNotScoredReason: text('anomaly_not_scored_reason').$type<AnomalyNotScoredReason>(),
  anomalyLatencyMs: integer('anomaly_latency_ms'),
  anomalyScoredAt: timestamp('anomaly_scored_at', { withTimezone: true }),
});

/**
 * The result of checking a presentation (migration 0019, Decision 043). Accepted exactly when all five checks passed
 * (a CHECK); never a claim. Append-only.
 */
export const verificationResults = pgTable('verification_results', {
  sessionId: uuid('session_id')
    .primaryKey()
    .references(() => verificationSessions.id),
  organisationId: text('organisation_id')
    .notNull()
    .references(() => organisations.id),
  outcome: text('outcome').$type<'accepted' | 'rejected'>().notNull(),
  checks: jsonb('checks').$type<StoredCheck[]>().notNull(),
  firstFailureCode: text('first_failure_code'),
  credentialType: text('credential_type'),
  issuerOrgId: text('issuer_org_id').references(() => organisations.id),
  verifiedAt: timestamp('verified_at', { withTimezone: true }).notNull(),
  /** When the disclosed claims are (or were) deleted; accepted results only. */
  retentionExpiresAt: timestamp('retention_expires_at', { withTimezone: true }),
  /**
   * Migration 0023 (Decision 061): the status evidence of the revocation_status check, at the time of verification.
   * All null when the status was not checked (or the result is older than the migration). Never a credential id.
   */
  statusResult: text('status_result').$type<StoredStatusResult>(),
  statusSource: text('status_source').$type<'live' | 'cached' | 'signed_list'>(),
  statusCheckedAt: timestamp('status_checked_at', { withTimezone: true }),
  statusAgeSeconds: integer('status_age_seconds'),
  statusMaxAgeSeconds: integer('status_max_age_seconds'),
  /** Migration 0028 (Decision 082): the anomaly result, stored with the result; all null before the migration. */
  ...anomalyColumns(),
});

/** What the revocation_status check saw (migration 0023's CHECK lists them). */
export type StoredStatusResult =
  'active' | 'revoked' | 'superseded' | 'expired' | 'unknown' | 'unavailable' | 'stale';

/** The template's claims of an ACCEPTED result, until expires_at (then deleted lazily). */
export const verificationDisclosures = pgTable('verification_disclosures', {
  sessionId: uuid('session_id').primaryKey(),
  /** Always 'accepted': with session_id the key of the result (only an accepted one can have disclosures). */
  outcome: text('outcome').$type<'accepted'>().notNull().default('accepted'),
  organisationId: text('organisation_id')
    .notNull()
    .references(() => organisations.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  /** "v1.<kid>.<iv>.<ciphertext+tag>": the claims, AES-256-GCM (migration 0021, disclosure-cipher.ts). */
  ciphertext: text('ciphertext').notNull(),
});

/** Who looked at a result, and the NAMES of the claims shown. Append-only. */
export const verificationResultViews = pgTable('verification_result_views', {
  id: uuid('id').primaryKey().defaultRandom(),
  sessionId: uuid('session_id')
    .notNull()
    .references(() => verificationResults.sessionId),
  organisationId: text('organisation_id')
    .notNull()
    .references(() => organisations.id),
  staffId: uuid('staff_id')
    .notNull()
    .references(() => organisationStaff.id),
  claimNames: text('claim_names').array().notNull(),
  viewedAt: timestamp('viewed_at', { withTimezone: true }).notNull(),
  /** What the view showed of the claims (migration 0021); null for older views. */
  disclosures: text('disclosures').$type<DisclosuresShown>(),
});

export type DisclosuresShown = 'shown' | 'none' | 'expired' | 'unavailable';

/**
 * Migration 0024 (Decision 064): the head of each hash chain of verification events ('org:<id>' or 'platform') and
 * the checkpoint left by the retention purge. Row-locked by every insert (recordEvent()).
 */
export const verificationEventChains = pgTable('verification_event_chains', {
  chainKey: text('chain_key').primaryKey(),
  lastSeq: bigint('last_seq', { mode: 'number' }).notNull().default(0),
  lastHash: text('last_hash'),
  checkpointSeq: bigint('checkpoint_seq', { mode: 'number' }).notNull().default(0),
  checkpointHash: text('checkpoint_hash'),
});

export const VERIFICATION_EVENT_TYPES = [
  'session_created',
  'request_retrieved',
  'request_fetch_limit_exceeded',
  'response_received',
  'verified',
  'rejected',
  'declined',
  'expired',
  'cancelled',
  'submission_refused',
  'result_viewed',
] as const;
export type VerificationEventType = (typeof VERIFICATION_EVENT_TYPES)[number];
/**
 * Every type a row of verification_events may have: the verification events (the AI contract's event_type, which a score
 * is computed FOR) plus anomaly_scored (migration 0028, Decision 083): the record of a score, appended to the chain of the
 * event it scores. Never scored itself, never in the AI contract.
 */
export const STORED_EVENT_TYPES = [...VERIFICATION_EVENT_TYPES, 'anomaly_scored'] as const;
export type StoredEventType = (typeof STORED_EVENT_TYPES)[number];
export const VERIFICATION_EVENT_OUTCOMES = [
  'accepted',
  'rejected',
  'declined',
  'expired',
  'cancelled',
  'refused',
] as const;
export type VerificationEventOutcome = (typeof VERIFICATION_EVENT_OUTCOMES)[number];
export const SUBMISSION_REFUSALS = [
  'unknown_state',
  'malformed',
  'oversized',
  'unsupported_content_type',
  'rate_limited',
  'session_closed',
] as const;
export type SubmissionRefusal = (typeof SUBMISSION_REFUSALS)[number];
export type DevicePlatform = 'android' | 'ios' | 'unknown';

/**
 * Migration 0024 (Decisions 062-064): what happened to verifications, for analytics and audit. Append-only (a
 * trigger), hash-chained per organisation, written ONLY by recordEvent() (services/verification-events.ts). Codes,
 * times, counts and coarse hints: never a claim, token, nonce, state, handle, credential id, IP address or User-Agent.
 */
export const verificationEvents = pgTable('verification_events', {
  id: uuid('id').primaryKey(),
  chainKey: text('chain_key')
    .notNull()
    .references(() => verificationEventChains.chainKey),
  chainSeq: bigint('chain_seq', { mode: 'number' }).notNull(),
  occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
  eventType: text('event_type').$type<StoredEventType>().notNull(),
  orgId: text('org_id').references(() => organisations.id),
  sessionId: uuid('session_id').references(() => verificationSessions.id),
  templateId: text('template_id'),
  templateVersion: integer('template_version'),
  credentialType: text('credential_type'),
  issuerOrgId: text('issuer_org_id').references(() => organisations.id),
  outcome: text('outcome').$type<VerificationEventOutcome>(),
  reasonCodes: text('reason_codes').array().notNull().default([]),
  statusResult: text('status_result').$type<StoredStatusResult>(),
  statusAgeSeconds: integer('status_age_seconds'),
  fetchAfterCreateMs: integer('fetch_after_create_ms'),
  responseAfterFetchMs: integer('response_after_fetch_ms'),
  verificationDurationMs: integer('verification_duration_ms'),
  /** Migration 0025 (schema version 2, Decision 067): the response endpoint's own work. */
  handlingMs: integer('handling_ms'),
  /** Migration 0025: the request_uri's own work. */
  requestObjectMs: integer('request_object_ms'),
  requestFetchCount: smallint('request_fetch_count'),
  devicePlatform: text('device_platform').$type<DevicePlatform>(),
  walletVersion: text('wallet_version'),
  networkHint: text('network_hint'),
  schemaVersion: smallint('schema_version').notNull(),
  prevHash: text('prev_hash'),
  eventHash: text('event_hash').notNull(),
  /** Migration 0026 (schema version 3, Decision 071): presentations of this credential in the hour up to this one. */
  credentialVerifications1h: integer('credential_verifications_1h'),
  /** Migration 0026: distinct verifier organisations among them. */
  credentialDistinctVerifiers1h: integer('credential_distinct_verifiers_1h'),
  /** Migration 0026 (Decision 072): header missing, platform unknown or version not released; null = no wallet contact. */
  deviceUnrecognised: boolean('device_unrecognised'),
  /**
   * Migration 0027 (schema version 4, Decision 075): distinct credential activity hashes of the organisation in the hour up
   * to this event (a count only; 0 without an organisation).
   */
  orgDistinctCredentials1h: integer('org_distinct_credentials_1h'),
  /** Migration 0027: seconds since the organisation's previous session_created; null = none (first session) or no org. */
  orgSecondsSinceLastSession: integer('org_seconds_since_last_session'),
  /** Migration 0028 (schema version 5, Decision 083): anomaly_scored events only: the event this score is of. */
  scoredEventId: uuid('scored_event_id'),
  /** Migration 0028: anomaly_scored events only (all null on every other event). */
  ...anomalyColumns(),
});
export type VerificationEvent = typeof verificationEvents.$inferSelect;

/**
 * Migration 0026 (Decision 071): keyed hashes of identified credentials, for the two credential counts of an event. A row
 * lives at most 24 hours; never exported, never returned by an API, never copied into verification_events.
 */
export const credentialActivity = pgTable('credential_activity', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  activityHash: text('activity_hash').notNull(),
  orgId: text('org_id')
    .notNull()
    .references(() => organisations.id),
  occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
});

/** PUBLIC signing keys (ES256) of the platform: they sign the metadata of verifiers. */
export const platformKeys = pgTable('platform_keys', {
  kid: text('kid').primaryKey(),
  alg: text('alg').notNull().default('ES256'),
  publicJwk: jsonb('public_jwk').$type<Record<string, unknown>>().notNull(),
  status: issuerKeyStatus('status').notNull().default('active'),
  ...timestamps,
  retiredAt: timestamp('retired_at', { withTimezone: true }),
});

// ---------------------------------------------------------------------------
// Lost-device recovery (migration 0029, Decisions 085-087, docs/security/device-recovery.md)
// ---------------------------------------------------------------------------
export const RECOVERY_CASE_STATUSES = [
  'opened',
  'approved',
  'completed',
  'cancelled',
  'expired',
] as const;
export const IDENTITY_CHECK_METHODS = [
  'in_person_id_document',
  'existing_hr_record',
  'bank_kyc_callback',
  'other',
] as const;
export const RECOVERY_EVENT_TYPES = [
  'case_opened',
  'case_approved',
  'keys_deactivated',
  'credentials_revoked',
  'offers_created',
  'offer_refreshed',
  'replacement_redeemed',
  'case_completed',
  'case_cancelled',
  'case_expired',
  'approval_refused',
  /** Migration 0032 (Decision 093): fields corrected at approval, names only (changedFields). */
  'details_corrected',
] as const;

/** One recovery case: a fixed identity-check method and a short non-personal reference, never personal data. */
export const recoveryCases = pgTable('recovery_cases', {
  id: uuid('id').primaryKey().defaultRandom(),
  orgId: text('org_id')
    .notNull()
    .references(() => organisations.id),
  status: text('status', { enum: RECOVERY_CASE_STATUSES }).notNull().default('opened'),
  identityCheckMethod: text('identity_check_method', { enum: IDENTITY_CHECK_METHODS }).notNull(),
  identityCheckReference: text('identity_check_reference').notNull(),
  openedBy: uuid('opened_by').notNull(),
  openedAt: timestamp('opened_at', { withTimezone: true }).notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  approvedBy: uuid('approved_by'),
  approvedAt: timestamp('approved_at', { withTimezone: true }),
  cancelledBy: uuid('cancelled_by'),
  cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
  completedAt: timestamp('completed_at', { withTimezone: true }),
  expiredAt: timestamp('expired_at', { withTimezone: true }),
  version: integer('version').notNull().default(1),
});
export type RecoveryCase = typeof recoveryCases.$inferSelect;

/** The credentials of a case; `caseActive` is kept by a trigger (at most one open or approved case each). */
export const recoveryCaseCredentials = pgTable(
  'recovery_case_credentials',
  {
    caseId: uuid('case_id')
      .notNull()
      .references(() => recoveryCases.id),
    credentialId: uuid('credential_id').notNull(),
    orgId: text('org_id').notNull(),
    oldHolderKeyThumbprint: text('old_holder_key_thumbprint').notNull(),
    caseActive: boolean('case_active').notNull().default(true),
    replacementOfferId: uuid('replacement_offer_id').references(() => credentialOffers.id),
    replacementCredentialId: uuid('replacement_credential_id')
      .unique()
      .references((): AnyPgColumn => credentialRecords.id),
    redeemedAt: timestamp('redeemed_at', { withTimezone: true }),
  },
  (table) => [primaryKey({ columns: [table.caseId, table.credentialId] })],
);

/** Holder keys never accepted again (append-only): issuance, presentations, the live status channel. */
export const holderKeyDeactivations = pgTable('holder_key_deactivations', {
  keyThumbprint: text('key_thumbprint').primaryKey(),
  orgId: text('org_id')
    .notNull()
    .references(() => organisations.id),
  caseId: uuid('case_id')
    .notNull()
    .references(() => recoveryCases.id),
  deactivatedAt: timestamp('deactivated_at', { withTimezone: true }).notNull(),
  reason: text('reason', { enum: ['device_lost'] }).notNull(),
});

/** THE audit log of recovery (append-only): types, staff ids, credential ids and counts only. */
export const recoveryCaseEvents = pgTable('recovery_case_events', {
  /** In the order written: the entries of one step share created_at. */
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  caseId: uuid('case_id')
    .notNull()
    .references(() => recoveryCases.id),
  orgId: text('org_id')
    .notNull()
    .references(() => organisations.id),
  eventType: text('event_type', { enum: RECOVERY_EVENT_TYPES }).notNull(),
  staffId: uuid('staff_id').references(() => organisationStaff.id),
  credentialIds: uuid('credential_ids').array().notNull().default([]),
  itemCount: integer('item_count'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  /** Migration 0032: the claim NAMES corrected at approval (details_corrected only), never a value. */
  changedFields: text('changed_fields').array().notNull().default([]),
});

/** Migration 0031 (Decision 091): the recovery request mailbox of a NEW phone. No identity data. */
export const RECOVERY_REQUEST_STATUSES = ['open', 'fulfilled', 'cancelled', 'expired'] as const;
export const RECOVERY_REQUEST_EVENT_TYPES = [
  'request_created',
  'request_linked',
  'offers_attached',
  'offers_collected',
  'request_cancelled',
  'request_fulfilled',
  'request_expired',
] as const;

/** A pseudonymous recovery request: a public code, the request key's public JWK and times. */
export const recoveryRequests = pgTable('recovery_requests', {
  id: uuid('id').primaryKey().defaultRandom(),
  publicCode: text('public_code').notNull().unique(),
  requestPublicJwk: jsonb('request_public_jwk').$type<Record<string, unknown>>().notNull(),
  requestJkt: text('request_jkt').notNull().unique(),
  status: text('status', { enum: RECOVERY_REQUEST_STATUSES }).notNull().default('open'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  lastPolledAt: timestamp('last_polled_at', { withTimezone: true }),
  closedAt: timestamp('closed_at', { withTimezone: true }),
});
export type RecoveryRequest = typeof recoveryRequests.$inferSelect;

/** A case linked to a request: at most one request per case. */
export const recoveryCaseRequests = pgTable('recovery_case_requests', {
  caseId: uuid('case_id')
    .primaryKey()
    .references(() => recoveryCases.id),
  requestId: uuid('request_id')
    .notNull()
    .references(() => recoveryRequests.id),
  linkedAt: timestamp('linked_at', { withTimezone: true }).notNull(),
});

/** The offer attached to a request for one credential of a linked case: its QR content ENCRYPTED (data key). */
export const recoveryRequestOffers = pgTable(
  'recovery_request_offers',
  {
    caseId: uuid('case_id').notNull(),
    credentialId: uuid('credential_id').notNull(),
    requestId: uuid('request_id')
      .notNull()
      .references(() => recoveryRequests.id, { onDelete: 'cascade' }),
    offerId: uuid('offer_id')
      .notNull()
      .references(() => credentialOffers.id, { onDelete: 'cascade' }),
    sealedOffer: text('sealed_offer').notNull(),
    attachedAt: timestamp('attached_at', { withTimezone: true }).notNull(),
    collectedAt: timestamp('collected_at', { withTimezone: true }),
  },
  (table) => [primaryKey({ columns: [table.caseId, table.credentialId] })],
);

/** THE audit of recovery requests (append-only): types, ids and counts, never a code, key or offer. */
export const recoveryRequestEvents = pgTable('recovery_request_events', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  requestId: uuid('request_id')
    .notNull()
    .references(() => recoveryRequests.id),
  eventType: text('event_type', { enum: RECOVERY_REQUEST_EVENT_TYPES }).notNull(),
  caseId: uuid('case_id').references(() => recoveryCases.id),
  orgId: text('org_id').references(() => organisations.id),
  staffId: uuid('staff_id').references(() => organisationStaff.id),
  itemCount: integer('item_count'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
});

/** Migration 0030 (Decision 089): the review of a flagged event: a decision and a category, never free text. */
export const FLAGGED_REVIEW_DECISIONS = ['legitimate', 'concern'] as const;
export type FlaggedReviewDecision = (typeof FLAGGED_REVIEW_DECISIONS)[number];
export const FLAGGED_REVIEW_CATEGORIES = [
  'known_busy_period',
  'staff_testing',
  'system_issue',
  'suspected_misuse',
  'other',
] as const;
export type FlaggedReviewCategory = (typeof FLAGGED_REVIEW_CATEGORIES)[number];

/** Append-only (trigger); the latest row of an event wins. event_id has no foreign key (events are purged). */
export const flaggedEventReviews = pgTable('flagged_event_reviews', {
  id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  eventId: uuid('event_id').notNull(),
  orgId: text('org_id')
    .notNull()
    .references(() => organisations.id),
  staffId: uuid('staff_id').notNull(),
  decision: text('decision', { enum: FLAGGED_REVIEW_DECISIONS }).notNull(),
  category: text('category', { enum: FLAGGED_REVIEW_CATEGORIES }).notNull(),
  reviewedAt: timestamp('reviewed_at', { withTimezone: true }).notNull(),
});

// ---------------------------------------------------------------------------
// Relations (for typed joins with db.query.*.findMany({ with: … }))
// ---------------------------------------------------------------------------
export const organisationsRelations = relations(organisations, ({ many, one }) => ({
  verifierProfile: one(verifierProfiles),
  keys: many(issuerKeys),
  staff: many(organisationStaff),
  holders: many(holders),
  credentials: many(credentialRecords),
}));

export const verifierProfilesRelations = relations(verifierProfiles, ({ one }) => ({
  organisation: one(organisations, {
    fields: [verifierProfiles.organisationId],
    references: [organisations.id],
  }),
}));

export const issuerKeysRelations = relations(issuerKeys, ({ one }) => ({
  issuer: one(organisations, { fields: [issuerKeys.issuerId], references: [organisations.id] }),
}));

export const organisationStaffRelations = relations(organisationStaff, ({ one }) => ({
  organisation: one(organisations, {
    fields: [organisationStaff.organisationId],
    references: [organisations.id],
  }),
}));

export const holdersRelations = relations(holders, ({ one, many }) => ({
  issuer: one(organisations, { fields: [holders.issuerId], references: [organisations.id] }),
  createdBy: one(organisationStaff, {
    fields: [holders.createdByStaffId],
    references: [organisationStaff.id],
  }),
  credentials: many(credentialRecords),
  changes: many(holderChangeEvents),
}));

export const holderChangeEventsRelations = relations(holderChangeEvents, ({ one }) => ({
  holder: one(holders, { fields: [holderChangeEvents.holderId], references: [holders.id] }),
  staff: one(organisationStaff, {
    fields: [holderChangeEvents.staffId],
    references: [organisationStaff.id],
  }),
}));

export const credentialRecordsRelations = relations(credentialRecords, ({ one, many }) => ({
  issuer: one(organisations, {
    fields: [credentialRecords.issuerId],
    references: [organisations.id],
  }),
  holder: one(holders, { fields: [credentialRecords.holderId], references: [holders.id] }),
  createdBy: one(organisationStaff, {
    fields: [credentialRecords.createdByStaffId],
    references: [organisationStaff.id],
    relationName: 'credentialCreatedBy',
  }),
  revokedBy: one(organisationStaff, {
    fields: [credentialRecords.revokedByStaffId],
    references: [organisationStaff.id],
    relationName: 'credentialRevokedBy',
  }),
  supersededBy: one(organisationStaff, {
    fields: [credentialRecords.supersededByStaffId],
    references: [organisationStaff.id],
    relationName: 'credentialSupersededBy',
  }),
  signingKey: one(issuerKeys, {
    fields: [credentialRecords.issuerKid],
    references: [issuerKeys.kid],
  }),
  replaces: one(credentialRecords, {
    fields: [credentialRecords.replacesCredentialId],
    references: [credentialRecords.id],
    relationName: 'reissue',
  }),
  replacedBy: many(credentialRecords, { relationName: 'reissue' }),
  offers: many(credentialOffers),
  statusEvents: many(credentialStatusEvents),
}));

export const credentialStatusEventsRelations = relations(credentialStatusEvents, ({ one }) => ({
  credential: one(credentialRecords, {
    fields: [credentialStatusEvents.credentialId],
    references: [credentialRecords.id],
  }),
  issuer: one(organisations, {
    fields: [credentialStatusEvents.issuerId],
    references: [organisations.id],
  }),
  staff: one(organisationStaff, {
    fields: [credentialStatusEvents.staffId],
    references: [organisationStaff.id],
  }),
}));

export const credentialOffersRelations = relations(credentialOffers, ({ one }) => ({
  credential: one(credentialRecords, {
    fields: [credentialOffers.credentialId],
    references: [credentialRecords.id],
  }),
  createdBy: one(organisationStaff, {
    fields: [credentialOffers.createdByStaffId],
    references: [organisationStaff.id],
  }),
}));

export type Organisation = typeof organisations.$inferSelect;
export type NewOrganisation = typeof organisations.$inferInsert;
export type VerificationSession = typeof verificationSessions.$inferSelect;
export type VerificationSessionEvent = typeof verificationSessionEvents.$inferSelect;
export type VerifierProfile = typeof verifierProfiles.$inferSelect;
export type IssuerKey = typeof issuerKeys.$inferSelect;
export type OrganisationStaffMember = typeof organisationStaff.$inferSelect;
export type Holder = typeof holders.$inferSelect;
export type NewHolder = typeof holders.$inferInsert;
export type CredentialRecord = typeof credentialRecords.$inferSelect;
export type NewCredentialRecord = typeof credentialRecords.$inferInsert;
export type CredentialOffer = typeof credentialOffers.$inferSelect;
export type CredentialStatusEvent = typeof credentialStatusEvents.$inferSelect;
export type NewCredentialStatusEvent = typeof credentialStatusEvents.$inferInsert;
