-- Verification events for analytics and audit (Decisions 062, 063, 064; docs/analytics/verification-events.md).
--
-- verification_events: one row per thing that happened to a verification (created, request fetched, answered,
-- verified, rejected, declined, expired, cancelled, a refused submission, a result viewed), written by
-- recordEvent() (backend/src/services/verification-events.ts) in the SAME transaction as the change it describes.
-- Codes, times, counts and coarse hints only: never a claim name or value, disclosure, vp_token, KB-JWT, nonce,
-- state, request handle, credential id, holder key, raw IP address, raw User-Agent or staff free text.
--
-- Tamper evidence (Decision 064): every row carries event_hash = SHA-256 of its canonical JSON (prev_hash included),
-- chained per organisation ('org:<id>'; refusals that belong to no organisation: 'platform'). The chain heads live in
-- verification_event_chains (row-locked by every insert, so concurrent inserts cannot fork a chain), with the
-- checkpoint of the retention purge: the hash of the last purged event, from which the rest stays verifiable.
--
-- Append-only: a trigger refuses UPDATE, DELETE and TRUNCATE; only purge_verification_events() may delete (the oldest
-- events of each chain, as a prefix, moving the checkpoint in the same statement).

CREATE TABLE verification_event_chains (
  chain_key text PRIMARY KEY,
  last_seq bigint NOT NULL DEFAULT 0,
  last_hash text,
  checkpoint_seq bigint NOT NULL DEFAULT 0,
  checkpoint_hash text,
  CONSTRAINT verification_event_chains_key CHECK (chain_key = 'platform' OR chain_key ~ '^org:[a-z0-9][a-z0-9-]{0,62}$'),
  CONSTRAINT verification_event_chains_last CHECK (
    last_seq >= 0 AND (last_seq = 0) = (last_hash IS NULL) AND (last_hash IS NULL OR last_hash ~ '^[0-9a-f]{64}$')
  ),
  CONSTRAINT verification_event_chains_checkpoint CHECK (
    checkpoint_seq >= 0 AND checkpoint_seq <= last_seq
    AND (checkpoint_seq = 0) = (checkpoint_hash IS NULL)
    AND (checkpoint_hash IS NULL OR checkpoint_hash ~ '^[0-9a-f]{64}$')
  )
);

CREATE TABLE verification_events (
  id uuid PRIMARY KEY,
  chain_key text NOT NULL REFERENCES verification_event_chains (chain_key),
  chain_seq bigint NOT NULL,
  occurred_at timestamptz NOT NULL,
  event_type text NOT NULL,
  org_id text REFERENCES organisations (id),
  session_id uuid REFERENCES verification_sessions (id),
  template_id text,
  template_version integer,
  credential_type text,
  issuer_org_id text REFERENCES organisations (id),
  outcome text,
  reason_codes text[] NOT NULL DEFAULT '{}',
  status_result text,
  status_age_seconds integer,
  fetch_after_create_ms integer,
  response_after_fetch_ms integer,
  verification_duration_ms integer,
  request_fetch_count smallint,
  device_platform text,
  wallet_version text,
  network_hint text,
  schema_version smallint NOT NULL,
  prev_hash text,
  event_hash text NOT NULL,
  CONSTRAINT verification_events_chain_position UNIQUE (chain_key, chain_seq),
  CONSTRAINT verification_events_seq CHECK (chain_seq >= 1),
  CONSTRAINT verification_events_chain_of_org CHECK (
    chain_key = CASE WHEN org_id IS NULL THEN 'platform' ELSE 'org:' || org_id END
  ),
  CONSTRAINT verification_events_hashes CHECK (
    event_hash ~ '^[0-9a-f]{64}$'
    AND (prev_hash IS NULL OR prev_hash ~ '^[0-9a-f]{64}$')
    AND (prev_hash IS NULL) = (chain_seq = 1)
  ),
  CONSTRAINT verification_events_type CHECK (event_type IN (
    'session_created', 'request_retrieved', 'request_fetch_limit_exceeded', 'response_received', 'verified',
    'rejected', 'declined', 'expired', 'cancelled', 'submission_refused', 'result_viewed'
  )),
  CONSTRAINT verification_events_outcome CHECK (
    outcome IS NULL OR outcome IN ('accepted', 'rejected', 'declined', 'expired', 'cancelled', 'refused')
  ),
  -- the outcome a terminal event stands for; a refusal is 'refused' and nothing else is (IS NOT DISTINCT FROM: a NULL
  -- outcome must fail, not pass as unknown)
  CONSTRAINT verification_events_outcome_of_type CHECK (
    CASE event_type
      WHEN 'verified' THEN outcome IS NOT DISTINCT FROM 'accepted'
      WHEN 'rejected' THEN outcome IS NOT DISTINCT FROM 'rejected'
      WHEN 'declined' THEN outcome IS NOT DISTINCT FROM 'declined'
      WHEN 'expired' THEN outcome IS NOT DISTINCT FROM 'expired'
      WHEN 'cancelled' THEN outcome IS NOT DISTINCT FROM 'cancelled'
      WHEN 'submission_refused' THEN outcome IS NOT DISTINCT FROM 'refused'
      WHEN 'result_viewed' THEN outcome IS NULL OR outcome IN ('accepted', 'rejected')
      ELSE outcome IS NULL
    END
  ),
  -- only a refusal may belong to no organisation (and then to no session); every other event has both
  CONSTRAINT verification_events_scope CHECK (
    (session_id IS NULL OR org_id IS NOT NULL)
    AND (event_type = 'submission_refused' OR session_id IS NOT NULL)
  ),
  CONSTRAINT verification_events_refusal CHECK (
    event_type <> 'submission_refused' OR (
      cardinality(reason_codes) = 1 AND reason_codes[1] IN (
        'unknown_state', 'malformed', 'oversized', 'unsupported_content_type', 'rate_limited', 'session_closed'
      )
    )
  ),
  -- fixed codes only: at most 10, each a short lower-case code, no NULL element
  CONSTRAINT verification_events_reason_codes CHECK (
    cardinality(reason_codes) <= 10
    AND array_position(reason_codes, NULL) IS NULL
    AND array_to_string(reason_codes, ',') ~ '^([a-z][a-z0-9_]{1,39}(,|$))*$'
  ),
  CONSTRAINT verification_events_template CHECK (
    (template_id IS NULL) = (template_version IS NULL)
    AND (template_id IS NULL OR template_id ~ '^[a-z][a-z0-9-]{1,59}$')
    AND (template_version IS NULL OR template_version >= 1)
  ),
  CONSTRAINT verification_events_credential_type CHECK (
    credential_type IS NULL OR credential_type ~ '^urn:[A-Za-z0-9:._-]{1,190}$'
  ),
  CONSTRAINT verification_events_status CHECK (
    (status_result IS NULL OR status_result IN ('active', 'revoked', 'superseded', 'expired', 'unknown', 'unavailable', 'stale'))
    AND (status_age_seconds IS NULL OR (status_result IS NOT NULL AND status_age_seconds >= 0))
  ),
  CONSTRAINT verification_events_timings CHECK (
    (fetch_after_create_ms IS NULL OR fetch_after_create_ms >= 0)
    AND (response_after_fetch_ms IS NULL OR response_after_fetch_ms >= 0)
    AND (verification_duration_ms IS NULL OR verification_duration_ms >= 0)
  ),
  CONSTRAINT verification_events_fetch_count CHECK (request_fetch_count IS NULL OR request_fetch_count BETWEEN 0 AND 10),
  -- the platform and app version of the wallet's own header: never a raw User-Agent
  CONSTRAINT verification_events_device CHECK (
    (device_platform IS NULL OR device_platform IN ('android', 'ios', 'unknown'))
    AND (wallet_version IS NULL OR (
      COALESCE(device_platform IN ('android', 'ios'), false)
      AND wallet_version ~ '^[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}$'
    ))
  ),
  -- a keyed hash of the address prefix (Decision 063): never an address
  CONSTRAINT verification_events_network_hint CHECK (network_hint IS NULL OR network_hint ~ '^[0-9a-f]{32}$'),
  CONSTRAINT verification_events_schema_version CHECK (schema_version = 1)
);

CREATE INDEX verification_events_org_time ON verification_events (org_id, occurred_at);
CREATE INDEX verification_events_type_time ON verification_events (event_type, occurred_at);

-- Append-only, except the retention purge (which sets the transaction-local flag below itself)
CREATE FUNCTION verification_events_append_only() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('univault.verification_event_purge', true) = 'on' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'verification_events is append-only (%)', TG_OP;
END
$$ LANGUAGE plpgsql;

CREATE TRIGGER verification_events_no_change
  BEFORE UPDATE OR DELETE ON verification_events
  FOR EACH ROW EXECUTE FUNCTION verification_events_append_only();
CREATE TRIGGER verification_events_no_truncate
  BEFORE TRUNCATE ON verification_events
  FOR EACH STATEMENT EXECUTE FUNCTION verification_events_append_only();

-- THE retention purge (VERIFICATION_EVENT_RETENTION_DAYS): per chain, every event before the first one at or after
-- `cutoff` (a prefix, so the chain stays continuous even if a clock went backwards), with the chain's checkpoint moved
-- to the last purged event in the same statement. Returns how many were deleted.
CREATE FUNCTION purge_verification_events(cutoff timestamptz) RETURNS integer AS $$
DECLARE
  purged integer;
BEGIN
  PERFORM set_config('univault.verification_event_purge', 'on', true);
  WITH bounds AS (
    SELECT c.chain_key,
           COALESCE(
             (SELECT min(e.chain_seq) FROM verification_events e
              WHERE e.chain_key = c.chain_key AND e.occurred_at >= cutoff),
             c.last_seq + 1
           ) - 1 AS upto
    FROM verification_event_chains c
  ), moved AS (
    UPDATE verification_event_chains c
    SET checkpoint_seq = b.upto, checkpoint_hash = e.event_hash
    FROM bounds b
    JOIN verification_events e ON e.chain_key = b.chain_key AND e.chain_seq = b.upto
    WHERE c.chain_key = b.chain_key AND b.upto > c.checkpoint_seq
    RETURNING c.chain_key, b.upto
  )
  DELETE FROM verification_events e
  USING moved
  WHERE e.chain_key = moved.chain_key AND e.chain_seq <= moved.upto;
  GET DIAGNOSTICS purged = ROW_COUNT;
  PERFORM set_config('univault.verification_event_purge', 'off', true);
  RETURN purged;
END
$$ LANGUAGE plpgsql;
