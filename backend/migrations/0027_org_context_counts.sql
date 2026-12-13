-- Two organisation context inputs for the anomaly service (Decision 075; contract 1.2, docs/api/ai-service/README.md):
-- event schema version 4. Both are computed by recordEvent() from the database at the event, in its transaction, after
-- the chain head is locked (so the events of one organisation are counted in their order of writing); never passed in.
--
--   org_distinct_credentials_1h     DISTINCT activity hashes in credential_activity (Decision 071) of the organisation in
--                                   (occurred_at - 1 h, occurred_at]: an approximation of distinct holders (one holder may
--                                   hold several credentials; a credential shown on both sides of 00:00 UTC has two day
--                                   hashes). Only the COUNT is stored: the hashes never leave credential_activity. 0 for
--                                   an event without an organisation.
--   org_seconds_since_last_session  whole seconds from the organisation's latest session_created event recorded before
--                                   this one (a session_created event never counts itself), capped at 315 360 000
--                                   (10 years); null for the organisation's first session ever and for an event without an
--                                   organisation.

-- the distinct count: one organisation's rows of the last hour
CREATE INDEX credential_activity_org_time ON credential_activity (org_id, occurred_at);

ALTER TABLE verification_events
  ADD COLUMN org_distinct_credentials_1h integer,
  ADD COLUMN org_seconds_since_last_session integer;

ALTER TABLE verification_events
  -- version 4: the distinct count is always known (0 without an organisation), the gap is null or within range, and an
  -- event without an organisation has neither; older rows never hold either
  ADD CONSTRAINT verification_events_org_context CHECK (
    CASE WHEN schema_version >= 4 THEN
      org_distinct_credentials_1h IS NOT NULL
      AND org_distinct_credentials_1h BETWEEN 0 AND 1000000
      AND (org_seconds_since_last_session IS NULL OR org_seconds_since_last_session BETWEEN 0 AND 315360000)
      AND (org_id IS NOT NULL OR (org_distinct_credentials_1h = 0 AND org_seconds_since_last_session IS NULL))
    ELSE
      org_distinct_credentials_1h IS NULL AND org_seconds_since_last_session IS NULL
    END
  );

ALTER TABLE verification_events DROP CONSTRAINT verification_events_schema_version;
ALTER TABLE verification_events
  ADD CONSTRAINT verification_events_schema_version CHECK (schema_version IN (1, 2, 3, 4));
