-- Two server timings for NFR-07 (Decision 067, docs/testing/performance/nfr-07-measurement-plan.md): event schema version 2.
--   handling_ms        the response endpoint's own work, from reading the answer to the final state (verified / rejected /
--                      declined), measured with performance.now() in receiveResponse()
--   request_object_ms  the request_uri's own work: handle lookup, nonce, signature and the fetch transaction (request_retrieved)
-- Durations only (whole milliseconds, never negative): no identifier, no value of a presentation. Rows written before this
-- migration keep schema_version 1 and null in both; their hashes are unchanged (the hash covers the two fields only from
-- version 2 on, verification-events.ts eventHashOf()).

ALTER TABLE verification_events
  ADD COLUMN handling_ms integer,
  ADD COLUMN request_object_ms integer;

ALTER TABLE verification_events
  ADD CONSTRAINT verification_events_server_timings CHECK (
    (handling_ms IS NULL OR handling_ms >= 0)
    AND (request_object_ms IS NULL OR request_object_ms >= 0)
  ),
  -- a version 1 row never holds them (it was written before they existed)
  ADD CONSTRAINT verification_events_timings_need_v2 CHECK (
    schema_version >= 2 OR (handling_ms IS NULL AND request_object_ms IS NULL)
  );

ALTER TABLE verification_events DROP CONSTRAINT verification_events_schema_version;
ALTER TABLE verification_events
  ADD CONSTRAINT verification_events_schema_version CHECK (schema_version IN (1, 2));
