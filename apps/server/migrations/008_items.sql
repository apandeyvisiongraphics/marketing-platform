-- Work items (routines, one-off tasks, projects), their helpers, and notifications (spec section 4.2, slice 2a).
-- goal_id and request_id get their foreign keys when the goals and requests tables are built (slices 6 and 5).
CREATE TABLE items (
  id SERIAL PRIMARY KEY,
  legacy_id TEXT UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('routine', 'task', 'project')),
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'todo' CHECK (status IN ('todo', 'doing', 'waiting', 'review', 'revise', 'done', 'dropped')),
  health TEXT CHECK (health IN ('on', 'risk', 'blocked', 'late')),
  priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('urgent', 'high', 'medium', 'low')),
  owner_id INTEGER REFERENCES team_members(id),
  work_type TEXT,
  brand TEXT,
  initiative TEXT,
  goal_id INTEGER,
  is_ad_hoc BOOLEAN NOT NULL DEFAULT false,
  cadence TEXT CHECK (cadence IN ('daily', 'weekly', 'monthly', 'quarterly')),
  active BOOLEAN NOT NULL DEFAULT true,
  start_date DATE,
  due_date DATE,
  due_original DATE,
  description TEXT,
  deliverables TEXT,
  content_type TEXT,
  channel TEXT,
  publish_date DATE,
  content_stage TEXT CHECK (content_stage IN ('planned', 'inprogress', 'submitted', 'revise', 'approved', 'published')),
  published_url TEXT,
  published_on DATE,
  request_id INTEGER,
  activity_type TEXT,
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity >= 1),
  review_ask TEXT,
  review_note TEXT,
  review_at TIMESTAMPTZ,
  review_by INTEGER REFERENCES team_members(id),
  approved_at TIMESTAMPTZ,
  approved_by INTEGER REFERENCES team_members(id),
  done_at TIMESTAMPTZ,
  blocked BOOLEAN NOT NULL DEFAULT false,
  blocked_since TIMESTAMPTZ,
  block_note TEXT,
  block_who INTEGER REFERENCES team_members(id),
  block_dept TEXT,
  block_eta DATE,
  escalated_at TIMESTAMPTZ,
  archived BOOLEAN NOT NULL DEFAULT false,
  demo BOOLEAN NOT NULL DEFAULT false,
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'pipeline', 'starter', 'email', 'teams', 'vector')),
  sort_order BIGINT NOT NULL,
  extra JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by INTEGER REFERENCES team_members(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by INTEGER REFERENCES team_members(id),
  deleted_at TIMESTAMPTZ,
  deleted_by INTEGER REFERENCES team_members(id),
  -- Ad hoc work has no goal (spec Q19).
  CONSTRAINT items_ad_hoc_has_no_goal CHECK (NOT (is_ad_hoc AND goal_id IS NOT NULL))
);

-- The helpers of an item: they can view and comment, and are notified when added.
CREATE TABLE item_helpers (
  item_id INTEGER NOT NULL REFERENCES items(id),
  member_id INTEGER NOT NULL REFERENCES team_members(id),
  PRIMARY KEY (item_id, member_id)
);

-- What each person is told about: assigned work, mentions, comments, reviews and requests.
-- Written in the same transaction as the change; the Inbox reads them from slice 7.
CREATE TABLE notifications (
  id SERIAL PRIMARY KEY,
  legacy_id TEXT UNIQUE,
  to_member INTEGER NOT NULL REFERENCES team_members(id),
  from_member INTEGER REFERENCES team_members(id),
  kind TEXT NOT NULL CHECK (kind IN ('mention', 'assigned', 'comment', 'review', 'request')),
  ref_type TEXT NOT NULL CHECK (ref_type IN ('items', 'goals', 'requests', 'updates')),
  ref_id INTEGER NOT NULL,
  text VARCHAR(600) NOT NULL,
  read BOOLEAN NOT NULL DEFAULT false,
  at TIMESTAMPTZ NOT NULL
);
