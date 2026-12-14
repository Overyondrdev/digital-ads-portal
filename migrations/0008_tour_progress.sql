-- Migration number: 0008 	 Tour progress (handbook 13 "Tours"): which version of the ad library's tour each person has
-- seen, by login. Additive only and safe before the new code is live (the old code never reads it). users.tour_role
-- (0003) is no longer used by the app; it stays (nothing is dropped).
CREATE TABLE IF NOT EXISTS tour_progress (
  email TEXT NOT NULL,
  tour_id TEXT NOT NULL,
  seen_version INTEGER NOT NULL DEFAULT 0,
  completed_at TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (email, tour_id)
);
