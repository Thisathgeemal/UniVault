-- Anomaly results of the AI service (Decisions 082-084, docs/ai/integration.md): event schema version 5.
--
-- verification_results: the anomaly result of a checked presentation (verified / rejected), stored with the result in the
--   transaction that ends the session (results are append-only: it is never added later). All anomaly columns are null
--   for results written before this migration.
-- verification_events: a score is never written INTO the event it scores (the row is hashed and append-only). It is a NEW
--   event of type anomaly_scored in the same chain, pointing at the scored event (scored_event_id), with the anomaly
--   columns; every other event has none of them. The synchronous score of a verified / rejected event is appended in the
--   same transaction as the event; the background score of a session_created / submission_refused event later, in its
--   own transaction. scored_event_id has no foreign key: the retention purge deletes a chain's oldest rows first, so the
--   scored event may go before its score.
--
--   anomaly_status            scored | not_scored
--   anomaly_label             normal | suspicious (= score >= threshold); null when not scored
--   anomaly_score             0-1, 4 decimals (the service's); anomaly_threshold the service's threshold (0-1, exclusive)
--   anomaly_model_version     e.g. iforest-v1; anomaly_contract_version the contract version of the request (1.0-1.2)
--   anomaly_reasons           the service's top features: request FIELD NAMES only, at most 5, never values
--   anomaly_not_scored_reason why there is no score (fixed list below); null when scored
--   anomaly_latency_ms        the backend's wall time of the attempt (null when nothing was attempted)
--   anomaly_scored_at         when the attempt ended

CREATE FUNCTION anomaly_fields_valid(
  status text, label text, score double precision, threshold double precision, model text, contract text,
  reasons text[], not_scored text, latency integer, scored_at timestamptz
) RETURNS boolean AS $$
  SELECT CASE status
    WHEN 'scored' THEN
      label IS NOT NULL
      AND score IS NOT NULL AND score >= 0 AND score <= 1
      AND threshold IS NOT NULL AND threshold > 0 AND threshold < 1
      AND label = CASE WHEN score >= threshold THEN 'suspicious' ELSE 'normal' END
      AND model IS NOT NULL AND model ~ '^[a-z0-9][a-z0-9._-]{0,63}$'
      AND contract IS NOT NULL AND contract IN ('1.0', '1.1', '1.2')
      AND reasons IS NOT NULL AND cardinality(reasons) <= 5
      AND array_position(reasons, NULL) IS NULL
      AND array_to_string(reasons, ',') ~ '^([a-z][a-z0-9_]{0,63}(,|$))*$'
      AND not_scored IS NULL
      AND latency IS NOT NULL AND latency >= 0
      AND scored_at IS NOT NULL
    WHEN 'not_scored' THEN
      label IS NULL AND score IS NULL AND threshold IS NULL AND model IS NULL AND contract IS NULL AND reasons IS NULL
      AND not_scored IS NOT NULL AND not_scored IN (
        'timeout', 'unavailable', 'unauthorized', 'invalid_request', 'invalid_response', 'server_error',
        'circuit_open', 'disabled', 'queue_full', 'error'
      )
      AND (latency IS NULL OR latency >= 0)
      AND scored_at IS NOT NULL
    ELSE false
  END
$$ LANGUAGE sql IMMUTABLE;

ALTER TABLE verification_results
  ADD COLUMN anomaly_status text,
  ADD COLUMN anomaly_label text,
  ADD COLUMN anomaly_score double precision,
  ADD COLUMN anomaly_threshold double precision,
  ADD COLUMN anomaly_model_version text,
  ADD COLUMN anomaly_contract_version text,
  ADD COLUMN anomaly_reasons text[],
  ADD COLUMN anomaly_not_scored_reason text,
  ADD COLUMN anomaly_latency_ms integer,
  ADD COLUMN anomaly_scored_at timestamptz;

ALTER TABLE verification_results
  -- older results have none; a new one has a consistent set
  ADD CONSTRAINT verification_results_anomaly CHECK (
    CASE WHEN anomaly_status IS NULL THEN
      anomaly_label IS NULL AND anomaly_score IS NULL AND anomaly_threshold IS NULL AND anomaly_model_version IS NULL
      AND anomaly_contract_version IS NULL AND anomaly_reasons IS NULL AND anomaly_not_scored_reason IS NULL
      AND anomaly_latency_ms IS NULL AND anomaly_scored_at IS NULL
    ELSE
      anomaly_fields_valid(anomaly_status, anomaly_label, anomaly_score, anomaly_threshold, anomaly_model_version,
        anomaly_contract_version, anomaly_reasons, anomaly_not_scored_reason, anomaly_latency_ms, anomaly_scored_at)
    END
  );

ALTER TABLE verification_events
  ADD COLUMN scored_event_id uuid,
  ADD COLUMN anomaly_status text,
  ADD COLUMN anomaly_label text,
  ADD COLUMN anomaly_score double precision,
  ADD COLUMN anomaly_threshold double precision,
  ADD COLUMN anomaly_model_version text,
  ADD COLUMN anomaly_contract_version text,
  ADD COLUMN anomaly_reasons text[],
  ADD COLUMN anomaly_not_scored_reason text,
  ADD COLUMN anomaly_latency_ms integer,
  ADD COLUMN anomaly_scored_at timestamptz;

ALTER TABLE verification_events DROP CONSTRAINT verification_events_type;
ALTER TABLE verification_events
  ADD CONSTRAINT verification_events_type CHECK (event_type IN (
    'session_created', 'request_retrieved', 'request_fetch_limit_exceeded', 'response_received', 'verified',
    'rejected', 'declined', 'expired', 'cancelled', 'submission_refused', 'result_viewed', 'anomaly_scored'
  ));

-- an anomaly_scored event of a refusal without an organisation has no session either (the platform chain)
ALTER TABLE verification_events DROP CONSTRAINT verification_events_scope;
ALTER TABLE verification_events
  ADD CONSTRAINT verification_events_scope CHECK (
    (session_id IS NULL OR org_id IS NOT NULL)
    AND (event_type IN ('submission_refused', 'anomaly_scored') OR session_id IS NOT NULL)
  );

ALTER TABLE verification_events
  ADD CONSTRAINT verification_events_anomaly CHECK (
    CASE WHEN event_type = 'anomaly_scored' THEN
      schema_version >= 5
      AND scored_event_id IS NOT NULL
      AND cardinality(reason_codes) = 0
      AND template_id IS NULL AND credential_type IS NULL AND issuer_org_id IS NULL AND status_result IS NULL
      AND device_platform IS NULL AND network_hint IS NULL AND request_fetch_count IS NULL
      AND anomaly_fields_valid(anomaly_status, anomaly_label, anomaly_score, anomaly_threshold, anomaly_model_version,
        anomaly_contract_version, anomaly_reasons, anomaly_not_scored_reason, anomaly_latency_ms, anomaly_scored_at)
    ELSE
      scored_event_id IS NULL AND anomaly_status IS NULL AND anomaly_label IS NULL AND anomaly_score IS NULL
      AND anomaly_threshold IS NULL AND anomaly_model_version IS NULL AND anomaly_contract_version IS NULL
      AND anomaly_reasons IS NULL AND anomaly_not_scored_reason IS NULL AND anomaly_latency_ms IS NULL
      AND anomaly_scored_at IS NULL
    END
  );

ALTER TABLE verification_events DROP CONSTRAINT verification_events_schema_version;
ALTER TABLE verification_events
  ADD CONSTRAINT verification_events_schema_version CHECK (schema_version IN (1, 2, 3, 4, 5));

-- the feature builder (ai-features.ts): a network hint's sessions in the last hour, any organisation
CREATE INDEX verification_events_hint_time ON verification_events (network_hint, occurred_at)
  WHERE network_hint IS NOT NULL;
-- and the score of one event
CREATE INDEX verification_events_scored_event ON verification_events (scored_event_id)
  WHERE scored_event_id IS NOT NULL;
