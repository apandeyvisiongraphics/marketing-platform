import { GoalSchema, type Goal, type GoalCreate, type GoalMetric, type GoalUpdate, type OkResult } from "@platform/shared";
import { runInTransaction, type Db, type DbWithTransactions } from "./db";
import { areActiveMembers, isListCode, refusals as itemRefusals, toTimestamp, type Actor, type ItemRefusal } from "./items";

// The refusals of goal writes: the artifact's toast for a role without `goals` (legacy L:3659), plus our own
// "not found". The route checks `goals` before any goal write.
export const goalRefusals = {
  notFound: { statusCode: 404, error: "Goal not found." },
  change: { statusCode: 403, error: "Your role can view goals but not change them. Ask Priyanka or Amit." },
} satisfies Record<string, ItemRefusal>;

// The goals columns that make up a Goal. kpi_ids lists the linked KPIs in id order, comment_count counts the comments.
const goalColumns = `id, title, quarter, owner_id, gstatus, brand, strategy, description, sort_order, archived, demo,
  metric_name, metric_unit, metric_dir, metric_base, metric_target, metric_current,
  ARRAY(SELECT kpi_id FROM goal_kpis WHERE goal_id = goals.id ORDER BY kpi_id) AS kpi_ids,
  (SELECT count(*)::int FROM comments WHERE record_type = 'goals' AND record_id = goals.id) AS comment_count,
  created_at, created_by, updated_at, updated_by`;

// A field a goal PATCH can change: a top-level field, or one metric field written "metric.<name>" as in the artifact.
type GoalField = Exclude<keyof GoalUpdate, "metric"> | `metric.${keyof GoalMetric}`;

// One field that really changes: its name and its old and new value, in the form they are saved and written to history.
type GoalChange = { field: GoalField; oldValue: unknown; newValue: unknown };

// The goals column of each field that is saved as sent. kpiIds is saved in goal_kpis.
const columnOfField: Record<Exclude<GoalField, "kpiIds">, string> = {
  title: "title",
  quarter: "quarter",
  owner: "owner_id",
  gstatus: "gstatus",
  brand: "brand",
  stratId: "strategy",
  desc: "description",
  order: "sort_order",
  archived: "archived",
  demo: "demo",
  "metric.name": "metric_name",
  "metric.unit": "metric_unit",
  "metric.dir": "metric_dir",
  "metric.base": "metric_base",
  "metric.target": "metric_target",
  "metric.current": "metric_current",
};

// Lists the goals that are not deleted, in their saved order (F15).
export async function listGoals(db: Db): Promise<Goal[]> {
  const result = await db.query(`SELECT ${goalColumns} FROM goals WHERE deleted_at IS NULL ORDER BY sort_order, id`);
  return result.rows.map(toGoal);
}

// Finds the new id of a goal that is not deleted from its old artifact id (`gl-…`), or null (F49, Q45).
export async function findGoalIdByLegacyId(db: Db, legacyId: string): Promise<number | null> {
  const result = await db.query("SELECT id FROM goals WHERE legacy_id = $1 AND deleted_at IS NULL", [legacyId]);
  return result.rows.length > 0 ? Number(result.rows[0].id) : null;
}

// Adds a goal (F15) in one transaction with its "created" history line. It starts Not started, with no brand, an
// empty description and metric, ordered by its creation time in milliseconds, as in the artifact.
export async function createGoal(db: DbWithTransactions, body: GoalCreate, actor: Actor): Promise<Goal | ItemRefusal> {
  return runInTransaction(db, async (transaction) => {
    const unknownReference = await findUnknownGoalReference(transaction, { quarter: body.quarter, owner: body.owner });
    if (unknownReference) return { statusCode: 400, error: unknownReference };
    const result = await transaction.query(
      `INSERT INTO goals (title, quarter, owner_id, description, sort_order, created_by, updated_by)
       VALUES ($1, $2, $3, '', (extract(epoch FROM clock_timestamp()) * 1000)::bigint, $4, $4)
       RETURNING id`,
      [body.title, body.quarter, body.owner ?? null, actor.memberId],
    );
    const id = Number(result.rows[0].id);
    await writeGoalHistory(transaction, id, actor.memberId, "created", null, null, null);
    return (await findGoal(transaction, id)) as Goal;
  });
}

// Changes only the sent fields of a goal (F15, F16) in one transaction: the row, the linked KPIs and a history line
// per changed field. Each metric field changes on its own. The DEMO label is admin only. A value equal to the stored
// one is not a change and writes nothing. The route checks `goals`.
export async function updateGoal(db: DbWithTransactions, id: number, changes: GoalUpdate, actor: Actor): Promise<Goal | ItemRefusal> {
  return runInTransaction(db, async (transaction) => {
    const before = await lockGoalById(transaction, id);
    if (!before) return goalRefusals.notFound;
    const changed = listGoalChanges(before, changes);
    const changedValues = Object.fromEntries(changed.map((change) => [change.field, change.newValue]));
    if ("demo" in changedValues && !actor.isAdmin) return itemRefusals.demoLabel;
    const addedKpiIds = "kpiIds" in changedValues ? (changedValues.kpiIds as number[]).filter((kpiId) => !before.kpiIds.includes(kpiId)) : [];
    const unknownReference = await findUnknownGoalReference(transaction, { ...changedValues, kpiIds: addedKpiIds });
    if (unknownReference) return { statusCode: 400, error: unknownReference };
    if (changed.length > 0) {
      await updateGoalRow(transaction, id, changed, actor.memberId);
      if ("kpiIds" in changedValues) await replaceGoalKpis(transaction, id, changedValues.kpiIds as number[]);
      for (const { field, oldValue, newValue } of changed) {
        await writeGoalHistory(transaction, id, actor.memberId, "updated", field, oldValue, newValue);
      }
    }
    return (await findGoal(transaction, id)) as Goal;
  });
}

// Moves a goal to the trash (slice 6 brief, decision 3): sets deletedAt and deletedBy, marks it changed and writes
// "deleted" history, in one transaction. Linked items and requests keep their goal. The route checks `goals`.
export async function deleteGoal(db: DbWithTransactions, id: number, actor: Actor): Promise<OkResult | ItemRefusal> {
  return runInTransaction(db, async (transaction) => {
    if (!(await lockGoalById(transaction, id))) return goalRefusals.notFound;
    await transaction.query(
      "UPDATE goals SET deleted_at = now(), deleted_by = $2, updated_at = now(), updated_by = $2 WHERE id = $1",
      [id, actor.memberId],
    );
    await writeGoalHistory(transaction, id, actor.memberId, "deleted", null, null, null);
    return { ok: true } as const;
  });
}

// Tells whether a goal id belongs to a goal that is not deleted (archived goals count, decision 4). The row is locked
// for sharing until the transaction ends, so the goal cannot be deleted while work is being linked to it.
export async function isLinkableGoal(db: Db, goalId: number): Promise<boolean> {
  const result = await db.query("SELECT 1 FROM goals WHERE id = $1 AND deleted_at IS NULL FOR SHARE", [goalId]);
  return result.rows.length > 0;
}

// Reads one goal that is not deleted, or null.
async function findGoal(db: Db, id: number): Promise<Goal | null> {
  const result = await db.query(`SELECT ${goalColumns} FROM goals WHERE id = $1 AND deleted_at IS NULL`, [id]);
  return result.rows.length > 0 ? toGoal(result.rows[0]) : null;
}

// Reads one goal that is not deleted and locks its row until the transaction ends,
// so two people saving at once cannot overwrite each other's checks.
async function lockGoalById(db: Db, id: number): Promise<Goal | null> {
  const result = await db.query(`SELECT ${goalColumns} FROM goals WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [id]);
  return result.rows.length > 0 ? toGoal(result.rows[0]) : null;
}

// Lists the sent fields, metric fields one by one, whose value differs from the stored one.
function listGoalChanges(before: Goal, { metric, ...fields }: GoalUpdate): GoalChange[] {
  const sent: [GoalField, unknown, unknown][] = [
    ...(Object.keys(fields) as Exclude<GoalField, `metric.${string}`>[]).map(
      (field): [GoalField, unknown, unknown] => [field, before[field], fields[field]],
    ),
    ...(Object.keys(metric ?? {}) as (keyof GoalMetric)[]).map(
      (name): [GoalField, unknown, unknown] => [`metric.${name}`, before.metric[name], metric?.[name]],
    ),
  ];
  return sent
    .map(([field, oldValue, newValue]) => ({ field, oldValue: comparable(field, oldValue), newValue: comparable(field, newValue) }))
    .filter((change) => JSON.stringify(change.oldValue) !== JSON.stringify(change.newValue));
}

// Puts a value in the form it is compared, saved and written to history in: KPI ids sorted without repeats,
// the description as text ("" when empty), anything else unset as null.
function comparable(field: GoalField, value: unknown): unknown {
  if (field === "kpiIds") return [...new Set(value as number[])].sort((first, second) => first - second);
  if (field === "desc") return value ?? "";
  return value === undefined ? null : value;
}

// Checks the references a goal write sets: the quarter must be in the quarters list, the owner an active team member,
// the brand in the brands list, and each newly linked KPI an existing KPI that is not deleted or archived (decision 2,
// DEC:205). Returns the 400 message for the first one that is not, or null when all are known.
async function findUnknownGoalReference(
  db: Db,
  fields: { quarter?: unknown; owner?: unknown; brand?: unknown; kpiIds?: number[] },
): Promise<string | null> {
  if (fields.quarter != null) {
    const quarter = await db.query("SELECT 1 FROM quarters WHERE id = $1", [fields.quarter]);
    if (quarter.rows.length === 0) return "quarter: This quarter is not in the list.";
  }
  if (fields.owner != null && !(await areActiveMembers(db, [Number(fields.owner)]))) {
    return "owner: No active team member has this id.";
  }
  if (fields.brand != null && !(await isListCode(db, "brands", String(fields.brand)))) {
    return "brand: This code is not in the brands list.";
  }
  if (fields.kpiIds && fields.kpiIds.length > 0) {
    const kpis = await db.query(
      "SELECT count(*)::int AS total FROM kpis WHERE id = ANY($1::int[]) AND NOT archived AND deleted_at IS NULL",
      [fields.kpiIds],
    );
    if (Number(kpis.rows[0].total) !== fields.kpiIds.length) return "kpiIds: Each KPI must exist and not be archived.";
  }
  return null;
}

// Saves the changed fields of a goal, updatedAt and updatedBy. The linked KPIs are saved by replaceGoalKpis.
async function updateGoalRow(db: Db, id: number, changed: GoalChange[], changedBy: number) {
  const values: unknown[] = [id, changedBy];
  const assignments = ["updated_at = now()", "updated_by = $2"];
  for (const { field, newValue } of changed) {
    if (field === "kpiIds") continue;
    values.push(newValue);
    assignments.push(`${columnOfField[field]} = $${values.length}`);
  }
  await db.query(`UPDATE goals SET ${assignments.join(", ")} WHERE id = $1`, values);
}

// Replaces the KPIs linked to a goal with the given ones.
async function replaceGoalKpis(db: Db, goalId: number, kpiIds: number[]) {
  await db.query("DELETE FROM goal_kpis WHERE goal_id = $1", [goalId]);
  await db.query("INSERT INTO goal_kpis (goal_id, kpi_id) SELECT $1, unnest($2::int[])", [goalId, kpiIds]);
}

// Records one line of a goal's history: who, what action, and for a change the field, old and new value.
export async function writeGoalHistory(
  db: Db,
  goalId: number,
  by: number,
  action: "created" | "updated" | "deleted" | "restored",
  field: GoalField | null,
  oldValue: unknown,
  newValue: unknown,
) {
  await db.query(
    `INSERT INTO record_history (record_type, record_id, at, "by", action, field, old_value, new_value)
     VALUES ('goals', $1, now(), $2, $3, $4, $5, $6)`,
    [goalId, by, action, field, field === null ? null : JSON.stringify(oldValue), field === null ? null : JSON.stringify(newValue)],
  );
}

// Turns a stored metric number (PostgreSQL NUMERIC, read as text) into a number, keeping "not set" as null.
function toMetricNumber(value: unknown): number | null {
  return value === null ? null : Number(value);
}

// Turns a goals row into the Goal contract. A missing unit or direction answers the artifact's defaults ("#", "up").
function toGoal(row: Record<string, unknown>): Goal {
  return GoalSchema.parse({
    id: row.id,
    title: row.title,
    quarter: row.quarter,
    owner: row.owner_id,
    gstatus: row.gstatus,
    brand: row.brand,
    stratId: row.strategy,
    desc: row.description ?? "",
    metric: {
      name: row.metric_name,
      unit: row.metric_unit ?? "#",
      dir: row.metric_dir ?? "up",
      base: toMetricNumber(row.metric_base),
      target: toMetricNumber(row.metric_target),
      current: toMetricNumber(row.metric_current),
    },
    kpiIds: row.kpi_ids,
    order: Number(row.sort_order),
    archived: row.archived,
    demo: row.demo,
    commentCount: row.comment_count,
    createdAt: toTimestamp(row.created_at),
    createdBy: row.created_by,
    updatedAt: toTimestamp(row.updated_at),
    updatedBy: row.updated_by,
  });
}
