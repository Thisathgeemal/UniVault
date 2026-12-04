-- UniVault – the status evidence of a verification result (Decision 061, docs/verification/presentation-verification.md §3.4, §6)
--
--   Which status the revocation_status check saw, where it came from, when it was checked, how old it was and the limit
--   that was applied (the platform's STATUS_MAX_AGE_SECONDS or the template's stricter maxStatusAgeSeconds, Decision 060).
--   A result records the status AT THE TIME OF VERIFICATION: a later revocation never changes it (the table is
--   append-only, migration 0019).
--
--   Nothing here identifies the credential or the holder: no jti, no issuer status timestamp (when the issuer last changed
--   the status is a near-unique value per credential, so it would let one verifier link two sessions of the same holder),
--   only the verifier's own clock and fixed codes. status_checked_at is the moment of the check (seconds after
--   verified_at at most), status_age_seconds a small integer.
--
--   All NULL: the status was not checked (no UniVault issuer named, or a result recorded before this migration).

ALTER TABLE verification_results
  ADD COLUMN status_result text CHECK (status_result IN
    ('active', 'revoked', 'superseded', 'expired', 'unknown', 'unavailable', 'stale')),
  ADD COLUMN status_source text CHECK (status_source IN ('live', 'cached', 'signed_list')),
  ADD COLUMN status_checked_at timestamptz,
  ADD COLUMN status_age_seconds integer CHECK (status_age_seconds >= 0),
  ADD COLUMN status_max_age_seconds integer CHECK (status_max_age_seconds BETWEEN 1 AND 86400);

-- The evidence is complete or absent; the limit is always known once the check ran; a lookup that answered has a source,
-- a time and an age, one that failed (unavailable, or unknown without a lookup) may have none
ALTER TABLE verification_results ADD CONSTRAINT verification_results_status_evidence CHECK (
  (status_result IS NULL) = (status_max_age_seconds IS NULL)
  AND (status_result IS NOT NULL OR (status_source IS NULL AND status_checked_at IS NULL AND status_age_seconds IS NULL))
  AND ((status_source IS NULL) = (status_checked_at IS NULL))
  AND ((status_checked_at IS NULL) = (status_age_seconds IS NULL))
  AND (status_result NOT IN ('active', 'revoked', 'superseded', 'expired', 'stale') OR status_checked_at IS NOT NULL)
  -- stale means older than the limit; active means within it (the age is rounded UP to whole seconds)
  AND (status_result <> 'stale' OR status_age_seconds > status_max_age_seconds)
  AND (status_result <> 'active' OR status_age_seconds <= status_max_age_seconds)
);

-- Fail closed in the database too: an accepted result always had an active, fresh status (IS NOT DISTINCT FROM: a NULL
-- result must not pass, as a plain = would let it). NOT VALID: results recorded before this migration have no evidence
-- and stay as they are (the table is append-only); every new row is checked
ALTER TABLE verification_results ADD CONSTRAINT verification_results_accepted_status CHECK (
  outcome <> 'accepted' OR status_result IS NOT DISTINCT FROM 'active'
) NOT VALID;
