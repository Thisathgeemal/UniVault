-- UniVault – history of which verification templates an organisation used (Decision 040)
--
--   organisation_template_events   every time a template was enabled or disabled: who, when, which, on or off.
--                                  Append-only; organisation_templates holds the state

CREATE TABLE organisation_template_events (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id text NOT NULL REFERENCES organisations (id) ON DELETE RESTRICT,
  template_id     text NOT NULL CHECK (template_id ~ '^[a-z][a-z0-9-]{2,59}$'),
  enabled         boolean NOT NULL,
  -- NULL: the seed
  staff_id        uuid REFERENCES organisation_staff (id) ON DELETE RESTRICT,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX organisation_template_events_idx
  ON organisation_template_events (organisation_id, template_id, created_at);

-- What is known of the time before: the last change of each row
INSERT INTO organisation_template_events (organisation_id, template_id, enabled, staff_id, created_at)
  SELECT organisation_id, template_id, enabled, updated_by, updated_at FROM organisation_templates;

CREATE TRIGGER organisation_template_events_verifying_organisation
  BEFORE INSERT ON organisation_template_events
  FOR EACH ROW EXECUTE FUNCTION require_verifying_organisation();
CREATE TRIGGER organisation_template_events_no_change
  BEFORE UPDATE OR DELETE ON organisation_template_events
  FOR EACH ROW EXECUTE FUNCTION verifier_events_append_only();
