-- UniVault – holder records can be changed: optimistic concurrency and an audit trail (Decision 035)
--
--   holders.version          goes up by one with every change. An edit names the version it was made
--                            from; another version means somebody changed the record meanwhile (409).
--   holder_change_events     who changed which FIELDS of a holder record, and when. NAMES ONLY: never the
--                            old or the new value (data minimisation, PDPA). Append-only, like
--                            credential_status_events.

ALTER TABLE holders
  ADD COLUMN version integer NOT NULL DEFAULT 1 CHECK (version >= 1);
-- For the composite foreign key below: an event can only belong to the holder's own issuer
ALTER TABLE holders
  ADD CONSTRAINT holders_id_issuer_key UNIQUE (id, issuer_id);

CREATE TABLE holder_change_events (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  holder_id      uuid NOT NULL,
  issuer_id      text NOT NULL REFERENCES issuers (id) ON DELETE RESTRICT,
  -- RESTRICT, not SET NULL: the table is append-only, so the audit trail keeps its staff member
  staff_id       uuid NOT NULL REFERENCES issuer_staff (id) ON DELETE RESTRICT,
  changed_fields text[] NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (holder_id, issuer_id) REFERENCES holders (id, issuer_id) ON DELETE RESTRICT,
  CONSTRAINT holder_change_events_fields_count
    CHECK (cardinality(changed_fields) BETWEEN 1 AND 50 AND array_ndims(changed_fields) = 1),
  -- Claim names (lower case, digits, underscore), so that a value cannot be stored by mistake
  CONSTRAINT holder_change_events_fields_are_names
    CHECK (array_position(changed_fields, NULL) IS NULL
           AND array_to_string(changed_fields, ',') ~ '^[a-z][a-z0-9_]{0,59}(,[a-z][a-z0-9_]{0,59})*$')
);
CREATE INDEX holder_change_events_holder_idx ON holder_change_events (holder_id, created_at);

-- Append-only: history rows can be added, never changed or removed
CREATE FUNCTION holder_change_events_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'holder_change_events is append-only';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER holder_change_events_no_change
  BEFORE UPDATE OR DELETE ON holder_change_events
  FOR EACH ROW EXECUTE FUNCTION holder_change_events_append_only();
