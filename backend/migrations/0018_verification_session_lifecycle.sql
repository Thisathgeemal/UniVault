-- UniVault – the lifecycle of a verification session (Decision 042, docs/api/verification-sessions-api.md §2)
--
--   verification_sessions        status becomes text with a CHECK and eight states; 'expired' is now STORED (lazily, by the
--                                first read or write after expires_at: src/services/verification-session-lifecycle.ts) so
--                                that `version` changes with it; request_fetched → request_retrieved
--   verification_session_events  every change of status: session, organisation, from, to, reason code, time. Append-only.
--                                NO HOLDER DATA, no token, no nonce, nothing a wallet wrote except a whitelisted code

-- 1. The old rules name the enum's values
ALTER TABLE verification_sessions
  DROP CONSTRAINT verification_sessions_fetched,
  DROP CONSTRAINT verification_sessions_completed;
ALTER TABLE verification_sessions ALTER COLUMN status DROP DEFAULT;
ALTER TABLE verification_sessions ALTER COLUMN status TYPE text
  USING (CASE status::text WHEN 'request_fetched' THEN 'request_retrieved' ELSE status::text END);
DROP TYPE verification_session_status;

ALTER TABLE verification_sessions RENAME COLUMN fetched_at TO request_retrieved_at;
ALTER TABLE verification_sessions
  ADD COLUMN version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  ADD COLUMN response_received_at timestamptz,
  -- A fixed code (an OpenID4VP error code of the wallet from a whitelist, or the verifier's own); never free text
  ADD COLUMN outcome_reason_code text CHECK (outcome_reason_code ~ '^[a-z][a-z0-9_]{1,39}$');

-- 2. Open sessions that are over: expired, ended at their end
UPDATE verification_sessions
  SET status = 'expired', completed_at = expires_at, version = version + 1
  WHERE status IN ('pending', 'request_retrieved') AND expires_at <= now();

ALTER TABLE verification_sessions ALTER COLUMN status SET DEFAULT 'pending';
ALTER TABLE verification_sessions
  ADD CONSTRAINT verification_sessions_status CHECK (status IN (
    'pending', 'request_retrieved', 'response_received',
    'verified', 'rejected', 'declined', 'expired', 'cancelled'
  )),
  -- Handed out: with a nonce and a time, and the other way round
  ADD CONSTRAINT verification_sessions_retrieved CHECK (
    (request_retrieved_at IS NOT NULL) = (nonce_hash IS NOT NULL)
    AND (request_retrieved_at IS NOT NULL) = (fetches > 0)
    AND (status <> 'pending' OR request_retrieved_at IS NULL)
    AND (status NOT IN ('request_retrieved', 'response_received', 'verified', 'rejected', 'declined')
         OR request_retrieved_at IS NOT NULL)
  ),
  -- A presentation came: for these states, and never for the others
  ADD CONSTRAINT verification_sessions_response CHECK (
    (status NOT IN ('response_received', 'verified', 'rejected') OR response_received_at IS NOT NULL)
    AND (status NOT IN ('pending', 'request_retrieved', 'declined') OR response_received_at IS NULL)
  ),
  ADD CONSTRAINT verification_sessions_completed CHECK (
    (completed_at IS NOT NULL) = (status IN ('verified', 'rejected', 'declined', 'expired', 'cancelled'))
  ),
  -- A reason for an outcome of the holder's side only; a decline always has one
  ADD CONSTRAINT verification_sessions_outcome CHECK (
    (status <> 'declined' OR outcome_reason_code IS NOT NULL)
    AND (outcome_reason_code IS NULL OR status IN ('verified', 'rejected', 'declined'))
  );

-- 3. Final states never change
CREATE FUNCTION verification_sessions_final() RETURNS trigger AS $$
BEGIN
  IF OLD.status IN ('verified', 'rejected', 'declined', 'expired', 'cancelled') THEN
    RAISE EXCEPTION 'verification session % is final (%)', OLD.id, OLD.status;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER verification_sessions_final
  BEFORE UPDATE ON verification_sessions
  FOR EACH ROW EXECUTE FUNCTION verification_sessions_final();

CREATE INDEX verification_sessions_completed_idx
  ON verification_sessions (organisation_id, completed_at DESC) WHERE completed_at IS NOT NULL;

-- 4. The history of each session
CREATE TABLE verification_session_events (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id      uuid NOT NULL REFERENCES verification_sessions (id) ON DELETE RESTRICT,
  organisation_id text NOT NULL REFERENCES organisations (id) ON DELETE RESTRICT,
  -- NULL: the session was created
  from_status     text CHECK (from_status IN (
    'pending', 'request_retrieved', 'response_received',
    'verified', 'rejected', 'declined', 'expired', 'cancelled'
  )),
  to_status       text NOT NULL CHECK (to_status IN (
    'pending', 'request_retrieved', 'response_received',
    'verified', 'rejected', 'declined', 'expired', 'cancelled'
  )),
  reason_code     text CHECK (reason_code ~ '^[a-z][a-z0-9_]{1,39}$'),
  created_at      timestamptz NOT NULL DEFAULT now(),
  CHECK ((from_status IS NULL) = (to_status = 'pending'))
);
CREATE INDEX verification_session_events_idx
  ON verification_session_events (session_id, created_at);
CREATE TRIGGER verification_session_events_no_change
  BEFORE UPDATE OR DELETE ON verification_session_events
  FOR EACH ROW EXECUTE FUNCTION verifier_events_append_only();
