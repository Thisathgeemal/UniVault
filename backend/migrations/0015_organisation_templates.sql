-- UniVault – which verification templates an organisation uses (Decision 040)
--
--   organisation_templates   one row per organisation and template that somebody has decided about. NO ROW = NOT
--                            ENABLED. The templates themselves are code (@univault/claims-validation/templates): a row
--                            holds an id, never what is asked for.

CREATE TABLE organisation_templates (
  organisation_id text NOT NULL REFERENCES organisations (id) ON DELETE RESTRICT,
  template_id     text NOT NULL CHECK (template_id ~ '^[a-z][a-z0-9-]{2,59}$'),
  enabled         boolean NOT NULL,
  -- The last change. NULL: the seed
  updated_by      uuid REFERENCES organisation_staff (id) ON DELETE RESTRICT,
  updated_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organisation_id, template_id)
);

CREATE TRIGGER organisation_templates_verifying_organisation
  BEFORE INSERT OR UPDATE OF organisation_id ON organisation_templates
  FOR EACH ROW EXECUTE FUNCTION require_verifying_organisation();
