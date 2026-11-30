-- UniVault – DPoP-bound access tokens (RFC 9449, Decision 031)
--
-- An access token is bound to the wallet key that signed the DPoP proof of the token request; the
-- credential endpoint accepts it only with a proof of the same key.
--
--   issuance_access_tokens.dpop_jkt   RFC 7638 thumbprint of that key. NULL only on tokens made before
--                                     this migration: they lived 300 seconds and are never accepted.
--   issuance_dpop_nonces              server-provided nonces (section 8): hashes, usable until they expire
--   issuance_dpop_proofs              proofs already used (section 11.1): hashes of thumbprint and jti,
--                                     kept as long as the proof would be accepted

ALTER TABLE issuance_access_tokens
  ADD COLUMN dpop_jkt text CHECK (dpop_jkt IS NULL OR length(dpop_jkt) = 43);

CREATE TABLE issuance_dpop_nonces (
  nonce_hash text PRIMARY KEY CHECK (length(nonce_hash) = 43),
  issuer_id  text NOT NULL REFERENCES issuers (id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (expires_at > created_at)
);
CREATE INDEX issuance_dpop_nonces_expiry_idx ON issuance_dpop_nonces (expires_at);

CREATE TABLE issuance_dpop_proofs (
  proof_hash text PRIMARY KEY CHECK (length(proof_hash) = 43),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (expires_at > created_at)
);
CREATE INDEX issuance_dpop_proofs_expiry_idx ON issuance_dpop_proofs (expires_at);
