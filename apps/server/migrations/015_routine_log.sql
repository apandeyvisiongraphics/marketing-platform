-- Routine log (spec section 4.2, slice 4, F8): one row per routine and period it was ticked for
-- (legacy items.log{periodKey: {s, by, at}}). Period keys stay text as written: "YYYY-MM-DD", "W<Monday>",
-- "YYYY-MM" or "YYYY-Qn". The primary key takes the place of legacy_id: the import keys rows by item and period.
-- Only a new table and an index: no existing data is changed.

-- One routine's state for one period. "To do" is stored as a row too (legacy rlog). updated_at is set by the server
-- on every write, for the undo check (Q44).
CREATE TABLE routine_log (
  item_id INTEGER NOT NULL REFERENCES items(id),
  period_key TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('todo', 'doing', 'done', 'skip')),
  "by" INTEGER NOT NULL REFERENCES team_members(id),
  at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (item_id, period_key)
);

-- Counts an item's comments quickly, for Item.commentCount on every item answer.
CREATE INDEX comments_record_index ON comments (record_type, record_id);
