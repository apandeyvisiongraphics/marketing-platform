-- Daily check-ins (spec section 4.2, slice 3, F6 and F7): one row per India day and member who checked in,
-- and one entry per item checked in that day by that member (legacy checkins/<date>_<member> with entries{itemId}).
-- The primary keys take the place of legacy_id: the import keys rows by date, member and item.
-- Only new tables: no existing data is changed.

-- Who checked in on a day, and when they last did. member_id and by are the same person (legacy recordCheckin).
CREATE TABLE daily_checkins (
  date DATE NOT NULL,
  member_id INTEGER NOT NULL REFERENCES team_members(id),
  "by" INTEGER NOT NULL REFERENCES team_members(id),
  at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (date, member_id)
);

-- One item's status light on a day, with the note and blocker. item_kind is the item's kind at that moment.
-- updated_at is set by the server on every write, for the undo check (Q44).
CREATE TABLE checkin_entries (
  date DATE NOT NULL,
  member_id INTEGER NOT NULL REFERENCES team_members(id),
  item_id INTEGER NOT NULL REFERENCES items(id),
  health TEXT NOT NULL CHECK (health IN ('on', 'risk', 'blocked', 'late')),
  note TEXT NOT NULL DEFAULT '',
  blocker TEXT NOT NULL DEFAULT '',
  item_kind TEXT NOT NULL CHECK (item_kind IN ('task', 'project')),
  "by" INTEGER NOT NULL REFERENCES team_members(id),
  at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (date, member_id, item_id)
);

-- Finds an item's latest entry quickly (lastCheck) and its earlier days (streak).
CREATE INDEX checkin_entries_item_index ON checkin_entries (item_id, date DESC, at DESC);
