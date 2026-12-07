-- Marketing Desk foundation: team members, settings lists, project templates,
-- quarters, app settings and per-person view preferences (spec section 4.2).

-- The marketing team. A member may exist without a login; the email links a login to the member.
CREATE TABLE team_members (
  id SERIAL PRIMARY KEY,
  legacy_id TEXT UNIQUE,
  user_id INTEGER UNIQUE REFERENCES users(id),
  email TEXT UNIQUE,
  name TEXT NOT NULL,
  full_name TEXT,
  role TEXT NOT NULL CHECK (role IN ('admin', 'ops', 'member')),
  color TEXT,
  active BOOLEAN NOT NULL DEFAULT true,
  is_manager BOOLEAN NOT NULL DEFAULT false,
  sort_order INTEGER,
  linked_at TIMESTAMPTZ,
  linked_by TEXT CHECK (linked_by IN ('name', 'email')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by INTEGER REFERENCES team_members(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by INTEGER REFERENCES team_members(id)
);

-- The values of every settings list. The text code is the key and never changes; name is the label.
CREATE TABLE list_values (
  list TEXT NOT NULL CHECK (list IN ('brands', 'workTypes', 'requestTypes', 'contentTypes', 'channels', 'salespeople', 'activityTypes')),
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  color TEXT,
  domain TEXT,
  area TEXT CHECK (area IN ('content', 'creative', 'website', 'crm', 'seo', 'ads', 'other')),
  hidden BOOLEAN NOT NULL DEFAULT false,
  sort_order INTEGER,
  PRIMARY KEY (list, code)
);

-- Project templates, keyed by their text code.
CREATE TABLE project_templates (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind = 'project'),
  work_type TEXT,
  sort_order INTEGER
);

-- The milestones of each project template, in order, dated as days after the project start.
CREATE TABLE project_template_milestones (
  template_code TEXT NOT NULL REFERENCES project_templates(code),
  position INTEGER NOT NULL,
  name TEXT NOT NULL,
  days_after_start INTEGER NOT NULL,
  PRIMARY KEY (template_code, position)
);

-- Goal quarters. The code (YYYY-Qn) is the key and the label.
CREATE TABLE quarters (
  id TEXT PRIMARY KEY CHECK (id ~ '^[0-9]{4}-Q[1-4]$'),
  hidden BOOLEAN NOT NULL DEFAULT false,
  archived BOOLEAN NOT NULL DEFAULT false,
  sort_order INTEGER
);

-- Single settings values: check-in, reminders, permission matrix and job run times.
CREATE TABLE app_settings (
  key TEXT PRIMARY KEY CHECK (key IN ('checkin', 'reminders', 'perms', 'jobs')),
  value JSONB NOT NULL
);

-- View preferences saved per login and synced across devices.
CREATE TABLE user_prefs (
  user_id INTEGER PRIMARY KEY REFERENCES users(id),
  prefs JSONB NOT NULL DEFAULT '{}'
);
