-- Sub-tasks and milestones of items (spec section 4.2, slice 2c, F11 and F12). Removal sets deleted,
-- rows are never deleted. updated_at is set by the server on every write, for the undo check (Q44).
-- Also lets a date change request name a milestone ('ms:<milestoneId>', spec section 4.2), as migration 009 said.
-- No existing data is changed.

-- The sub-tasks of an item (legacy subtasks{id: {text, done, doneAt, owner, due, order, del, at}}).
CREATE TABLE subtasks (
  id SERIAL PRIMARY KEY,
  legacy_id TEXT UNIQUE,
  item_id INTEGER NOT NULL REFERENCES items(id),
  text TEXT NOT NULL,
  done BOOLEAN NOT NULL DEFAULT false,
  done_at TIMESTAMPTZ,
  owner_id INTEGER REFERENCES team_members(id),
  due_date DATE,
  sort_order INTEGER NOT NULL,
  deleted BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- The milestones of a project (legacy milestones{id: {name, date, off, done, doneAt, order, del, at}}).
-- offset_days is the template's "days after start", kept to date undated milestones later.
CREATE TABLE milestones (
  id SERIAL PRIMARY KEY,
  legacy_id TEXT UNIQUE,
  item_id INTEGER NOT NULL REFERENCES items(id),
  name TEXT NOT NULL,
  date DATE,
  offset_days INTEGER,
  done BOOLEAN NOT NULL DEFAULT false,
  done_at TIMESTAMPTZ,
  sort_order BIGINT NOT NULL,
  deleted BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Reads one item's sub-tasks and milestones quickly, for the drawer and the item list.
CREATE INDEX subtasks_item_index ON subtasks (item_id);
CREATE INDEX milestones_item_index ON milestones (item_id);

-- A pending date change request may now name a milestone date as 'ms:<milestoneId>'.
ALTER TABLE date_change_requests DROP CONSTRAINT date_change_requests_field_check;
ALTER TABLE date_change_requests ADD CONSTRAINT date_change_requests_field_check
  CHECK (field IN ('due', 'publishDate') OR field ~ '^ms:[1-9][0-9]*$');
