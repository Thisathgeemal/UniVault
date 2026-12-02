-- UniVault – the result of checking a presentation (Decision 043, docs/verification/presentation-verification.md)
--
--   verification_results       one per checked presentation: outcome, the five checks (ids, statuses, reason codes ONLY),
--                              the credential type, the issuer, when. Never a claim, never a part of a token
--   verification_disclosures   the template's claims of an ACCEPTED result only, until expires_at
--                              (VERIFICATION_RESULT_RETENTION_HOURS, default 24); deleted lazily after it. Stored as
--                              plain JSONB: encryption at rest is future work (presentation-verification.md §7)
--   verification_result_views  who looked at a result, and the NAMES of the claims shown. Append-only

-- 1. Results: the checks are exactly five objects of id, status, reasonCode and subChecks (of id, status, reasonCode)
CREATE FUNCTION verification_checks_valid(checks jsonb) RETURNS boolean AS $$
  SELECT jsonb_typeof(checks) = 'array'
    AND jsonb_array_length(checks) = 5
    AND (SELECT count(DISTINCT c ->> 'id') FROM jsonb_array_elements(checks) AS c) = 5
    AND NOT jsonb_path_exists(checks, 'strict $[*] ? (!(@.id == "issuer_signature" || @.id == "credential_integrity"
      || @.id == "holder_binding" || @.id == "revocation_status" || @.id == "policy"))')
    AND NOT jsonb_path_exists(checks, 'lax $[*] ? (!(@.status == "passed" || @.status == "failed" || @.status == "not_checked"))')
    AND NOT jsonb_path_exists(checks, 'lax $[*].subChecks[*] ? (!(@.status == "passed" || @.status == "failed" || @.status == "not_checked"))')
    -- nothing but these keys: no room for a value
    AND NOT jsonb_path_exists(checks, 'lax $[*].keyvalue() ? (@.key != "id" && @.key != "status" && @.key != "reasonCode" && @.key != "subChecks")')
    AND NOT jsonb_path_exists(checks, 'lax $[*].subChecks[*].keyvalue() ? (@.key != "id" && @.key != "status" && @.key != "reasonCode")')
    -- a reason code is a fixed code or null
    AND NOT jsonb_path_exists(checks, 'lax $[*] ? (@.reasonCode != null && !(@.reasonCode like_regex "^[a-z][a-z0-9_]{1,39}$"))')
    AND NOT jsonb_path_exists(checks, 'lax $[*].subChecks[*] ? (@.reasonCode != null && !(@.reasonCode like_regex "^[a-z][a-z0-9_]{1,39}$"))')
    AND NOT jsonb_path_exists(checks, 'lax $[*].subChecks[*].id ? (!(@ like_regex "^[a-z][a-z0-9_]{1,39}$"))');
$$ LANGUAGE sql IMMUTABLE;

-- Every check passed (and none is missing): the ONLY case of an accepted result
CREATE FUNCTION verification_checks_all_passed(checks jsonb) RETURNS boolean AS $$
  SELECT jsonb_array_length(checks) = 5
    AND NOT jsonb_path_exists(checks, 'lax $[*] ? (@.status != "passed")');
$$ LANGUAGE sql IMMUTABLE;

CREATE TABLE verification_results (
  session_id         uuid PRIMARY KEY REFERENCES verification_sessions (id) ON DELETE RESTRICT,
  organisation_id    text NOT NULL REFERENCES organisations (id) ON DELETE RESTRICT,
  outcome            text NOT NULL CHECK (outcome IN ('accepted', 'rejected')),
  checks             jsonb NOT NULL CHECK (verification_checks_valid(checks)),
  first_failure_code text CHECK (first_failure_code ~ '^[a-z][a-z0-9_]{1,39}$'),
  -- vct, only once signature and integrity held
  credential_type    text CHECK (char_length(credential_type) <= 200),
  -- the UniVault issuer that iss named (its signature may still have failed: see checks)
  issuer_org_id      text REFERENCES organisations (id) ON DELETE RESTRICT,
  verified_at        timestamptz NOT NULL,
  -- when the disclosed claims are (or were) deleted: accepted results only
  retention_expires_at timestamptz CHECK (retention_expires_at > verified_at),
  -- accepted exactly when all five passed; a rejection always says why
  CONSTRAINT verification_results_outcome CHECK (
    (outcome = 'accepted') = verification_checks_all_passed(checks)
    AND (outcome = 'accepted') = (first_failure_code IS NULL)
    AND (outcome = 'accepted') = (retention_expires_at IS NOT NULL)
  ),
  -- for the composite key of verification_disclosures: only an accepted result can have disclosures
  UNIQUE (session_id, outcome)
);
CREATE INDEX verification_results_org_idx ON verification_results (organisation_id, verified_at DESC);
CREATE TRIGGER verification_results_no_change
  BEFORE UPDATE OR DELETE ON verification_results
  FOR EACH ROW EXECUTE FUNCTION verifier_events_append_only();

-- 2. Disclosures: only of an accepted result (the composite key with the fixed outcome), only until expires_at
CREATE TABLE verification_disclosures (
  session_id      uuid PRIMARY KEY,
  outcome         text NOT NULL DEFAULT 'accepted' CHECK (outcome = 'accepted'),
  organisation_id text NOT NULL REFERENCES organisations (id) ON DELETE RESTRICT,
  claims          jsonb NOT NULL CHECK (jsonb_typeof(claims) = 'object'),
  created_at      timestamptz NOT NULL,
  expires_at      timestamptz NOT NULL CHECK (expires_at > created_at),
  FOREIGN KEY (session_id, outcome) REFERENCES verification_results (session_id, outcome) ON DELETE RESTRICT
);
CREATE INDEX verification_disclosures_expiry_idx ON verification_disclosures (expires_at);

-- 3. Who looked at a result: staff, session, the names of the claims shown (never a value)
CREATE TABLE verification_result_views (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id      uuid NOT NULL REFERENCES verification_results (session_id) ON DELETE RESTRICT,
  organisation_id text NOT NULL REFERENCES organisations (id) ON DELETE RESTRICT,
  staff_id        uuid NOT NULL REFERENCES organisation_staff (id) ON DELETE RESTRICT,
  claim_names     text[] NOT NULL CHECK (
    cardinality(claim_names) <= 20
    AND array_to_string(claim_names, ',') ~ '^([a-z][a-z0-9_]{0,63}(,[a-z][a-z0-9_]{0,63})*)?$'
  ),
  viewed_at       timestamptz NOT NULL
);
CREATE INDEX verification_result_views_idx ON verification_result_views (session_id, viewed_at);
CREATE TRIGGER verification_result_views_no_change
  BEFORE UPDATE OR DELETE ON verification_result_views
  FOR EACH ROW EXECUTE FUNCTION verifier_events_append_only();
