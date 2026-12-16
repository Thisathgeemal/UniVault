-- Staff language preference (Decision 094; docs/i18n/portal-i18n.md, docs/api/auth-api.md).
--
-- A staff member's chosen portal language follows them to another browser: the portal applies it at sign-in and
-- saves a change made in Settings or the language switcher. NULL = never chosen (the portal keeps the browser's own
-- choice). Only the languages the portals ship: a new language needs a new migration.

ALTER TABLE organisation_staff
  ADD COLUMN preferred_language text
    CONSTRAINT organisation_staff_preferred_language CHECK (preferred_language IN ('en', 'si'));
