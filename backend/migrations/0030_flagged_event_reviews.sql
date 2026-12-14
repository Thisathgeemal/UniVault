-- Decision 089: human review of flagged (suspicious) verification events.
--
--   flagged_event_reviews   one row per review of a flagged event, append-only: the latest row of an event (highest id)
--                           is what the portal shows, earlier rows are its history. A decision and a category from fixed
--                           lists only: NEVER free text, a claim, a holder or network detail. The reviewer is a staff id of
--                           the event's organisation (composite key). These labels are exported (analytics:export,
--                           review_decision / review_category) as feedback for real-world FPR estimation and retraining.
--
-- event_id has NO foreign key on purpose: verification events are purged after VERIFICATION_EVENT_RETENTION_DAYS
-- (purge_verification_events, migration 0024) and a review must not block that; a review of a purged event is a label
-- without its event (no personal data). The service only reviews a flagged event of the reviewer's organisation.

CREATE TABLE flagged_event_reviews (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id     uuid NOT NULL,
  org_id       text NOT NULL REFERENCES organisations (id) ON DELETE RESTRICT,
  staff_id     uuid NOT NULL,
  decision     text NOT NULL CHECK (decision IN ('legitimate', 'concern')),
  category     text NOT NULL CHECK (category IN (
    'known_busy_period', 'staff_testing', 'system_issue', 'suspected_misuse', 'other'
  )),
  reviewed_at  timestamptz NOT NULL,
  CONSTRAINT flagged_event_reviews_staff FOREIGN KEY (staff_id, org_id)
    REFERENCES organisation_staff (id, organisation_id) ON DELETE RESTRICT,
  -- which categories go with which decision (flagged-events.ts REVIEW_CATEGORIES)
  CONSTRAINT flagged_event_reviews_category CHECK (
    (decision = 'legitimate' AND category IN ('known_busy_period', 'staff_testing', 'system_issue', 'other'))
    OR (decision = 'concern' AND category IN ('suspected_misuse', 'system_issue', 'other'))
  )
);
CREATE INDEX flagged_event_reviews_event ON flagged_event_reviews (event_id, id DESC);
CREATE INDEX flagged_event_reviews_org ON flagged_event_reviews (org_id, reviewed_at);
CREATE FUNCTION flagged_event_reviews_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'flagged_event_reviews is append-only';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER flagged_event_reviews_no_change
  BEFORE UPDATE OR DELETE ON flagged_event_reviews
  FOR EACH ROW EXECUTE FUNCTION flagged_event_reviews_append_only();
