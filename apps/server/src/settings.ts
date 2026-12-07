import { ListNameSchema, SettingsSchema, type ListValue, type Settings, type Template } from "@platform/shared";
import type { Db } from "./db";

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
