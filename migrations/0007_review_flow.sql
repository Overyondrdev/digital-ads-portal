-- Migration number: 0007 	 Review flow: a reviewer per campaign, an email log, and an index for the review queue.
-- Additive only, and safe to apply before the new code is live (Workers Builds applies migrations first): the old code
-- never reads these; `SELECT *` on ad_sets just returns one more column, which the old app ignores.

-- The person who reviews a campaign's ads (optional). Set: review requests and the daily reminder go to them.
-- Empty: to every editor and admin (the behaviour before December 2026).
ALTER TABLE ad_sets ADD COLUMN reviewer_email TEXT;

-- Every email the Worker tried to send (Resend), for support and the daily-reminder "once a day" check.
-- No message bodies: who, what kind, the subject and whether Resend accepted it.
CREATE TABLE IF NOT EXISTS email_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL,
  kind TEXT NOT NULL,                      -- review_needed, changes_requested, approved, review_reminder
  to_email TEXT NOT NULL,
  subject TEXT,
  status TEXT NOT NULL,                    -- sent | failed
  detail TEXT                              -- Resend's error, if any
);
CREATE INDEX IF NOT EXISTS email_log_to ON email_log(to_email, kind, created_at);

-- The review queue: ads in review, oldest first.
CREATE INDEX IF NOT EXISTS ads_status_updated ON ads(status, updated_at);
