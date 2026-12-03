-- Migration number: 0006 	 Process settings, and "delete" keeps everything (archive instead of hard delete).
-- Additive only, and safe to apply before the new code is live (Workers Builds applies migrations first): the old code
-- never reads these, and its inserts leave the new columns NULL (= not deleted).

-- Process settings an admin can change on the People page (src/settings.ts). No row = the configured default.
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,                    -- e.g. separate_reviewer
  value TEXT NOT NULL,                     -- '1' on / '0' off
  updated_by TEXT,
  updated_at TEXT
);

-- "Delete" on an ad, a supporting file or a placement now only sets removed_at/removed_by: the row, its comments,
-- reviews, downloads and placement links, and its file in R2 are all kept. Removed items are hidden from everyone
-- except admins, who see them under People → Deleted items and can restore them (removed_at back to NULL).
ALTER TABLE ads ADD COLUMN removed_at TEXT;
ALTER TABLE ads ADD COLUMN removed_by TEXT;
ALTER TABLE set_files ADD COLUMN removed_at TEXT;
ALTER TABLE set_files ADD COLUMN removed_by TEXT;
ALTER TABLE campaigns ADD COLUMN removed_at TEXT;   -- placements
ALTER TABLE campaigns ADD COLUMN removed_by TEXT;

-- Files are looked up by key to decide who may see them (viewers: approved ads and supporting files only).
CREATE INDEX IF NOT EXISTS ads_poster_key ON ads(poster_key);
