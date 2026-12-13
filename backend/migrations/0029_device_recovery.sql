-- UniVault – lost-device recovery (FR-WAL-04; Decisions 085, 086, 087; docs/security/device-recovery.md)
--
-- An issuer opens a recovery case for credentials whose phone was lost, after checking the holder through
-- its own process; a second staff member (an administrator) approves it. Approval, in ONE transaction:
-- deactivates the credentials' holder keys, revokes the credentials (reason 'device_lost'), and creates a
-- pending replacement per credential (same claims and expiry, replaces_credential_id = the old one) with
-- an offer. The replacement is bound to the NEW key of the wallet that redeems the offer.
--
--   recovery_cases              one per case; status opened → approved → completed, or opened →
--                               cancelled | expired (lazily, after expires_at). No personal data: the
--                               identity check is a fixed method plus a short non-personal reference.
--   recovery_case_credentials   the credentials of a case; at most one open or approved case per
--                               credential (partial unique index on case_active, kept by a trigger).
--   holder_key_deactivations    RFC 7638 thumbprints of holder keys that are never accepted again: not
--                               for issuance, not in a presentation, not on the live status channel.
--                               Append-only.
--   recovery_case_events        THE audit log of recovery: event types, staff ids, credential ids and
--                               counts only. Never the reference text. Append-only.
--
-- 'device_lost' is a new revocation reason (credential_records, credential_status_events): set ONLY by
-- an approved recovery case, never by POST /credentials/:id/revoke. The constraints of 0006 / 0007 /
-- 0011 are dropped and re-added NOT VALID (applied migrations are checksum-protected, never edited).

-- ---------------------------------------------------------------------------
-- 0. Composite key targets: a case's staff and credentials belong to the case's organisation
-- ---------------------------------------------------------------------------
ALTER TABLE organisation_staff
  ADD CONSTRAINT organisation_staff_id_organisation_key UNIQUE (id, organisation_id);

-- ---------------------------------------------------------------------------
-- 1. Recovery cases
-- ---------------------------------------------------------------------------
CREATE TABLE recovery_cases (
  id                       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id                   text NOT NULL REFERENCES organisations (id) ON DELETE RESTRICT,
  status                   text NOT NULL DEFAULT 'opened'
    CHECK (status IN ('opened', 'approved', 'completed', 'cancelled', 'expired')),
  identity_check_method    text NOT NULL CHECK (identity_check_method IN (
    'in_person_id_document', 'existing_hr_record', 'bank_kyc_callback', 'other'
  )),
  -- A short, non-personal reference of the issuer's own check (a desk ticket, a file number). The API
  -- refuses more (recovery-cases.service.ts referenceProblem()); this is the database's second line:
  -- length, no e-mail address, no run of 9 or more digits (NIC, phone), no old-format NIC.
  identity_check_reference text NOT NULL CHECK (
    length(identity_check_reference) BETWEEN 3 AND 48
    AND identity_check_reference !~ '@'
    AND identity_check_reference !~ '([0-9][ ./-]?){9,}'
    AND identity_check_reference !~* '[0-9]{9}[vx]'
  ),
  opened_by                uuid NOT NULL,
  opened_at                timestamptz NOT NULL,
  -- an unapproved case expires (RECOVERY_CASE_TTL_HOURS, 7 days by default)
  expires_at               timestamptz NOT NULL,
  approved_by              uuid,
  approved_at              timestamptz,
  cancelled_by             uuid,
  cancelled_at             timestamptz,
  completed_at             timestamptz,
  expired_at               timestamptz,
  version                  integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  FOREIGN KEY (opened_by, org_id)
    REFERENCES organisation_staff (id, organisation_id) ON DELETE RESTRICT,
  FOREIGN KEY (approved_by, org_id)
    REFERENCES organisation_staff (id, organisation_id) ON DELETE RESTRICT,
  FOREIGN KEY (cancelled_by, org_id)
    REFERENCES organisation_staff (id, organisation_id) ON DELETE RESTRICT,
  CONSTRAINT recovery_cases_expiry CHECK (expires_at > opened_at),
  -- Four eyes: the approver is never the one who opened the case
  CONSTRAINT recovery_cases_four_eyes CHECK (approved_by IS NULL OR approved_by <> opened_by),
  CONSTRAINT recovery_cases_approval_fields CHECK ((approved_by IS NULL) = (approved_at IS NULL)),
  CONSTRAINT recovery_cases_cancel_fields CHECK ((cancelled_by IS NULL) = (cancelled_at IS NULL)),
  -- Each status has exactly its own fields
  CONSTRAINT recovery_cases_status_fields CHECK (
    CASE status
      WHEN 'opened' THEN approved_at IS NULL AND cancelled_at IS NULL AND completed_at IS NULL
        AND expired_at IS NULL
      WHEN 'approved' THEN approved_at IS NOT NULL AND cancelled_at IS NULL AND completed_at IS NULL
        AND expired_at IS NULL
      WHEN 'completed' THEN approved_at IS NOT NULL AND completed_at IS NOT NULL
        AND cancelled_at IS NULL AND expired_at IS NULL
      WHEN 'cancelled' THEN cancelled_at IS NOT NULL AND approved_at IS NULL
        AND completed_at IS NULL AND expired_at IS NULL
      WHEN 'expired' THEN expired_at IS NOT NULL AND approved_at IS NULL AND cancelled_at IS NULL
        AND completed_at IS NULL
    END
  ),
  CONSTRAINT recovery_cases_times CHECK (
    (approved_at IS NULL OR approved_at >= opened_at)
    AND (cancelled_at IS NULL OR cancelled_at >= opened_at)
    AND (completed_at IS NULL OR completed_at >= approved_at)
    AND (expired_at IS NULL OR expired_at >= expires_at)
  )
);
CREATE INDEX recovery_cases_org_list ON recovery_cases (org_id, opened_at DESC, id DESC);
CREATE INDEX recovery_cases_org_status ON recovery_cases (org_id, status);

-- Final cases never change (completed, cancelled, expired); a status only moves forward
CREATE FUNCTION recovery_cases_transition() RETURNS trigger AS $$
BEGIN
  IF OLD.status IN ('completed', 'cancelled', 'expired') THEN
    RAISE EXCEPTION 'recovery case % is final', OLD.id;
  END IF;
  IF NEW.status <> OLD.status AND NOT (
    (OLD.status = 'opened' AND NEW.status IN ('approved', 'cancelled', 'expired'))
    OR (OLD.status = 'approved' AND NEW.status = 'completed')
  ) THEN
    RAISE EXCEPTION 'recovery case % cannot go from % to %', OLD.id, OLD.status, NEW.status;
  END IF;
  IF NEW.id <> OLD.id OR NEW.org_id <> OLD.org_id OR NEW.opened_by <> OLD.opened_by
     OR NEW.opened_at <> OLD.opened_at OR NEW.identity_check_method <> OLD.identity_check_method
     OR NEW.identity_check_reference <> OLD.identity_check_reference THEN
    RAISE EXCEPTION 'recovery case % : what was recorded at opening never changes', OLD.id;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER recovery_cases_transition BEFORE UPDATE ON recovery_cases
  FOR EACH ROW EXECUTE FUNCTION recovery_cases_transition();
CREATE FUNCTION recovery_cases_no_delete() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'recovery_cases are never deleted';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER recovery_cases_no_delete BEFORE DELETE ON recovery_cases
  FOR EACH ROW EXECUTE FUNCTION recovery_cases_no_delete();

-- ---------------------------------------------------------------------------
-- 2. The credentials of a case
-- ---------------------------------------------------------------------------
CREATE TABLE recovery_case_credentials (
  case_id                    uuid NOT NULL REFERENCES recovery_cases (id) ON DELETE RESTRICT,
  credential_id              uuid NOT NULL,
  org_id                     text NOT NULL,
  -- the RFC 7638 thumbprint of the key the credential was bound to (deactivated on approval)
  old_holder_key_thumbprint  text NOT NULL CHECK (old_holder_key_thumbprint ~ '^[A-Za-z0-9_-]{43}$'),
  -- true while the case is opened or approved; kept by the trigger below, never by the application
  case_active                boolean NOT NULL DEFAULT true,
  replacement_offer_id       uuid REFERENCES credential_offers (id) ON DELETE RESTRICT,
  replacement_credential_id  uuid UNIQUE REFERENCES credential_records (id) ON DELETE RESTRICT,
  redeemed_at                timestamptz,
  PRIMARY KEY (case_id, credential_id),
  FOREIGN KEY (credential_id, org_id)
    REFERENCES credential_records (id, issuer_id) ON DELETE RESTRICT,
  CONSTRAINT recovery_case_credentials_not_itself
    CHECK (replacement_credential_id IS NULL OR replacement_credential_id <> credential_id),
  -- a replacement and its offer are created together (on approval)
  CONSTRAINT recovery_case_credentials_replacement
    CHECK ((replacement_offer_id IS NULL) = (replacement_credential_id IS NULL)),
  CONSTRAINT recovery_case_credentials_redeemed
    CHECK (redeemed_at IS NULL OR replacement_credential_id IS NOT NULL)
);
-- A credential is in at most one open or approved case
CREATE UNIQUE INDEX recovery_case_credentials_one_active
  ON recovery_case_credentials (credential_id) WHERE case_active;

CREATE FUNCTION recovery_case_credentials_follow_case() RETURNS trigger AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    UPDATE recovery_case_credentials
    SET case_active = NEW.status IN ('opened', 'approved')
    WHERE case_id = NEW.id;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER recovery_case_credentials_follow_case AFTER UPDATE OF status ON recovery_cases
  FOR EACH ROW EXECUTE FUNCTION recovery_case_credentials_follow_case();

-- ---------------------------------------------------------------------------
-- 3. Deactivated holder keys (append-only)
-- ---------------------------------------------------------------------------
CREATE TABLE holder_key_deactivations (
  key_thumbprint  text PRIMARY KEY CHECK (key_thumbprint ~ '^[A-Za-z0-9_-]{43}$'),
  -- the organisation whose case deactivated it: a deactivation counts only for its credentials
  org_id          text NOT NULL REFERENCES organisations (id) ON DELETE RESTRICT,
  case_id         uuid NOT NULL REFERENCES recovery_cases (id) ON DELETE RESTRICT,
  deactivated_at  timestamptz NOT NULL,
  reason          text NOT NULL CHECK (reason IN ('device_lost'))
);
CREATE FUNCTION holder_key_deactivations_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'holder_key_deactivations is append-only';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER holder_key_deactivations_no_change
  BEFORE UPDATE OR DELETE ON holder_key_deactivations
  FOR EACH ROW EXECUTE FUNCTION holder_key_deactivations_append_only();

-- ---------------------------------------------------------------------------
-- 4. The audit log of recovery (append-only): no personal data, never the reference text
-- ---------------------------------------------------------------------------
CREATE TABLE recovery_case_events (
  -- in the order written (several entries of one step share created_at)
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  case_id         uuid NOT NULL REFERENCES recovery_cases (id) ON DELETE RESTRICT,
  org_id          text NOT NULL REFERENCES organisations (id) ON DELETE RESTRICT,
  event_type      text NOT NULL CHECK (event_type IN (
    'case_opened', 'case_approved', 'keys_deactivated', 'credentials_revoked', 'offers_created',
    'offer_refreshed', 'replacement_redeemed', 'case_completed', 'case_cancelled', 'case_expired',
    'approval_refused'
  )),
  -- null for what no staff member did (redemption by a wallet, lazy expiry, completion)
  staff_id        uuid REFERENCES organisation_staff (id) ON DELETE RESTRICT,
  credential_ids  uuid[] NOT NULL DEFAULT '{}' CHECK (cardinality(credential_ids) <= 50),
  item_count      integer CHECK (item_count IS NULL OR item_count BETWEEN 0 AND 50),
  created_at      timestamptz NOT NULL,
  -- keys_deactivated carries a count ONLY (never a thumbprint or a credential id)
  CONSTRAINT recovery_case_events_keys_count CHECK (
    event_type <> 'keys_deactivated' OR (item_count IS NOT NULL AND cardinality(credential_ids) = 0)
  ),
  -- staff actions name their staff member; wallet- and clock-driven events never do
  CONSTRAINT recovery_case_events_staff CHECK (
    (event_type IN ('replacement_redeemed', 'case_completed', 'case_expired')) = (staff_id IS NULL)
  )
);
CREATE INDEX recovery_case_events_case ON recovery_case_events (case_id, created_at);
CREATE INDEX recovery_case_events_org ON recovery_case_events (org_id, created_at);
CREATE FUNCTION recovery_case_events_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'recovery_case_events is append-only';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER recovery_case_events_no_change
  BEFORE UPDATE OR DELETE ON recovery_case_events
  FOR EACH ROW EXECUTE FUNCTION recovery_case_events_append_only();

-- ---------------------------------------------------------------------------
-- 5. The revocation reason 'device_lost' (recovery only)
-- ---------------------------------------------------------------------------
ALTER TABLE credential_records
  DROP CONSTRAINT credential_records_revocation_reason_value;
ALTER TABLE credential_records
  ADD CONSTRAINT credential_records_revocation_reason_value CHECK (
    revocation_reason IS NULL OR revocation_reason IN (
      'details_changed',
      'employment_ended',
      'relationship_ended',
      'wallet_lost_or_compromised',
      'issued_in_error',
      'other',
      'device_lost'
    )
  ) NOT VALID;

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
      'redelivered',
      'device_lost'
    )
  ) NOT VALID;
