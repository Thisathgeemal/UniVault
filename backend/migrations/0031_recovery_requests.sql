-- UniVault – recovery request mailbox (FR-WAL-04, holder side; Decision 091; docs/security/device-recovery.md §10)
--
-- A NEW phone starts a pseudonymous recovery request: it makes an ES256 request key and gets a short public code
-- (RQ-XXXX-XXXX, Crockford base32 with a check character). The holder gives the code to each issuer; staff link it to
-- the issuer's recovery case. Once the case is approved (four eyes, Decision 085), the replacement offers are attached to
-- the request and the wallet collects them by polling with a proof of possession of the request key. No identity data:
-- a request is a public key, a code and times.
--
--   recovery_requests          one per request: code, public key (+ thumbprint), status open → fulfilled | cancelled |
--                              expired (after expires_at, lazily and by the purge scheduler).
--   recovery_case_requests     the link: a case links AT MOST one request (primary key), a request may be linked to
--                              cases of several issuers.
--   recovery_request_offers    the offer attached for one credential of a linked case: its id and its QR content
--                              ENCRYPTED with the key store's data key 'recovery-mailbox' (AES-256-GCM, AAD = request
--                              id and credential id; never the plain code). Deleted when the request closes.
--   recovery_request_events    THE audit of requests (append-only): type, ids and a count, never a code, key or offer.

-- ---------------------------------------------------------------------------
-- 1. Requests
-- ---------------------------------------------------------------------------
CREATE TABLE recovery_requests (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- RQ- + 4 + - + 4 Crockford base32 characters (no I, L, O, U); the last one is a check character
  public_code        text NOT NULL UNIQUE CHECK (public_code ~ '^RQ-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$'),
  -- the public EC P-256 key ONLY (no private member: checked by the API, repeated here)
  request_public_jwk jsonb NOT NULL CHECK (
    request_public_jwk ->> 'kty' = 'EC' AND request_public_jwk ->> 'crv' = 'P-256'
    AND NOT (request_public_jwk ? 'd')
  ),
  -- RFC 7638 thumbprint of request_public_jwk: the key a poll's proof must be signed with
  request_jkt        text NOT NULL UNIQUE CHECK (length(request_jkt) = 43),
  status             text NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'fulfilled', 'cancelled', 'expired')),
  created_at         timestamptz NOT NULL,
  expires_at         timestamptz NOT NULL,
  last_polled_at     timestamptz,
  closed_at          timestamptz,
  CONSTRAINT recovery_requests_expiry CHECK (expires_at > created_at),
  CONSTRAINT recovery_requests_closed CHECK ((status = 'open') = (closed_at IS NULL))
);
CREATE INDEX recovery_requests_open_expiry ON recovery_requests (expires_at) WHERE status = 'open';

-- ---------------------------------------------------------------------------
-- 2. Links: one request per case, any number of cases (issuers) per request
-- ---------------------------------------------------------------------------
CREATE TABLE recovery_case_requests (
  case_id    uuid PRIMARY KEY REFERENCES recovery_cases (id) ON DELETE RESTRICT,
  request_id uuid NOT NULL REFERENCES recovery_requests (id) ON DELETE RESTRICT,
  linked_at  timestamptz NOT NULL
);
CREATE INDEX recovery_case_requests_request ON recovery_case_requests (request_id);

-- ---------------------------------------------------------------------------
-- 3. Offers attached to a request (encrypted; deleted when the request closes)
-- ---------------------------------------------------------------------------
CREATE TABLE recovery_request_offers (
  case_id       uuid NOT NULL,
  credential_id uuid NOT NULL,
  request_id    uuid NOT NULL REFERENCES recovery_requests (id) ON DELETE CASCADE,
  offer_id      uuid NOT NULL REFERENCES credential_offers (id) ON DELETE CASCADE,
  -- v1.<kid>.<iv>.<ciphertext+tag> (the format of Decision 050)
  sealed_offer  text NOT NULL CHECK (sealed_offer ~ '^v1\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{24,}$'),
  attached_at   timestamptz NOT NULL,
  collected_at  timestamptz,
  PRIMARY KEY (case_id, credential_id),
  FOREIGN KEY (case_id, credential_id)
    REFERENCES recovery_case_credentials (case_id, credential_id) ON DELETE RESTRICT
);
CREATE INDEX recovery_request_offers_request ON recovery_request_offers (request_id);

-- ---------------------------------------------------------------------------
-- 4. The audit of requests (append-only): never a code, key, proof or offer
-- ---------------------------------------------------------------------------
CREATE TABLE recovery_request_events (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  request_id  uuid NOT NULL REFERENCES recovery_requests (id) ON DELETE RESTRICT,
  event_type  text NOT NULL CHECK (event_type IN (
    'request_created', 'request_linked', 'offers_attached', 'offers_collected', 'request_cancelled',
    'request_fulfilled', 'request_expired'
  )),
  -- the case (and its organisation) of link, attach and collect events; null for the request's own events
  case_id     uuid REFERENCES recovery_cases (id) ON DELETE RESTRICT,
  org_id      text REFERENCES organisations (id) ON DELETE RESTRICT,
  -- the staff member who linked the request (request_linked only)
  staff_id    uuid REFERENCES organisation_staff (id) ON DELETE RESTRICT,
  item_count  integer CHECK (item_count IS NULL OR item_count BETWEEN 0 AND 50),
  created_at  timestamptz NOT NULL,
  CONSTRAINT recovery_request_events_case CHECK (
    (event_type IN ('request_linked', 'offers_attached', 'offers_collected'))
      = (case_id IS NOT NULL AND org_id IS NOT NULL)
  ),
  CONSTRAINT recovery_request_events_staff CHECK ((event_type = 'request_linked') = (staff_id IS NOT NULL))
);
CREATE INDEX recovery_request_events_request ON recovery_request_events (request_id, created_at);
CREATE FUNCTION recovery_request_events_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'recovery_request_events is append-only';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER recovery_request_events_no_change
  BEFORE UPDATE OR DELETE ON recovery_request_events
  FOR EACH ROW EXECUTE FUNCTION recovery_request_events_append_only();
