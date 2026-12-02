-- UniVault – indexes for the history of verifications (Decision 045, docs/api/verification-sessions-api.md §3.2)
--
-- GET /verifier/sessions/history reads final sessions of one organisation newest first by completed_at, then id (the
-- keyset of its cursor); an officer only their own (staff_id). Both are partial: only final sessions have a completed_at.
-- The new organisation index has the same leading columns as 0018's verification_sessions_completed_idx and adds the id
-- for a stable order (the "recent" list uses the same order), so it replaces it.

DROP INDEX verification_sessions_completed_idx;

CREATE INDEX verification_sessions_history_idx
  ON verification_sessions (organisation_id, completed_at DESC, id DESC)
  WHERE completed_at IS NOT NULL;

CREATE INDEX verification_sessions_history_staff_idx
  ON verification_sessions (organisation_id, staff_id, completed_at DESC, id DESC)
  WHERE completed_at IS NOT NULL;
