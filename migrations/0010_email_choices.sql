-- Migration number: 0010 	 Email settings: each person chooses how and how often (handbook 06, owner 20 Dec 2026).
-- Additive only, and safe to apply before the new code is live (Workers Builds applies migrations first): only new
-- nullable columns; no code before this release reads email_prefs or email_queue (0009 ships in the same release).
-- NULL = not chosen yet: src/email-rules.js mapPrefs() reads the 0009 columns instead (mentions = 0 → Off;
-- summary_hour = H → Everything else: daily roundup at H), so nothing anyone chose is lost.

ALTER TABLE email_prefs ADD COLUMN asks_mode TEXT;                 -- now | twice (9:00 and 14:00 Eastern, working days)
ALTER TABLE email_prefs ADD COLUMN mentions_mode TEXT;             -- now | hourly | daily | weekly | off
ALTER TABLE email_prefs ADD COLUMN other_mode TEXT;                -- off | daily | weekly
ALTER TABLE email_prefs ADD COLUMN roundup_hour INTEGER;           -- 8..18, New York time (default 9)
ALTER TABLE email_prefs ADD COLUMN roundup_day INTEGER;            -- weekly roundup: 0 Sunday … 6 Saturday (default 1)
ALTER TABLE email_prefs ADD COLUMN workdays_only INTEGER;          -- daily roundups on working days only (default 1)
ALTER TABLE email_prefs ADD COLUMN last_mentions_roundup_at TEXT;
ALTER TABLE email_prefs ADD COLUMN last_other_roundup_at TEXT;

-- Asks held for the next "twice a day" slot (kind 'ask') keep the link of the email they stand for.
ALTER TABLE email_queue ADD COLUMN link TEXT;
