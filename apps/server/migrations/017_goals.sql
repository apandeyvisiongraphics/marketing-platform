-- Goals (spec section 4.2, slice 6, F15 and F16): the goals table, a minimal kpis table (Q39: slice 9 adds its other
-- columns), the goal_kpis links, and the foreign keys from items.goal_id and requests.goal_id that migrations 008 and
-- 016 left for this slice (Q55), with an index on each. Only new objects, two new foreign keys and two new indexes:
-- no existing data is changed (every items.goal_id and requests.goal_id is still NULL, since no goal existed).

-- One goal (legacy goals). strategy is a plain code without a foreign key (Q49). The metric fields are each updated
-- on their own; a missing unit reads as "#" (Count) and a missing direction as "up" (Higher), as in the artifact.
-- Audit columns and soft delete as on items and requests (spec section 4.2); updated_at is set by the server on every write.
CREATE TABLE goals (
  id SERIAL PRIMARY KEY,
  legacy_id TEXT UNIQUE,
  title TEXT NOT NULL,
  quarter TEXT REFERENCES quarters(id),
  owner_id INTEGER REFERENCES team_members(id),
  gstatus TEXT NOT NULL DEFAULT 'not' CHECK (gstatus IN ('not', 'on', 'risk', 'off', 'done')),
  brand TEXT,
  strategy TEXT,
  description TEXT,
  sort_order BIGINT NOT NULL,
  archived BOOLEAN NOT NULL DEFAULT false,
  demo BOOLEAN NOT NULL DEFAULT false,
  metric_name TEXT,
  metric_unit TEXT CHECK (metric_unit IN ('#', '$', '%', 'dec')),
  metric_dir TEXT CHECK (metric_dir IN ('up', 'down')),
  metric_base NUMERIC,
  metric_target NUMERIC,
  metric_current NUMERIC,
  extra JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by INTEGER REFERENCES team_members(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by INTEGER REFERENCES team_members(id),
  deleted_at TIMESTAMPTZ,
  deleted_by INTEGER REFERENCES team_members(id)
);

-- The KPIs a goal can link to (legacy kpis). Minimal until slice 9 adds the other columns (Q39).
CREATE TABLE kpis (
  id SERIAL PRIMARY KEY,
  legacy_id TEXT UNIQUE,
  name TEXT NOT NULL,
  archived BOOLEAN NOT NULL DEFAULT false,
  sort_order BIGINT
);

-- The KPIs linked to a goal (legacy goals.kpiIds).
CREATE TABLE goal_kpis (
  goal_id INTEGER NOT NULL REFERENCES goals(id),
  kpi_id INTEGER NOT NULL REFERENCES kpis(id),
  PRIMARY KEY (goal_id, kpi_id)
);

-- The goal of an item or request now must exist (Q55).
ALTER TABLE items ADD CONSTRAINT items_goal_id_fkey FOREIGN KEY (goal_id) REFERENCES goals(id);
ALTER TABLE requests ADD CONSTRAINT requests_goal_id_fkey FOREIGN KEY (goal_id) REFERENCES goals(id);

-- Finds the work and the requests linked to a goal quickly (F16 linked work).
CREATE INDEX items_goal_id_index ON items (goal_id);
CREATE INDEX requests_goal_id_index ON requests (goal_id);
