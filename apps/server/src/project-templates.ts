import type { Db } from "./db";

// What item writes need from a project template: its name, default work type, and the days after start
// of its last milestone (null when it has none), which sets a new project's due date (F2).
export type ProjectTemplate = { code: string; name: string; workType: string | null; lastDaysAfterStart: number | null };

// Reads a project template by its code, or null when there is none.
export async function findProjectTemplate(db: Db, code: string): Promise<ProjectTemplate | null> {
  const result = await db.query(
    `SELECT code, name, work_type,
       (SELECT days_after_start FROM project_template_milestones
        WHERE template_code = project_templates.code ORDER BY position DESC LIMIT 1) AS last_days_after_start
     FROM project_templates WHERE code = $1`,
    [code],
  );
  if (result.rows.length === 0) return null;
  const row = result.rows[0];
  return {
    code: String(row.code),
    name: String(row.name),
    workType: row.work_type === null ? null : String(row.work_type),
    lastDaysAfterStart: row.last_days_after_start === null ? null : Number(row.last_days_after_start),
  };
}

// Adds a template's milestones to a project, next to any it already has (legacy tplMilestones): each is dated
// the start plus its days after start, or left undated when the project has no start; it keeps those days
// to be dated later, and its position in the template as its order. Returns the new milestone ids.
export async function addTemplateMilestones(db: Db, itemId: number, templateCode: string, start: string | null): Promise<number[]> {
  const result = await db.query(
    `INSERT INTO milestones (item_id, name, date, offset_days, sort_order)
     SELECT $1, name, $2::date + days_after_start, days_after_start, position
     FROM project_template_milestones WHERE template_code = $3 ORDER BY position
     RETURNING id`,
    [itemId, start, templateCode],
  );
  return result.rows.map((row) => Number(row.id));
}

// Adds whole days to a "YYYY-MM-DD" day, as the artifact's addD does.
export function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
