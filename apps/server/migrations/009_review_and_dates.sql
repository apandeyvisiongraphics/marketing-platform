-- Review and dates (spec section 4.2, slice 2b): comments (send back writes "Review: <note>"),
-- the due date changes of each item (dueHist) and the one pending date-change request per item (dueReq).
-- Only new tables: no existing data is changed.

-- Comments on items, goals and requests. Slice 2b writes only the send-back comment; slice 7 adds the rest.
CREATE TABLE comments (
  id SERIAL PRIMARY KEY,
  legacy_id TEXT UNIQUE,
  record_type TEXT NOT NULL CHECK (record_type IN ('items', 'goals', 'requests')),
  record_id INTEGER NOT NULL,
  "by" INTEGER REFERENCES team_members(id),
  text TEXT NOT NULL,
  mentions INTEGER[] NOT NULL DEFAULT '{}',
  kind TEXT NOT NULL DEFAULT 'comment' CHECK (kind IN ('comment', 'checkin', 'ai')),
  health TEXT CHECK (health IN ('on', 'risk', 'blocked', 'late')),
  at TIMESTAMPTZ NOT NULL
);

-- Every applied change of an existing due or publish date, with its reason (F19, legacy dueHist).
-- field_label is NULL for the due date and names the other dates, for example 'Publish date'.
CREATE TABLE due_changes (
  id SERIAL PRIMARY KEY,
  legacy_id TEXT UNIQUE,
  item_id INTEGER NOT NULL REFERENCES items(id),
  field_label TEXT,
  from_date DATE NOT NULL,
  to_date DATE NOT NULL,
  "by" INTEGER NOT NULL REFERENCES team_members(id),
  approved_by INTEGER REFERENCES team_members(id),
  at TIMESTAMPTZ NOT NULL,
  reason TEXT
);

-- The pending request to move a date, at most one per item (F19, legacy dueReq).
-- The row is deleted when an approver approves or declines it.
-- Milestone dates ('ms:<milestoneId>') are added with the milestones table in slice 2c.
CREATE TABLE date_change_requests (
  item_id INTEGER PRIMARY KEY REFERENCES items(id),
  field TEXT NOT NULL CHECK (field IN ('due', 'publishDate')),
  label TEXT,
  from_date DATE NOT NULL,
  to_date DATE NOT NULL,
  reason TEXT NOT NULL,
  "by" INTEGER NOT NULL REFERENCES team_members(id),
  at TIMESTAMPTZ NOT NULL
);

-- Reads one item's due date changes quickly, for the drawer and the item list.
CREATE INDEX due_changes_item_index ON due_changes (item_id);
