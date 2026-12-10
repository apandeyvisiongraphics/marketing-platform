-- KPIs (spec section 4.2, slice 9, F34, Q39): the other columns of the minimal kpis table from migration 017, its
-- audit and soft-delete columns, and the kpi_values table. Only new columns and a new table: no existing data is
-- changed. Every new column is nullable or has a constant default, so the rows of migration 017 stay as they are; the
-- server reads a missing group as "Other", unit as "#", direction as "up", level as "company" and freq as "monthly",
-- as the artifact does.

-- The KPI definition (legacy kpis). `suggested` is dropped (Q27). auto names the Marketing Desk number the server
-- computes for the KPI (legacy autoKpi); a KPI with auto has no typed values.
ALTER TABLE kpis
  ADD COLUMN kpi_group TEXT,
  ADD COLUMN unit TEXT CHECK (unit IN ('#', '$', '%', 'dec', 'x', 'd')),
  ADD COLUMN target NUMERIC,
  ADD COLUMN dir TEXT CHECK (dir IN ('up', 'down')),
  ADD COLUMN source TEXT,
  ADD COLUMN headline BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN level TEXT CHECK (level IN ('company', 'brand', 'employee')),
  ADD COLUMN brand TEXT,
  ADD COLUMN member_id INTEGER REFERENCES team_members(id),
  ADD COLUMN auto TEXT CHECK (auto IN ('ontime', 'turnaround', 'checkin', 'routines', 'published', 'requests')),
  ADD COLUMN freq TEXT CHECK (freq IN ('monthly')),
  ADD COLUMN demo BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN created_at TIMESTAMPTZ,
  ADD COLUMN created_by INTEGER REFERENCES team_members(id),
  ADD COLUMN updated_at TIMESTAMPTZ,
  ADD COLUMN updated_by INTEGER REFERENCES team_members(id),
  ADD COLUMN deleted_at TIMESTAMPTZ,
  ADD COLUMN deleted_by INTEGER REFERENCES team_members(id);

-- New KPIs get their creation and change time from the database. Set apart from ADD COLUMN, so existing rows keep
-- NULL (their real times are unknown) instead of the time of this migration.
ALTER TABLE kpis ALTER COLUMN created_at SET DEFAULT now(), ALTER COLUMN updated_at SET DEFAULT now();

-- One typed value of a KPI for one month (legacy kpivals/<kpiId>.vals{YYYY-MM: {v, by, at}}). Clearing a month
-- deletes its row. The primary key takes the place of legacy_id: the import keys rows by KPI and month.
CREATE TABLE kpi_values (
  kpi_id INTEGER NOT NULL REFERENCES kpis(id),
  month TEXT NOT NULL CHECK (month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  value NUMERIC NOT NULL,
  "by" INTEGER REFERENCES team_members(id),
  at TIMESTAMPTZ,
  PRIMARY KEY (kpi_id, month)
);
