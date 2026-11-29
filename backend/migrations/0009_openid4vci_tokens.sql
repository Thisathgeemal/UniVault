-- UniVault – OpenID4VCI token and nonce endpoints (Decision 029)
--
-- A wallet redeems an offer in two steps: the pre-authorised code buys a short-lived access
-- token (POST /issuers/:issuerId/token), the token buys the signed credential
-- (POST /issuers/:issuerId/credential). Only SHA-256 hashes of codes, tokens and nonces are
-- stored; the signed credential is never stored.
--
--   credential_offers.code_redeemed_at   when the code was exchanged for a token (single use).
--                                        redeemed_at stays "the wallet collected the credential".
--   issuance_access_tokens               one token per offer, used_at = the credential was issued
--   issuance_nonces                      unused c_nonce values; the row is deleted when used

ALTER TABLE credential_offers ADD COLUMN code_redeemed_at timestamptz;

-- Offers collected before this migration had their code used too
UPDATE credential_offers SET code_redeemed_at = redeemed_at WHERE redeemed_at IS NOT NULL;

CREATE TABLE issuance_access_tokens (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- UNIQUE: the code is single use, so an offer has at most one token
  offer_id   uuid NOT NULL UNIQUE REFERENCES credential_offers (id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE CHECK (length(token_hash) = 43),
  expires_at timestamptz NOT NULL,
  used_at    timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (expires_at > created_at)
);

CREATE TABLE issuance_nonces (
  nonce_hash text PRIMARY KEY CHECK (length(nonce_hash) = 43),
  issuer_id  text NOT NULL REFERENCES issuers (id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (expires_at > created_at)
);
CREATE INDEX issuance_nonces_expiry_idx ON issuance_nonces (expires_at);
