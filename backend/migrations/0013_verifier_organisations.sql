-- UniVault – organisations that issue and/or verify (Decision 037)
--
--   issuers       becomes organisations: one row per organisation, with what it may do (can_issue,
--                 can_verify). RENAMED, not copied: every id, foreign key, index and row stays as it is,
--                 so credentials already issued keep their issuer identifier.
--   issuers       is now a VIEW of the organisations that may issue. Everything that looks an issuer up
--                 (metadata, key sets, token, nonce, status, events) reads it, so an organisation that
--                 only verifies does not exist there.
--   issuer_staff  becomes organisation_staff. The old role becomes issuer_role (admin → issuer_admin,
--                 officer → issuer_officer); verifier_role is the role in the verifier portal.
--   verifier_profiles  how a verifier presents itself to holders.
--
-- Constraint, index and trigger names made by earlier migrations keep their old names.

-- ---------------------------------------------------------------------------
-- Organisations and their capabilities
-- ---------------------------------------------------------------------------
ALTER TABLE issuers RENAME TO organisations;
ALTER TABLE organisations
  -- true for every organisation there was. An organisation that only verifies must say so: with the
  -- default it has no issuer_type and organisations_issuer_type refuses it
  ADD COLUMN can_issue  boolean NOT NULL DEFAULT true,
  ADD COLUMN can_verify boolean NOT NULL DEFAULT false,
  ALTER COLUMN issuer_type DROP NOT NULL,
  ADD CONSTRAINT organisations_some_capability CHECK (can_issue OR can_verify),
  -- The issuer type (which credentials it issues) belongs to the capability, and to nothing else
  ADD CONSTRAINT organisations_issuer_type CHECK (can_issue = (issuer_type IS NOT NULL));

-- WITH CHECK OPTION: nothing can be written through the view that it does not show
CREATE VIEW issuers AS
  SELECT id, name, issuer_type, email_domain, created_at, updated_at
  FROM organisations
  WHERE can_issue
  WITH CHECK OPTION;

-- ---------------------------------------------------------------------------
-- Staff: at most one role per portal, in their own organisation only
-- ---------------------------------------------------------------------------
CREATE TYPE issuer_portal_role AS ENUM ('issuer_admin', 'issuer_officer');
CREATE TYPE verifier_portal_role AS ENUM ('verifier_admin', 'verifier_officer');

ALTER TABLE issuer_staff RENAME TO organisation_staff;
ALTER TABLE organisation_staff RENAME COLUMN issuer_id TO organisation_id;
ALTER TABLE organisation_staff RENAME COLUMN role TO issuer_role;
-- A type change, not an UPDATE: no trigger runs, so updated_at keeps its value
ALTER TABLE organisation_staff
  ALTER COLUMN issuer_role DROP DEFAULT,
  ALTER COLUMN issuer_role DROP NOT NULL,
  ALTER COLUMN issuer_role TYPE issuer_portal_role
    USING (('issuer_' || issuer_role::text)::issuer_portal_role),
  ADD COLUMN verifier_role verifier_portal_role,
  ADD CONSTRAINT organisation_staff_some_role CHECK (num_nonnulls(issuer_role, verifier_role) >= 1);
DROP TYPE staff_role;

-- ---------------------------------------------------------------------------
-- Verifier profiles
-- ---------------------------------------------------------------------------
CREATE TABLE verifier_profiles (
  organisation_id text PRIMARY KEY REFERENCES organisations (id) ON DELETE CASCADE,
  display_name    text NOT NULL CHECK (length(display_name) BETWEEN 2 AND 120),
  -- https, a host, an optional path; no user name, query or fragment
  website         text CHECK (length(website) <= 200 AND website ~ '^https://[^\s/?#@]+(/[^\s?#@]*)?$'),
  description     text CHECK (length(description) BETWEEN 1 AND 500),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER verifier_profiles_updated_at BEFORE UPDATE ON verifier_profiles
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------------------------------------------------------------------------
-- Capabilities are enforced by the database too, not only by the API.
-- An organisation that does not exist is left to the foreign key.
-- ---------------------------------------------------------------------------
CREATE FUNCTION require_issuing_organisation() RETURNS trigger AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM organisations o WHERE o.id = NEW.issuer_id AND NOT o.can_issue) THEN
    RAISE EXCEPTION 'organisation % may not issue credentials', NEW.issuer_id;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER issuer_keys_issuing_organisation BEFORE INSERT OR UPDATE OF issuer_id ON issuer_keys
  FOR EACH ROW EXECUTE FUNCTION require_issuing_organisation();
CREATE TRIGGER holders_issuing_organisation BEFORE INSERT OR UPDATE OF issuer_id ON holders
  FOR EACH ROW EXECUTE FUNCTION require_issuing_organisation();
CREATE TRIGGER credential_records_issuing_organisation
  BEFORE INSERT OR UPDATE OF issuer_id ON credential_records
  FOR EACH ROW EXECUTE FUNCTION require_issuing_organisation();

CREATE FUNCTION require_verifying_organisation() RETURNS trigger AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM organisations o WHERE o.id = NEW.organisation_id AND NOT o.can_verify) THEN
    RAISE EXCEPTION 'organisation % may not verify credentials', NEW.organisation_id;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER verifier_profiles_verifying_organisation
  BEFORE INSERT OR UPDATE OF organisation_id ON verifier_profiles
  FOR EACH ROW EXECUTE FUNCTION require_verifying_organisation();

-- A role only for a portal that the organisation uses
CREATE FUNCTION require_capability_for_role() RETURNS trigger AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM organisations o
    WHERE o.id = NEW.organisation_id
      AND ((NEW.issuer_role IS NOT NULL AND NOT o.can_issue)
        OR (NEW.verifier_role IS NOT NULL AND NOT o.can_verify))
  ) THEN
    RAISE EXCEPTION 'organisation % does not have the capability for this role', NEW.organisation_id;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER organisation_staff_role_capability
  BEFORE INSERT OR UPDATE OF organisation_id, issuer_role, verifier_role ON organisation_staff
  FOR EACH ROW EXECUTE FUNCTION require_capability_for_role();
