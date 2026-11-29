-- Migration number: 0005 	 Campaigns first: an ad set is now shown as a "Campaign", the top of the library.
-- Additive only, and safe to apply before the new code is live (Workers Builds applies migrations first): the old code
-- never reads these columns, and inserts that leave them out get the defaults below.
--
-- Naming: the table keeps its name. In the app and its help, `ad_sets` rows are "Campaigns" and `campaigns` rows
-- (where and when a campaign's ads run) are "Placements".

-- active | planned | ended | archived. Existing rows (the Harvard study campaign) become 'active'.
ALTER TABLE ad_sets ADD COLUMN status TEXT NOT NULL DEFAULT 'active';
ALTER TABLE ad_sets ADD COLUMN start_date TEXT;          -- YYYY-MM-DD
ALTER TABLE ad_sets ADD COLUMN end_date TEXT;
ALTER TABLE ad_sets ADD COLUMN owner_email TEXT;         -- picked with the shared directory picker
ALTER TABLE ad_sets ADD COLUMN cover_ad_id TEXT;         -- the ad shown on the campaign's card (NULL: picked automatically)
ALTER TABLE ad_sets ADD COLUMN sort_order INTEGER;       -- optional manual order on the Campaigns page (NULL: newest first)
ALTER TABLE ad_sets ADD COLUMN archived_at TEXT;         -- when it was archived (campaigns are never deleted)

-- Idempotent backfill (the column default already covers existing rows; this keeps a re-run harmless).
UPDATE ad_sets SET status = 'active' WHERE status IS NULL OR status = '';

CREATE INDEX IF NOT EXISTS ad_sets_status ON ad_sets(status);
CREATE INDEX IF NOT EXISTS activity_target ON activity(target, id);
CREATE INDEX IF NOT EXISTS set_files_set ON set_files(set_id, created_at);
