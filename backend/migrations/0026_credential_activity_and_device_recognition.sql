-- Two privacy-preserving signals for the anomaly service (Decisions 071 and 072; contract 1.1, docs/api/ai-service/README.md):
-- event schema version 3.
--
-- 1. credential_activity (Decision 071): one row per presentation whose credential the cryptographic checks identified
--    (issuer signature AND integrity passed). activity_hash = HMAC-SHA256(day key, '<issuer id>|<jti>'), where the day key
--    is HKDF-SHA256 of the key store data key 'credential-activity' with the UTC date (credential-activity.ts). Nothing
--    else about the credential or the holder: no jti, no cnf thumbprint, no claim, no session. A row lives at most 24 hours
--    (purgeCredentialActivity(): the purge scheduler, start-up, and lazily in every insert). It is NEVER exported, never
--    returned by an API and never copied into verification_events: only the two counts below are.
-- 2. verification_events gains three columns, written by recordEvent() only from schema version 3:
--      credential_verifications_1h       presentations of the same credential in the hour up to and including this one
--      credential_distinct_verifiers_1h  distinct verifier organisations among them (this one included)
--      device_unrecognised               the wallet header was missing, its platform unknown, or its version not in
--                                        backend/config/wallet-releases.json (Decision 072); null = no wallet contact

CREATE TABLE credential_activity (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  activity_hash text NOT NULL,
  org_id text NOT NULL REFERENCES organisations (id),
  occurred_at timestamptz NOT NULL,
  CONSTRAINT credential_activity_hash CHECK (activity_hash ~ '^[0-9a-f]{64}$')
);

-- the counts: one credential's rows of the last hour
CREATE INDEX credential_activity_hash_time ON credential_activity (activity_hash, occurred_at);
-- the purge: everything older than 24 hours
CREATE INDEX credential_activity_time ON credential_activity (occurred_at);

ALTER TABLE verification_events
  ADD COLUMN credential_verifications_1h integer,
  ADD COLUMN credential_distinct_verifiers_1h integer,
  ADD COLUMN device_unrecognised boolean;

ALTER TABLE verification_events
  -- both counts or neither; the event itself counts, so at least 1; never more verifiers than presentations; only on the
  -- two events of a checked presentation
  ADD CONSTRAINT verification_events_credential_counts CHECK (
    (credential_verifications_1h IS NULL) = (credential_distinct_verifiers_1h IS NULL)
    AND (credential_verifications_1h IS NULL OR (
      credential_verifications_1h BETWEEN 1 AND 1000000
      AND credential_distinct_verifiers_1h BETWEEN 1 AND credential_verifications_1h
      AND event_type IN ('verified', 'rejected')
    ))
  ),
  -- version 3: known exactly when a wallet was in contact (device_platform set), and always true for an unknown platform;
  -- older rows never hold any of the three
  ADD CONSTRAINT verification_events_device_unrecognised CHECK (
    CASE WHEN schema_version >= 3 THEN
      (device_unrecognised IS NULL) = (device_platform IS NULL)
      AND (device_platform IS DISTINCT FROM 'unknown' OR device_unrecognised)
    ELSE
      device_unrecognised IS NULL AND credential_verifications_1h IS NULL
    END
  );

ALTER TABLE verification_events DROP CONSTRAINT verification_events_schema_version;
ALTER TABLE verification_events
  ADD CONSTRAINT verification_events_schema_version CHECK (schema_version IN (1, 2, 3));
