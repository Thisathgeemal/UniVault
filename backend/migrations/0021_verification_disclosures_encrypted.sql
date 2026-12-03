-- UniVault – the disclosed claims of accepted verifications encrypted at rest (Decision 050,
-- docs/security/verification-data-encryption.md)
--
--   verification_disclosures.claims (plain JSONB) is replaced by `ciphertext`: "v1.<kid>.<iv>.<ciphertext+tag>", AES-256-GCM
--   with the data key of the key store and the session id as associated data. The CHECK refuses anything else, so a
--   plain value can no longer be stored.
--   Plaintext rows of before are DELETED, not encrypted: they are kept for 24 hours at most anyway, and encrypting
--   them would need the data key inside a migration. Their results stay; the claims show as unavailable.
--   verification_result_views.disclosures: what a view showed of the claims (shown, none, expired, unavailable);
--   'unavailable' after a decryption failure is the audit of it. Older views: NULL.

DELETE FROM verification_disclosures;

ALTER TABLE verification_disclosures DROP COLUMN claims;
ALTER TABLE verification_disclosures ADD COLUMN ciphertext text NOT NULL CHECK (
  ciphertext ~ '^v1\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{24,}$'
  AND char_length(ciphertext) <= 400000
);

ALTER TABLE verification_result_views ADD COLUMN disclosures text CHECK (
  disclosures IN ('shown', 'none', 'expired', 'unavailable')
);
