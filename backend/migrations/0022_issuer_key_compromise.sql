-- UniVault – issuer keys: validity windows and compromised keys (Decision 058, docs/verification/presentation-verification.md §2.3)
--
--   A key's validity window is [created_at, retired_at] (retired_at NULL = still active): a presented credential must
--   have been issued (iat) inside the window of the key that signed it, so a retired key still verifies the credentials
--   it signed while it was active, and nothing newer.
--   compromised_at: the key must no longer be trusted at all (it may have leaked). Every credential it signed is refused
--   (issuer_key_revoked), and it is left out of the issuer's published JWKS. Only a retired key can be marked (rotate
--   first: npm run keys:compromise refuses an active one), and the mark is final.

ALTER TABLE issuer_keys ADD COLUMN compromised_at timestamptz;
ALTER TABLE issuer_keys ADD CONSTRAINT issuer_keys_compromised_retired
  CHECK (compromised_at IS NULL OR (status = 'retired' AND compromised_at >= created_at));

CREATE FUNCTION issuer_keys_compromise_is_final() RETURNS trigger AS $$
BEGIN
  IF OLD.compromised_at IS NOT NULL AND NEW.compromised_at IS DISTINCT FROM OLD.compromised_at THEN
    RAISE EXCEPTION 'a compromised issuer key stays compromised';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER issuer_keys_compromise_final BEFORE UPDATE ON issuer_keys
  FOR EACH ROW EXECUTE FUNCTION issuer_keys_compromise_is_final();
