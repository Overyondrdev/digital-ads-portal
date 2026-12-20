-- Migration number: 0009 	 The platform's email rule (handbook 06 "Emails to people", owner's decision 20 Dec 2026).
-- Additive only, and safe to apply before the new code is live (Workers Builds applies migrations first): the old code
-- never reads these tables, and its email_log inserts name their columns, so the new `item` column stays NULL.

-- Each person's Email settings. No row = the defaults: mentions on, no daily summary. "Asked to act" emails can't be
-- switched off, so they have no column.
CREATE TABLE IF NOT EXISTS email_prefs (
  email TEXT PRIMARY KEY,
  mentions INTEGER NOT NULL DEFAULT 1,     -- 1 = email me when someone @mentions me (after 10 minutes)
  summary_hour INTEGER,                    -- NULL = no daily summary; 8..17 = that hour, New York time, working days
  last_summary_at TEXT,                    -- when the last summary was due (sent, or skipped because it was empty)
  updated_at TEXT
);

-- Mentions waiting for their email: 10 minutes, then one email each, or one email for 3 or more.
CREATE TABLE IF NOT EXISTS email_queue (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  to_email TEXT NOT NULL,
  kind TEXT NOT NULL,                      -- mention
  actor TEXT,
  set_id TEXT,
  ad_id TEXT,
  text TEXT NOT NULL,
  created_at TEXT NOT NULL,
  due_at TEXT NOT NULL,
  done_at TEXT,                            -- NULL = still waiting
  outcome TEXT                             -- emailed | bundled | summary (cap or hourly limit: bell + summary) | off
);
CREATE INDEX IF NOT EXISTS email_queue_pending ON email_queue(done_at, to_email, due_at);

-- Reminders per ask (an ad in review, per reviewer, per version: asked_at is the ad's updated_at). At most two.
CREATE TABLE IF NOT EXISTS review_reminders (
  ad_id TEXT NOT NULL,
  email TEXT NOT NULL,
  asked_at TEXT NOT NULL,
  sent INTEGER NOT NULL DEFAULT 0,
  last_at TEXT,
  overdue_noted_at TEXT,                   -- the one bell note to the person who asked, after the second reminder
  PRIMARY KEY (ad_id, email, asked_at)
);

-- What each email was about (e.g. set:<campaign>, ad:<id>), for "at most one email per item per person per hour".
ALTER TABLE email_log ADD COLUMN item TEXT;
CREATE INDEX IF NOT EXISTS email_log_item ON email_log(to_email, item, created_at);
