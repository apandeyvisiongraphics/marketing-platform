-- Links and files of items and requests, and the items an item waits on (spec section 4.2, slice 2d, F25 and F27).
-- The blocker columns and escalated_at of F26 already exist on items (migration 008). No existing data is changed.

-- The links and uploaded files of a record (legacy links{url, label, at, by, del} and files{assetId, url, name,
-- size, type, at, by, del}). record_id has no foreign key: it points at items or requests by record_type, and
-- requests come in slice 5. A file's bytes live in the storage interface under storage_key (Q14).
-- Removal sets deleted, rows are never deleted. updated_at is set by the server on every write, for the undo check (Q44).
CREATE TABLE attachments (
  id SERIAL PRIMARY KEY,
  legacy_id TEXT UNIQUE,
  record_type TEXT NOT NULL CHECK (record_type IN ('items', 'requests')),
  record_id INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('link', 'file')),
  url TEXT,
  label TEXT,
  name TEXT,
  storage_key TEXT UNIQUE,
  size_bytes BIGINT CHECK (size_bytes >= 0),
  content_type TEXT,
  deleted BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by INTEGER NOT NULL REFERENCES team_members(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- A link needs its address and a file its name.
  CONSTRAINT attachments_link_has_url CHECK (kind <> 'link' OR url IS NOT NULL),
  CONSTRAINT attachments_file_has_name CHECK (kind <> 'file' OR name IS NOT NULL)
);

-- Reads one record's links and files quickly, for the drawer and the attachment counts.
CREATE INDEX attachments_record_index ON attachments (record_type, record_id);

-- The items an item waits on (legacy dependsOn[]). An item cannot wait on itself.
CREATE TABLE item_dependencies (
  item_id INTEGER NOT NULL REFERENCES items(id),
  depends_on_id INTEGER NOT NULL REFERENCES items(id),
  PRIMARY KEY (item_id, depends_on_id),
  CONSTRAINT item_dependencies_not_self CHECK (item_id <> depends_on_id)
);
