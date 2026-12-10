import {
  ListNameSchema,
  QuarterSettingSchema,
  SettingsSchema,
  type ListValue,
  type MatrixRole,
  type Permission,
  type QuarterSetting,
  type QuarterUpdate,
  type Settings,
  type Template,
} from "@platform/shared";
import type { Db } from "./db";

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
    lists[String(row.list)].push({
      id: String(row.code),
      name: String(row.name),
      ...(row.color !== null && { color: String(row.color) }),
      ...(row.domain !== null && { domain: String(row.domain) }),
      ...(row.area !== null && { area: String(row.area) }),
      hidden: row.hidden === true,
    });
  }
  return lists;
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
