-- UniVault – verification sessions (Decision 041)
--
--   verification_sessions   one per presentation request of a verifier (OpenID4VP 1.0). NO HOLDER DATA: who asked, with
--                           which template, and how far it got. 'expired' is never stored: it is computed (Decision 013)

CREATE TYPE verification_session_status AS ENUM
  ('pending', 'request_fetched', 'response_received', 'verified', 'rejected', 'cancelled');

CREATE TABLE verification_sessions (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organisation_id     text NOT NULL REFERENCES organisations (id) ON DELETE RESTRICT,
  staff_id            uuid NOT NULL REFERENCES organisation_staff (id) ON DELETE RESTRICT,
  template_id         text NOT NULL CHECK (template_id ~ '^[a-z][a-z0-9-]{2,59}$'),
  template_version    integer NOT NULL CHECK (template_version >= 1),
  -- SHA-256 (Base64URL) of the 256-bit value in request_uri and response_uri
  request_handle_hash text NOT NULL UNIQUE CHECK (request_handle_hash ~ '^[A-Za-z0-9_-]{43}$'),
  -- SHA-256 of the nonce of the request that was handed out LAST; the nonce itself is only in that request
  nonce_hash          text UNIQUE CHECK (nonce_hash ~ '^[A-Za-z0-9_-]{43}$'),
  -- Comes back with the response (§14.3.2); in every request of the session, so it is not hashed
  state               text NOT NULL UNIQUE CHECK (state ~ '^[A-Za-z0-9_-]{43}$'),
  status              verification_session_status NOT NULL DEFAULT 'pending',
  fetches             smallint NOT NULL DEFAULT 0 CHECK (fetches BETWEEN 0 AND 3),
  created_at          timestamptz NOT NULL DEFAULT now(),
  expires_at          timestamptz NOT NULL,
  fetched_at          timestamptz,
  completed_at        timestamptz,
  CHECK (expires_at > created_at),
  -- Handed out: with a nonce and a time, and the other way round
  CONSTRAINT verification_sessions_fetched CHECK (
    (fetched_at IS NOT NULL) = (nonce_hash IS NOT NULL)
    AND (fetched_at IS NOT NULL) = (fetches > 0)
    AND (status <> 'pending' OR fetched_at IS NULL)
    AND (status IN ('pending', 'cancelled') OR fetched_at IS NOT NULL)
  ),
  CONSTRAINT verification_sessions_completed CHECK (
    (completed_at IS NOT NULL) = (status IN ('verified', 'rejected', 'cancelled'))
  )
);
CREATE INDEX verification_sessions_organisation_idx
  ON verification_sessions (organisation_id, created_at DESC);

CREATE TRIGGER verification_sessions_verifying_organisation
  BEFORE INSERT OR UPDATE OF organisation_id ON verification_sessions
  FOR EACH ROW EXECUTE FUNCTION require_verifying_organisation();
