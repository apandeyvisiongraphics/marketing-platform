import { MilestoneSchema, type Item, type Milestone, type MilestoneCreate, type MilestoneUpdate } from "@platform/shared";
import { runInTransaction, type Db, type DbWithTransactions } from "./db";
import { lockOwnItem, markItemChanged, writeHistory, type Actor, type ItemRefusal } from "./items";
import { addTemplateMilestones, findProjectTemplate } from "./project-templates";

// The refusals of the milestone routes. "Milestone dates move by request…" is the artifact's toast;
// the artifact only offers the other actions when they apply, so those messages are ours.
const milestoneRefusals = {
  notFound: { statusCode: 404, error: "Milestone not found." },
  notProject: { statusCode: 409, error: "Only projects have milestones." },
  unknownTemplate: { statusCode: 400, error: "templateId: No project template has this code." },
  noStart: { statusCode: 409, error: "Set the project start date first." },
  nothingUndated: { statusCode: 409, error: "Every milestone already has a date." },
  moveDate: { statusCode: 409, error: "Milestone dates move by request. Open the project and request a new date." },
} satisfies Record<string, ItemRefusal>;

// The milestones columns that make up a Milestone. The date is read as "YYYY-MM-DD" text.
const milestoneColumns = "id, name, date::text AS date, offset_days, done, done_at, sort_order, deleted";

// The milestones column of each field that is saved as sent.
const columnOfField: Record<keyof MilestoneUpdate, string> = {
  name: "name",
  done: "done",
  deleted: "deleted",
  date: "date",
};

// A stored milestone, with whether it was removed.
type StoredMilestone = Milestone & { deleted: boolean };

// Adds milestones to a project (F11), under the owner rule, in one transaction, in one of three ways:
// one named milestone (legacy msadd), a template's milestones next to the existing ones (legacy tplapply),
// or dates for the undated milestones counted from the start (legacy tpldates).
// Returns the milestones that were added or dated.
export async function addMilestones(
  db: DbWithTransactions,
  itemId: number,
  body: MilestoneCreate,
  actor: Actor,
): Promise<Milestone[] | ItemRefusal> {
  return runInTransaction(db, async (transaction) => {
    const item = await lockOwnItem(transaction, itemId, actor);
    if ("statusCode" in item) return item;
    if (item.kind !== "project") return milestoneRefusals.notProject;
    const ids = await addInTheAskedWay(transaction, item, body, actor.memberId);
    if (!Array.isArray(ids)) return ids;
    await markItemChanged(transaction, itemId, actor.memberId);
    return listMilestones(transaction, itemId, ids);
  });
}

// Adds milestones the way the body asks: a template, dates from the start, or one named milestone.
// Returns the ids added or dated, or the refusal.
async function addInTheAskedWay(db: Db, item: Item, body: MilestoneCreate, by: number): Promise<number[] | ItemRefusal> {
  if (body.templateId !== undefined) return applyTemplate(db, item, body.templateId, by);
  if (body.fromStart) return dateFromStart(db, item, by);
  return addNamedMilestone(db, item, body.name ?? "", body.date ?? null, by);
}

// Adds one milestone, ordered by the time it was added (legacy msadd), with its history line. Returns its id.
async function addNamedMilestone(db: Db, item: Item, name: string, date: string | null, by: number): Promise<number[]> {
  const result = await db.query(
    `INSERT INTO milestones (item_id, name, date, sort_order)
     VALUES ($1, $2, $3, (extract(epoch FROM clock_timestamp()) * 1000)::bigint) RETURNING id`,
    [item.id, name, date],
  );
  const id = Number(result.rows[0].id);
  await writeHistory(db, item.id, by, "milestone_added", "milestones", null, { id, name, date });
  return [id];
}

// Adds a template's milestones next to the existing ones, dated from the project start when it has one,
// and records the template on the project; a project without a work type takes the template's (legacy tplapply).
// Returns the new ids.
async function applyTemplate(db: Db, item: Item, templateCode: string, by: number): Promise<number[] | ItemRefusal> {
  const template = await findProjectTemplate(db, templateCode);
  if (!template) return milestoneRefusals.unknownTemplate;
  const ids = await addTemplateMilestones(db, item.id, template.code, item.start);
  const workType = item.type ?? template.workType;
  await db.query("UPDATE items SET extra = extra || jsonb_build_object('template', $2::text), work_type = $3 WHERE id = $1", [
    item.id,
    template.code,
    workType,
  ]);
  await writeHistory(db, item.id, by, "template_applied", "template", item.template, { id: template.code, name: template.name });
  if (workType !== item.type) await writeHistory(db, item.id, by, "updated", "type", item.type, workType);
  return ids;
}

// Dates the undated milestones from the project start (legacy tpldates): each gets the start plus its days
// after start, or, without them, 7 days for each place it has in the list (dated first, then undated).
// Returns the dated ids.
async function dateFromStart(db: Db, item: Item, by: number): Promise<number[] | ItemRefusal> {
  if (item.start === null) return milestoneRefusals.noStart;
  const result = await db.query(
    `WITH listed AS (
       SELECT id, date, offset_days, ROW_NUMBER() OVER (ORDER BY date NULLS LAST, sort_order, id) - 1 AS place
       FROM milestones WHERE item_id = $1 AND NOT deleted)
     UPDATE milestones SET date = $2::date + COALESCE(listed.offset_days, listed.place * 7)::int, updated_at = now()
     FROM listed WHERE milestones.id = listed.id AND listed.date IS NULL
     RETURNING milestones.id, milestones.name, milestones.date::text AS date`,
    [item.id, item.start],
  );
  if (result.rows.length === 0) return milestoneRefusals.nothingUndated;
  await writeHistory(db, item.id, by, "milestones_dated", "milestones", null, result.rows);
  return result.rows.map((row) => Number(row.id));
}

// Changes only the sent fields of one milestone (F11), under the owner rule, with one history line per
// changed field. Ticking it done records when; removal only marks it deleted. A set date moves here only
// with `dates` (spec section 5); others request it through the date-change route.
// A value equal to the stored one is not a change and writes nothing.
export async function updateMilestone(
  db: DbWithTransactions,
  itemId: number,
  milestoneId: number,
  changes: MilestoneUpdate,
  actor: Actor,
): Promise<Milestone | ItemRefusal> {
  return runInTransaction(db, async (transaction) => {
    const item = await lockOwnItem(transaction, itemId, actor);
    if ("statusCode" in item) return item;
    const before = await lockMilestone(transaction, itemId, milestoneId);
    if (!before || (before.deleted && !isRestoreOnly(changes))) return milestoneRefusals.notFound;
    const changed = (Object.keys(changes) as (keyof MilestoneUpdate)[]).filter((field) => changes[field] !== before[field]);
    if (changed.length === 0) return MilestoneSchema.parse(before);
    if (changed.includes("date") && before.date !== null && !actor.can.dates) return milestoneRefusals.moveDate;
    const after = await updateMilestoneRow(transaction, milestoneId, changes, changed);
    for (const field of changed) {
      const oldValue = { id: milestoneId, name: before.name, value: before[field] };
      const newValue = { id: milestoneId, name: after.name, value: after[field] };
      await writeHistory(transaction, itemId, actor.memberId, "milestone_updated", field, oldValue, newValue);
    }
    await markItemChanged(transaction, itemId, actor.memberId);
    return MilestoneSchema.parse(after);
  });
}

// Tells whether a change only restores a removed milestone ({ deleted: false }), the one change a removed milestone accepts.
function isRestoreOnly(changes: MilestoneUpdate): boolean {
  return Object.keys(changes).length === 1 && changes.deleted === false;
}

// Reads one milestone of an item and locks its row until the transaction ends, or null when the item has no such milestone.
async function lockMilestone(db: Db, itemId: number, milestoneId: number): Promise<StoredMilestone | null> {
  const result = await db.query(`SELECT ${milestoneColumns} FROM milestones WHERE id = $1 AND item_id = $2 FOR UPDATE`, [
    milestoneId,
    itemId,
  ]);
  return result.rows.length > 0 ? toMilestone(result.rows[0]) : null;
}

// Lists the given milestones of an item in the artifact's order: by date (undated last), then their saved order.
async function listMilestones(db: Db, itemId: number, ids: number[]): Promise<Milestone[]> {
  const result = await db.query(
    `SELECT ${milestoneColumns} FROM milestones WHERE item_id = $1 AND id = ANY($2::int[])
     ORDER BY date NULLS LAST, sort_order, id`,
    [itemId, ids],
  );
  return result.rows.map((row) => MilestoneSchema.parse(toMilestone(row)));
}

// Saves the changed fields of a milestone and when it changed; done records when it was ticked, reopening clears it.
async function updateMilestoneRow(
  db: Db,
  milestoneId: number,
  changes: MilestoneUpdate,
  changed: (keyof MilestoneUpdate)[],
): Promise<StoredMilestone> {
  const values: unknown[] = [milestoneId];
  const assignments = ["updated_at = now()"];
  for (const field of changed) {
    values.push(changes[field]);
    assignments.push(`${columnOfField[field]} = $${values.length}`);
  }
  if (changed.includes("done")) assignments.push(changes.done ? "done_at = now()" : "done_at = NULL");
  const result = await db.query(`UPDATE milestones SET ${assignments.join(", ")} WHERE id = $1 RETURNING ${milestoneColumns}`, values);
  return toMilestone(result.rows[0]);
}

// Turns a milestones row into a stored milestone.
function toMilestone(row: Record<string, unknown>): StoredMilestone {
  return {
    ...MilestoneSchema.parse({
      id: row.id,
      name: row.name,
      date: row.date,
      off: row.offset_days,
      done: row.done,
      doneAt: row.done_at instanceof Date ? row.done_at.toISOString() : null,
      order: Number(row.sort_order),
    }),
    deleted: row.deleted === true,
  };
}
