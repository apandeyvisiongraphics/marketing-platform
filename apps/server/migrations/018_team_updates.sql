-- Key updates on Home (spec section 4.2, slice 7, F23): the team_updates table and an index in the order the list is
-- read (pinned first, then newest first). Only a new table: no existing data is changed.

-- One update posted for the team (legacy updates). People are @named as `@{memberId}` in the text. An update is
-- deleted for good, so there is no deleted_at.
CREATE TABLE team_updates (
  id SERIAL PRIMARY KEY,
  legacy_id TEXT UNIQUE,
  text TEXT NOT NULL,
  "by" INTEGER REFERENCES team_members(id),
  pinned BOOLEAN NOT NULL DEFAULT false,
  at TIMESTAMPTZ NOT NULL
);

-- GET /api/updates reads every update pinned first, then by at and id, newest first.
CREATE INDEX team_updates_list_order ON team_updates (pinned DESC, at DESC, id DESC);
