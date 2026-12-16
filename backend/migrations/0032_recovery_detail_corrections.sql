-- Recovery: optional detail corrections at approval (Decision 093; docs/security/device-recovery.md §11).
--
-- An administrator approving a lost-device recovery case may correct details of a credential (a misspelt name, a new
-- designation): the replacement is issued with the corrected claims and the holder record gets the same change. The
-- recovery audit records WHICH fields were corrected, never a value: the new event type `details_corrected` carries
-- the field names in `changed_fields` (claim names only: lower-case letters, digits and underscores). Every other
-- event type has none.

ALTER TABLE recovery_case_events
  DROP CONSTRAINT recovery_case_events_event_type_check;
ALTER TABLE recovery_case_events
  ADD CONSTRAINT recovery_case_events_event_type_check CHECK (event_type IN (
    'case_opened', 'case_approved', 'keys_deactivated', 'credentials_revoked', 'offers_created',
    'offer_refreshed', 'replacement_redeemed', 'case_completed', 'case_cancelled', 'case_expired',
    'approval_refused', 'details_corrected'
  ));

ALTER TABLE recovery_case_events
  ADD COLUMN changed_fields text[] NOT NULL DEFAULT '{}';
ALTER TABLE recovery_case_events
  ADD CONSTRAINT recovery_case_events_changed_fields CHECK (
    cardinality(changed_fields) <= 50
    AND array_to_string(changed_fields, ',') ~ '^([a-z][a-z0-9_]{0,63}(,|$))*$'
    AND ((event_type = 'details_corrected') = (cardinality(changed_fields) > 0))
    AND (event_type <> 'details_corrected' OR cardinality(credential_ids) = 1)
  );
