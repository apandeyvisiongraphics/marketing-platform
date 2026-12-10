import {
  ListNameSchema,
  QuarterSettingSchema,
  SettingsSchema,
  type CheckinSettingsUpdate,
  type JobName,
  type JobScheduleUpdate,
  type ListName,
  type ListValue,
  type ListValueUpdate,
  type MatrixRole,
  type Me,
  type Permission,
  type QuarterSetting,
  type QuarterUpdate,
  type RemindersUpdate,
  type Settings,
  type Template,
  type TemplateUpdate,
} from "@platform/shared";
import { runInTransaction, type Db, type DbWithTransactions } from "./db";
import { defaultAppSettings } from "./defaults";
import { isListCode } from "./items";

// Tells whether the caller may change a settings list (SPEC:591-592): admins every list, Operations the activity types.
export function mayChangeList(me: Me, list: ListName): boolean {
  return me.role === "admin" || (list === "activityTypes" && me.role === "ops");
}

// Creates or changes one value of a settings list (F44, PUT /api/settings/lists/:list/:code) in one statement.
// Only the sent fields change and the code never does; a new value is shown and goes after the last one.
// An empty domain clears it.
export async function saveListValue(db: Db, list: ListName, code: string, changes: ListValueUpdate): Promise<ListValue> {
  const result = await db.query(
    `INSERT INTO list_values (list, code, name, color, domain, area, hidden, sort_order)
     VALUES ($1, $2, $3, $4, NULLIF($5, ''), $6, COALESCE($7, false),
       (SELECT COALESCE(MAX(sort_order), -1) + 1 FROM list_values WHERE list = $1))
     ON CONFLICT (list, code) DO UPDATE SET name = EXCLUDED.name, color = COALESCE($4, list_values.color),
       domain = CASE WHEN $8 THEN NULLIF($5, '') ELSE list_values.domain END,
       area = COALESCE($6, list_values.area), hidden = COALESCE($7, list_values.hidden)
     RETURNING code, name, color, domain, area, hidden`,
    [
      list,
      code,
      changes.name,
      changes.color ?? null,
      changes.domain ?? null,
      changes.area ?? null,
      changes.hidden ?? null,
      changes.domain !== undefined,
    ],
  );
  return toListValue(result.rows[0]);
}

// Puts a settings list in the given order (F44, PUT /api/settings/lists/:list/order) in one transaction.
// Returns the list in its new order, or null (nothing changed) when the codes are not every code of the list once.
export async function reorderList(db: DbWithTransactions, list: ListName, codes: string[]): Promise<ListValue[] | null> {
  return runInTransaction(db, async (transaction) => {
    const current = await transaction.query("SELECT code FROM list_values WHERE list = $1 FOR UPDATE", [list]);
    const currentCodes = new Set(current.rows.map((row) => String(row.code)));
    const sentOnce = new Set(codes).size === codes.length;
    if (!sentOnce || codes.length !== currentCodes.size || !codes.every((code) => currentCodes.has(code))) return null;
    await transaction.query(
      `UPDATE list_values SET sort_order = sent.position - 1
       FROM unnest($2::text[]) WITH ORDINALITY AS sent(code, position)
       WHERE list_values.list = $1 AND list_values.code = sent.code`,
      [list, codes],
    );
    return readList(transaction, list);
  });
}

// Creates or changes a project template (F44, PUT /api/settings/templates/:code) and replaces its milestones, all in
// one transaction. A new template goes after the last one. Returns null (nothing changed) when the type is not a
// work-type code.
export async function saveTemplate(db: DbWithTransactions, code: string, changes: TemplateUpdate): Promise<Template | null> {
  return runInTransaction(db, async (transaction) => {
    if (changes.type !== null && !(await isListCode(transaction, "workTypes", changes.type))) return null;
    await transaction.query(
      `INSERT INTO project_templates (code, name, kind, work_type, sort_order)
       VALUES ($1, $2, 'project', $3, (SELECT COALESCE(MAX(sort_order), -1) + 1 FROM project_templates))
       ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name, work_type = EXCLUDED.work_type`,
      [code, changes.name, changes.type],
    );
    await transaction.query("DELETE FROM project_template_milestones WHERE template_code = $1", [code]);
    await transaction.query(
      `INSERT INTO project_template_milestones (template_code, position, name, days_after_start)
       SELECT $1, position - 1, name, days FROM unnest($2::text[], $3::int[]) WITH ORDINALITY AS sent(name, days, position)`,
      [code, changes.ms.map(([name]) => name), changes.ms.map(([, days]) => days)],
    );
    return { id: code, name: changes.name, kind: "project", type: changes.type, ms: changes.ms };
  });
}

// Creates or changes one goal quarter column (F15, PUT /api/settings/quarters/:id) in one statement: only the sent
// fields change; a new quarter is shown and not archived unless sent otherwise, and without an order it goes last.
export async function saveQuarter(db: Db, id: string, changes: QuarterUpdate): Promise<QuarterSetting> {
  const result = await db.query(
    `INSERT INTO quarters (id, hidden, archived, sort_order) VALUES ($1, COALESCE($2, false), COALESCE($3, false), $4)
     ON CONFLICT (id) DO UPDATE SET hidden = COALESCE($2, quarters.hidden), archived = COALESCE($3, quarters.archived),
       sort_order = COALESCE($4, quarters.sort_order)
     RETURNING id, hidden, archived`,
    [id, changes.hidden ?? null, changes.archived ?? null, changes.order ?? null],
  );
  return QuarterSettingSchema.parse(result.rows[0]);
}

// Sets one cell of the permission matrix (F21, PUT /api/settings/perms/:permission/:role) and returns the whole matrix.
// One statement changes only that cell, so two admins ticking different cells at once both keep their change.
// The matrix is read again on every request, so the change applies to everyone's next request.
export async function savePermission(
  db: Db,
  permission: Permission,
  role: MatrixRole,
  allowed: boolean,
): Promise<Settings["perms"]> {
  const result = await db.query(
    "UPDATE app_settings SET value = jsonb_set(value, ARRAY[$1, $2], to_jsonb($3::int)) WHERE key = 'perms' RETURNING value",
    [permission, role, allowed ? 1 : 0],
  );
  return SettingsSchema.shape.perms.parse(result.rows[0]?.value);
}

// Changes the check-in due time or weekdays (F44, PATCH /api/settings/checkin) and returns the check-in settings.
export async function saveCheckinSettings(db: Db, changes: CheckinSettingsUpdate): Promise<Settings["checkin"]> {
  return SettingsSchema.shape.checkin.parse(await mergeAppSetting(db, "checkin", changes));
}

// Changes the blocker escalation days (F44, PATCH /api/settings/reminders, Q46) and returns the reminder settings.
export async function saveReminders(db: Db, changes: RemindersUpdate): Promise<Settings["reminders"]> {
  return SettingsSchema.shape.reminders.parse(await mergeAppSetting(db, "reminders", changes));
}

// Writes the sent fields over one app_settings key in one statement, so two admins changing different fields at once
// both keep their change. A key not seeded yet starts from its default. Returns the stored value.
async function mergeAppSetting(db: Db, key: "checkin" | "reminders", changes: object): Promise<unknown> {
  const result = await db.query(
    `INSERT INTO app_settings (key, value) VALUES ($1, $2::jsonb || $3::jsonb)
     ON CONFLICT (key) DO UPDATE SET value = app_settings.value || $3::jsonb
     RETURNING value`,
    [key, JSON.stringify(defaultAppSettings[key]), JSON.stringify(changes)],
  );
  return result.rows[0].value;
}

// Changes when one server job runs (Q16, PUT /api/settings/jobs/:job) in one statement and returns every job's
// run time. A jobs key or job not seeded yet starts from its default. The running server reads the run time every minute
// (job-schedule.ts), so the change applies without a restart.
export async function saveJobSchedule(db: Db, job: JobName, changes: JobScheduleUpdate): Promise<Settings["jobs"]> {
  const result = await db.query(
    `INSERT INTO app_settings (key, value)
       VALUES ('jobs', jsonb_set($1::jsonb, ARRAY[$2::text], ($1::jsonb -> $2::text) || $3::jsonb))
     ON CONFLICT (key) DO UPDATE
       SET value = jsonb_set(app_settings.value, ARRAY[$2::text],
         COALESCE(app_settings.value -> $2::text, $1::jsonb -> $2::text) || $3::jsonb)
     RETURNING value`,
    [JSON.stringify(defaultAppSettings.jobs), job, JSON.stringify(changes)],
  );
  return SettingsSchema.shape.jobs.parse(result.rows[0].value);
}

// Reads every setting the app needs, in the shape of the Settings contract (spec section 5).
export async function readSettings(db: Db): Promise<Settings> {
  const lists = await readLists(db);
  const templates = await readTemplates(db);
  const quarters = await db.query("SELECT id, hidden, archived FROM quarters ORDER BY sort_order, id");
  const appSettings = await db.query("SELECT key, value FROM app_settings");
  return SettingsSchema.parse({
    ...lists,
    templates,
    quarters: quarters.rows,
    ...Object.fromEntries(appSettings.rows.map((row) => [row.key, row.value])),
  });
}

// Reads the values of every settings list in their saved order. Empty columns are left out.
async function readLists(db: Db) {
  const lists = Object.fromEntries(ListNameSchema.options.map((list) => [list, [] as ListValue[]]));
  const result = await db.query(
    "SELECT list, code, name, color, domain, area, hidden FROM list_values ORDER BY list, sort_order, code",
  );
  for (const row of result.rows) {
    lists[String(row.list)].push(toListValue(row));
  }
  return lists;
}

// Reads the values of one settings list in their saved order.
async function readList(db: Db, list: ListName): Promise<ListValue[]> {
  const result = await db.query(
    "SELECT code, name, color, domain, area, hidden FROM list_values WHERE list = $1 ORDER BY sort_order, code",
    [list],
  );
  return result.rows.map(toListValue);
}

// Turns a list_values row into a ListValue; fields with no value are left out.
function toListValue(row: Record<string, unknown>): ListValue {
  return {
    id: String(row.code),
    name: String(row.name),
    ...(row.color !== null && { color: String(row.color) }),
    ...(row.domain !== null && { domain: String(row.domain) }),
    ...(row.area !== null && { area: String(row.area) }),
    hidden: row.hidden === true,
  };
}

// Reads the project templates with their milestones as [name, days after start].
async function readTemplates(db: Db): Promise<Template[]> {
  const templates = await db.query("SELECT code, name, kind, work_type FROM project_templates ORDER BY sort_order, code");
  const milestones = await db.query(
    "SELECT template_code, name, days_after_start FROM project_template_milestones ORDER BY template_code, position",
  );
  return templates.rows.map((template) => ({
    id: String(template.code),
    name: String(template.name),
    kind: "project",
    type: template.work_type === null ? null : String(template.work_type),
    ms: milestones.rows
      .filter((milestone) => milestone.template_code === template.code)
      .map((milestone): [string, number] => [String(milestone.name), Number(milestone.days_after_start)]),
  }));
}
