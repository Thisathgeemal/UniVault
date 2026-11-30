-- UniVault – bounded re-delivery of a signed credential (Decision 032)
--
-- The signed credential is never stored, so a lost response used to lose it. While its access token is
-- valid, the same wallet key can now collect the same credential again: signed again with the same
-- claims, dates and id, at most 3 deliveries per token.
--
--   issuance_access_tokens.deliveries   how often the credential was delivered with this token.
--                                       used_at stays the time of the first delivery.
--   'redelivered'                       a status event (valid -> valid): the status does not change.
--
-- Tokens used before this migration count as used up (3): they are never accepted again. Constraints of
-- 0006 and 0007 are replaced, not edited (applied migrations are checksum-protected).

ALTER TABLE issuance_access_tokens
  ADD COLUMN deliveries smallint NOT NULL DEFAULT 0 CHECK (deliveries BETWEEN 0 AND 3);
UPDATE issuance_access_tokens SET deliveries = 3 WHERE used_at IS NOT NULL;
ALTER TABLE issuance_access_tokens
  ADD CONSTRAINT issuance_access_tokens_deliveries CHECK ((used_at IS NULL) = (deliveries = 0));

ALTER TABLE credential_status_events
  DROP CONSTRAINT credential_status_events_reason_value;
ALTER TABLE credential_status_events
  ADD CONSTRAINT credential_status_events_reason_value CHECK (
    reason IS NULL OR reason IN (
      'details_changed',
      'employment_ended',
      'relationship_ended',
      'wallet_lost_or_compromised',
      'issued_in_error',
      'validity_extension',
      'other',
      'dev_simulated_expiry',
      'redelivered'
    )
  ) NOT VALID;

ALTER TABLE credential_status_events
  DROP CONSTRAINT credential_status_events_changes_status;
ALTER TABLE credential_status_events
  ADD CONSTRAINT credential_status_events_changes_status CHECK (
    from_status IS DISTINCT FROM to_status
    -- coalesce: a NULL reason must make this false, not NULL (a CHECK that evaluates to NULL passes)
    OR (
      coalesce(reason, '') IN ('dev_simulated_expiry', 'redelivered')
      AND from_status IS NOT DISTINCT FROM 'valid'
      AND to_status = 'valid'
    )
  );
-- And the other way round: 'redelivered' is only ever such an event, and never by staff
ALTER TABLE credential_status_events
  ADD CONSTRAINT credential_status_events_redelivered CHECK (
    reason IS DISTINCT FROM 'redelivered'
    OR (from_status IS NOT DISTINCT FROM 'valid' AND to_status = 'valid' AND staff_id IS NULL)
  );
