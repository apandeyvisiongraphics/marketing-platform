-- Pipeline requests (spec section 4.2, slice 5, F13 and F14): the request number sequence, the requests table, and the
-- foreign key from items.request_id that migration 008 left for this slice (Q55), with an index. Only new objects, one
-- new foreign key and one new index: no existing data is changed (every items.request_id is still NULL, since no request existed).

-- The request numbers shown as REQ-0001 (Q29). The import sets it past the highest imported number.
CREATE SEQUENCE request_number_seq;

-- One marketing work request (legacy requests). num has no UNIQUE constraint until the import duplicates are
-- resolved (Q29). goal_id has no foreign key until goals exist (slice 6, as items.goal_id, Q55).
-- converted_item_id has no foreign key, so the trash purge can still remove a deleted item.
-- Audit columns and soft delete as on items (spec section 4.2); updated_at is set by the server on every write.
CREATE TABLE requests (
  id SERIAL PRIMARY KEY,
  legacy_id TEXT UNIQUE,
  num INTEGER NOT NULL DEFAULT nextval('request_number_seq'),
  title TEXT NOT NULL,
  request_type TEXT,
  stage TEXT NOT NULL DEFAULT 'new' CHECK (stage IN ('new', 'review', 'accepted', 'hold', 'converted', 'done', 'declined')),
  brand TEXT,
  priority TEXT NOT NULL DEFAULT 'medium',
  salesperson TEXT,
  requester TEXT,
  account TEXT,
  needed_by DATE,
  assignee_id INTEGER REFERENCES team_members(id),
  goal_id INTEGER,
  is_ad_hoc BOOLEAN NOT NULL DEFAULT false,
  purpose TEXT,
  details TEXT,
  brief TEXT,
  converted_item_id INTEGER,
  source TEXT NOT NULL DEFAULT 'manual',
  external_ref TEXT,
  deliverable_url TEXT,
  completed_at TIMESTAMPTZ,
  completed_on DATE,
  sort_order BIGINT NOT NULL,
  demo BOOLEAN NOT NULL DEFAULT false,
  extra JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by INTEGER REFERENCES team_members(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by INTEGER REFERENCES team_members(id),
  deleted_at TIMESTAMPTZ,
  deleted_by INTEGER REFERENCES team_members(id),
  -- Ad hoc work has no goal (spec Q19), as on items.
  CONSTRAINT requests_ad_hoc_has_no_goal CHECK (NOT (is_ad_hoc AND goal_id IS NOT NULL))
);

-- The sequence belongs to requests.num, so it goes with the column.
ALTER SEQUENCE request_number_seq OWNED BY requests.num;

-- The request an item was converted from (F14) now must exist (Q55).
ALTER TABLE items ADD CONSTRAINT items_request_id_fkey FOREIGN KEY (request_id) REFERENCES requests(id);

-- Finds the items converted from a request quickly (F14, F5).
CREATE INDEX items_request_id_index ON items (request_id);
