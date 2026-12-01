-- UniVault – verifiable identity of verifiers (Decision 039)
--
--   verifier_profiles                 what a verifier says about itself, and whether UniVault has verified it
--   verifier_profile_change_events    who changed which FIELDS of a profile, and when. NAMES ONLY. Append-only
--   verifier_verification_events      every change of verification_status: by an operator (CLI) or by an edit. Append-only
--   verifier_keys, platform_keys      PUBLIC ES256 keys (private keys stay encrypted in the key source)

-- ---------------------------------------------------------------------------
-- Profiles
-- ---------------------------------------------------------------------------
CREATE TYPE verifier_verification_status AS ENUM ('unverified', 'verified');

-- What the organisation does with the data: the old description, under the name that holders are shown
ALTER TABLE verifier_profiles RENAME COLUMN description TO purpose;
ALTER TABLE verifier_profiles
  ADD COLUMN display_name_si          text CHECK (length(display_name_si) BETWEEN 2 AND 120),
  ADD COLUMN legal_name               text,
  ADD COLUMN business_registration_no text CHECK (business_registration_no ~ '^[A-Za-z0-9][A-Za-z0-9 /.-]{1,39}$'),
  ADD COLUMN privacy_policy_url       text
    CHECK (length(privacy_policy_url) <= 200 AND privacy_policy_url ~ '^https://[^\s/?#@]+(/[^\s?#@]*)?$'),
  ADD COLUMN contact_email            text
    CHECK (length(contact_email) <= 254 AND contact_email ~ '^[^@\s]+@[^@\s]+$'),
  -- Nobody has verified the profiles that exist: that is a decision of the operator (npm run org:verify)
  ADD COLUMN verification_status      verifier_verification_status NOT NULL DEFAULT 'unverified',
  ADD COLUMN verified_at              timestamptz,
  ADD CONSTRAINT verifier_profiles_verified
    CHECK ((verification_status = 'verified') = (verified_at IS NOT NULL));

-- The trigger would set updated_at: this is not an edit
ALTER TABLE verifier_profiles DISABLE TRIGGER verifier_profiles_updated_at;
UPDATE verifier_profiles p
  SET legal_name   = translate(o.name, '<>', '()'),
      display_name = translate(p.display_name, '<>', '()'),
      purpose      = translate(p.purpose, '<>', '()')
  FROM organisations o WHERE o.id = p.organisation_id;
ALTER TABLE verifier_profiles ENABLE TRIGGER verifier_profiles_updated_at;
ALTER TABLE verifier_profiles
  ALTER COLUMN legal_name SET NOT NULL,
  ADD CONSTRAINT verifier_profiles_legal_name CHECK (length(legal_name) BETWEEN 2 AND 200),
  -- No HTML in what holders are shown
  ADD CONSTRAINT verifier_profiles_no_html
    CHECK (concat_ws('', display_name, display_name_si, legal_name, purpose) !~ '[<>]');

-- ---------------------------------------------------------------------------
-- Audit
-- ---------------------------------------------------------------------------
CREATE TABLE verifier_profile_change_events (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id text NOT NULL REFERENCES organisations (id) ON DELETE RESTRICT,
  staff_id        uuid NOT NULL REFERENCES organisation_staff (id) ON DELETE RESTRICT,
  changed_fields  text[] NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  -- The fields there are, so that a value cannot be stored by mistake
  CONSTRAINT verifier_profile_change_events_fields CHECK (
    cardinality(changed_fields) >= 1
    AND array_position(changed_fields, NULL) IS NULL
    AND changed_fields <@ ARRAY['display_name', 'display_name_si', 'legal_name',
      'business_registration_no', 'website', 'privacy_policy_url', 'purpose', 'contact_email']
  )
);
CREATE INDEX verifier_profile_change_events_idx
  ON verifier_profile_change_events (organisation_id, created_at);

CREATE TABLE verifier_verification_events (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id text NOT NULL REFERENCES organisations (id) ON DELETE RESTRICT,
  to_status       verifier_verification_status NOT NULL,
  -- cli: an operator with access to the server, named in operator. profile_changed: an edit took it away
  cause           text NOT NULL CHECK (cause IN ('cli', 'profile_changed', 'seed')),
  operator        text CHECK (length(operator) BETWEEN 1 AND 100),
  created_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT verifier_verification_events_operator CHECK ((cause = 'cli') = (operator IS NOT NULL)),
  CONSTRAINT verifier_verification_events_edit
    CHECK (cause <> 'profile_changed' OR to_status = 'unverified')
);
CREATE INDEX verifier_verification_events_idx
  ON verifier_verification_events (organisation_id, created_at);

CREATE FUNCTION verifier_events_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER verifier_profile_change_events_no_change
  BEFORE UPDATE OR DELETE ON verifier_profile_change_events
  FOR EACH ROW EXECUTE FUNCTION verifier_events_append_only();
CREATE TRIGGER verifier_verification_events_no_change
  BEFORE UPDATE OR DELETE ON verifier_verification_events
  FOR EACH ROW EXECUTE FUNCTION verifier_events_append_only();

-- ---------------------------------------------------------------------------
-- Keys (public parts). Like issuer_keys, with ES256
-- ---------------------------------------------------------------------------
CREATE TABLE verifier_keys (
  kid             text PRIMARY KEY CHECK (kid ~ '^[A-Za-z0-9_-]{43}$'),  -- RFC 7638 thumbprint
  organisation_id text NOT NULL REFERENCES organisations (id) ON DELETE RESTRICT,
  alg             text NOT NULL DEFAULT 'ES256' CHECK (alg = 'ES256'),
  public_jwk      jsonb NOT NULL CHECK (public_jwk ->> 'kty' = 'EC' AND public_jwk ->> 'crv' = 'P-256'
                    AND public_jwk ->> 'kid' = kid AND NOT public_jwk ? 'd'),
  status          issuer_key_status NOT NULL DEFAULT 'active',
  created_at      timestamptz NOT NULL DEFAULT now(),
  retired_at      timestamptz,
  CHECK ((status = 'retired') = (retired_at IS NOT NULL))
);
CREATE UNIQUE INDEX verifier_keys_one_active ON verifier_keys (organisation_id) WHERE status = 'active';
CREATE TRIGGER verifier_keys_verifying_organisation
  BEFORE INSERT OR UPDATE OF organisation_id ON verifier_keys
  FOR EACH ROW EXECUTE FUNCTION require_verifying_organisation();

-- The platform's own key: it signs what UniVault says about a verifier
CREATE TABLE platform_keys (
  kid        text PRIMARY KEY CHECK (kid ~ '^[A-Za-z0-9_-]{43}$'),
  alg        text NOT NULL DEFAULT 'ES256' CHECK (alg = 'ES256'),
  public_jwk jsonb NOT NULL CHECK (public_jwk ->> 'kty' = 'EC' AND public_jwk ->> 'crv' = 'P-256'
               AND public_jwk ->> 'kid' = kid AND NOT public_jwk ? 'd'),
  status     issuer_key_status NOT NULL DEFAULT 'active',
  created_at timestamptz NOT NULL DEFAULT now(),
  retired_at timestamptz,
  CHECK ((status = 'retired') = (retired_at IS NOT NULL))
);
CREATE UNIQUE INDEX platform_keys_one_active ON platform_keys (status) WHERE status = 'active';
