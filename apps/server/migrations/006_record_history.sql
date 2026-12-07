-- The history of every change to items, goals, requests, members and KPIs (spec section 4.2, Q23, Q42).
-- New rows fill action, field, old_value and new_value; imported rows keep the artifact's text in legacy_text.
CREATE TABLE record_history (
  id SERIAL PRIMARY KEY,
  legacy_id TEXT,
  record_type TEXT NOT NULL CHECK (record_type IN ('items', 'goals', 'requests', 'members', 'kpis')),
  record_id INTEGER NOT NULL,
  at TIMESTAMPTZ NOT NULL,
  "by" INTEGER REFERENCES team_members(id),
  action TEXT,
  field TEXT,
  old_value JSONB,
  new_value JSONB,
  legacy_text TEXT,
  legacy_parse_status TEXT CHECK (legacy_parse_status IN ('parsed', 'unparsed'))
);
