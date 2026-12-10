import { KpiSchema, type Kpi, type KpiCreate, type KpiUpdate, type KpiValue, type Month } from "@platform/shared";
import { runInTransaction, type Db, type DbWithTransactions } from "./db";
import { computeAutomaticKpi, type AutomaticKpi } from "./kpi-automatic";
import { areActiveMembers, isListCode, toTimestamp, type Actor, type ItemRefusal } from "./items";
import { indiaDay } from "./weekly-sheet";

// The refusals of KPI writes (slice 9 brief, decision 1): the artifact's toasts for KPI definitions (L:3638) and
// values (L:3632), plus our own answers for an unknown KPI and for typing a value of an automatic one.
export const kpiRefusals = {
  definitions: { statusCode: 403, error: "Only Amit can change KPI definitions." },
  numbers: { statusCode: 403, error: "Your role cannot enter numbers. Ask Priyanka or Amit." },
  notFound: { statusCode: 404, error: "No such KPI." },
  automatic: { statusCode: 400, error: "This KPI is calculated from Marketing Desk." },
} satisfies Record<string, ItemRefusal>;

// The kpis columns that make up a Kpi.
const kpiColumns = `id, name, kpi_group, unit, target, dir, source, headline, level, brand, member_id, auto, freq,
  archived, demo, sort_order`;

// A KPI field an admin changes (SPEC:536: every field but the id).
type KpiField = keyof KpiUpdate;

// The kpis column of each field an admin changes.
const columnOfField: Record<KpiField, string> = {
  name: "name",
  group: "kpi_group",
  unit: "unit",
  target: "target",
  dir: "dir",
  source: "source",
  headline: "headline",
  level: "level",
  brand: "brand",
  member: "member_id",
  archived: "archived",
  order: "sort_order",
  auto: "auto",
  freq: "freq",
  demo: "demo",
};

// The fields an admin changes, in the order their history lines are written.
const kpiFields = Object.keys(columnOfField) as KpiField[];

// The fields that decide which brand or person a KPI measures.
type KpiLevelFields = { level: Kpi["level"]; brand: string | null; member: number | null };

// Lists the KPIs that are not deleted, archived ones too, in their saved order (F34).
export async function listKpis(db: Db): Promise<Kpi[]> {
  const result = await db.query(`SELECT ${kpiColumns} FROM kpis WHERE deleted_at IS NULL ORDER BY COALESCE(sort_order, 0), id`);
  return result.rows.map(toKpi);
}

// Adds a KPI (F34, legacy kForm) in one transaction with its "created" history line. It is typed by hand (no auto),
// monthly, not DEMO, and goes last in the order. The route checks the caller is an admin.
export async function createKpi(db: DbWithTransactions, body: KpiCreate, actor: Actor): Promise<Kpi | ItemRefusal> {
  return runInTransaction(db, async (transaction) => {
    const kpi = keepLevelReference(body);
    const problem = findLevelProblem(kpi) ?? (await findUnknownKpiReference(transaction, kpi));
    if (problem) return { statusCode: 400, error: problem };
    const result = await transaction.query(
      `INSERT INTO kpis (name, kpi_group, unit, target, dir, source, headline, level, brand, member_id, archived, freq,
         sort_order, created_by, updated_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'monthly',
         (SELECT GREATEST(COALESCE(max(sort_order) + 1, 0), (extract(epoch FROM clock_timestamp()) * 1000)::bigint) FROM kpis),
         $12, $12)
       RETURNING id`,
      [kpi.name, kpi.group, kpi.unit, kpi.target, kpi.dir, kpi.source, kpi.headline, kpi.level, kpi.brand, kpi.member,
        kpi.archived, actor.memberId],
    );
    const id = Number(result.rows[0].id);
    await writeKpiHistory(transaction, id, actor.memberId, "created", null, null, null);
    return (await findKpi(transaction, id)) as Kpi;
  });
}

// Changes only the sent fields of a KPI (F34) in one transaction: the row and a history line per changed field.
// The brand or person the level does not use is cleared; a value equal to the stored one writes nothing.
// The route checks the caller is an admin.
export async function updateKpi(db: DbWithTransactions, id: number, changes: KpiUpdate, actor: Actor): Promise<Kpi | ItemRefusal> {
  return runInTransaction(db, async (transaction) => {
    const before = await lockKpiById(transaction, id);
    if (!before) return kpiRefusals.notFound;
    const after = keepLevelReference({ ...before, ...changes });
    const changed = kpiFields.filter((field) => JSON.stringify(after[field]) !== JSON.stringify(before[field]));
    if (changed.length === 0) return before;
    const newReferences = {
      brand: changed.includes("brand") ? after.brand : null,
      member: changed.includes("member") ? after.member : null,
    };
    const problem = findLevelProblem(after) ?? (await findUnknownKpiReference(transaction, newReferences));
    if (problem) return { statusCode: 400, error: problem };
    await updateKpiRow(transaction, id, changed, after, actor.memberId);
    for (const field of changed) {
      await writeKpiHistory(transaction, id, actor.memberId, "updated", field, before[field], after[field]);
    }
    return (await findKpi(transaction, id)) as Kpi;
  });
}

// Saves or clears one month's typed value of a KPI (F34, decision 6) with a row-level upsert (SPEC:628). The KPI
// must exist, not be deleted or archived, and not be automatic; it is locked for sharing, so it cannot be archived
// while the value is saved. A cleared month answers v null with no author or time. The route checks `numbers`.
export async function saveKpiValue(
  db: DbWithTransactions,
  kpiId: number,
  month: Month,
  value: number | null,
  actor: Actor,
): Promise<KpiValue | ItemRefusal> {
  return runInTransaction(db, async (transaction) => {
    const kpi = await transaction.query("SELECT auto FROM kpis WHERE id = $1 AND deleted_at IS NULL AND NOT archived FOR SHARE", [kpiId]);
    if (kpi.rows.length === 0) return kpiRefusals.notFound;
    if (kpi.rows[0].auto !== null) return kpiRefusals.automatic;
    if (value === null) {
      await transaction.query("DELETE FROM kpi_values WHERE kpi_id = $1 AND month = $2", [kpiId, month]);
      return { kpiId, month, v: null, auto: false, by: null, at: null };
    }
    const result = await transaction.query(
      `INSERT INTO kpi_values (kpi_id, month, value, "by", at) VALUES ($1, $2, $3, $4, now())
       ON CONFLICT (kpi_id, month) DO UPDATE SET value = EXCLUDED.value, "by" = EXCLUDED."by", at = EXCLUDED.at
       RETURNING kpi_id, month, value, "by", at`,
      [kpiId, month, value, actor.memberId],
    );
    return toTypedValue(result.rows[0]);
  });
}

// Lists the KPI values from one month to another, both included (F34): the typed values of KPIs that are not deleted
// or automatic, and every automatic KPI's value for each of those months up to this month (India), computed now
// (decision 4). Sorted by KPI id, then month.
export async function listKpiValues(db: Db, from: Month, to: Month): Promise<KpiValue[]> {
  return listValuesOfKpis(db, await listKpis(db), from, to);
}

// Lists the values of GET /api/kpi-values for KPIs the caller has already read (listKpis), so a report that also
// shows the KPIs reads them once.
export async function listValuesOfKpis(db: Db, kpis: Kpi[], from: Month, to: Month): Promise<KpiValue[]> {
  const typed = await readTypedValues(db, from, to);
  const thisMonth = findThisMonth();
  const computed = await computeAutomaticValues(db, kpis, listMonths(from, to < thisMonth ? to : thisMonth));
  return [...typed, ...computed].sort((first, second) => first.kpiId - second.kpiId || first.month.localeCompare(second.month));
}

// Lists the KPI values kpis.csv shows (decision 15): every typed value, and the automatic values from the month the
// team's first item or request was made, at most 36 months back, to this month (India).
export async function listKpiValuesForExport(db: Db, kpis: Kpi[]): Promise<KpiValue[]> {
  const thisMonth = findThisMonth();
  const earliestMonth = shiftMonth(thisMonth, -35);
  const firstDataMonth = await findFirstDataMonth(db);
  const from = firstDataMonth === null || firstDataMonth > earliestMonth ? firstDataMonth : earliestMonth;
  const automaticMonths = from === null ? [] : listMonths(from, thisMonth);
  return [...(await readTypedValues(db, null, null)), ...(await computeAutomaticValues(db, kpis, automaticMonths))];
}

// Reads the typed values of KPIs that are not deleted or automatic, from one month to another; null leaves that end open.
async function readTypedValues(db: Db, from: Month | null, to: Month | null): Promise<KpiValue[]> {
  const result = await db.query(
    `SELECT kpi_values.kpi_id, kpi_values.month, kpi_values.value, kpi_values."by", kpi_values.at
     FROM kpi_values JOIN kpis ON kpis.id = kpi_values.kpi_id AND kpis.deleted_at IS NULL AND kpis.auto IS NULL
     WHERE ($1::text IS NULL OR kpi_values.month >= $1) AND ($2::text IS NULL OR kpi_values.month <= $2)
     ORDER BY kpi_values.kpi_id, kpi_values.month`,
    [from, to],
  );
  return result.rows.map(toTypedValue);
}

// Computes the value of each automatic KPI for each month, computing each automatic number once.
async function computeAutomaticValues(db: Db, kpis: Kpi[], months: Month[]): Promise<KpiValue[]> {
  const computed = new Map<AutomaticKpi, Map<Month, number | null>>();
  const values: KpiValue[] = [];
  for (const kpi of kpis) {
    if (kpi.auto === null) continue;
    if (!computed.has(kpi.auto)) computed.set(kpi.auto, await computeAutomaticKpi(db, kpi.auto, months));
    for (const [month, v] of computed.get(kpi.auto) ?? []) {
      values.push({ kpiId: kpi.id, month, v, auto: true, by: null, at: null });
    }
  }
  return values;
}

// The month the team's first item or request that is not deleted or DEMO was made (India), or null when none was.
async function findFirstDataMonth(db: Db): Promise<Month | null> {
  const result = await db.query(
    `SELECT to_char(min(created_at) AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM') AS month
     FROM (SELECT created_at FROM items WHERE deleted_at IS NULL AND NOT demo
           UNION ALL SELECT created_at FROM requests WHERE deleted_at IS NULL AND NOT demo) AS records`,
  );
  return (result.rows[0]?.month as Month | null) ?? null;
}

// This month, India time, as "YYYY-MM".
function findThisMonth(): Month {
  return indiaDay(new Date().toISOString()).slice(0, 7);
}

// Lists the months from one month to another, both included, oldest first; none when from is after to.
function listMonths(from: Month, to: Month): Month[] {
  const months: Month[] = [];
  for (let month = from; month <= to; month = shiftMonth(month, 1)) months.push(month);
  return months;
}

// The month a number of months after (or, when negative, before) a month.
function shiftMonth(month: Month, count: number): Month {
  const index = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + count;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
}

// Keeps the brand only on a brand-level KPI and the person only on an employee-level one, as the artifact's form saves.
function keepLevelReference<Fields extends KpiLevelFields>(kpi: Fields): Fields {
  return { ...kpi, brand: kpi.level === "brand" ? kpi.brand : null, member: kpi.level === "employee" ? kpi.member : null };
}

// The 400 message when a brand-level KPI has no brand or an employee-level KPI no person (legacy toasts), else null.
function findLevelProblem(kpi: KpiLevelFields): string | null {
  if (kpi.level === "brand" && kpi.brand === null) return "brand: Choose the brand for a brand-level KPI.";
  if (kpi.level === "employee" && kpi.member === null) return "member: Choose the person for an employee-level KPI.";
  return null;
}

// Checks the brand and person a KPI write sets: the brand must be in the brands list and the person an active team
// member. Returns the 400 message for the first one that is not, or null.
async function findUnknownKpiReference(db: Db, fields: { brand: string | null; member: number | null }): Promise<string | null> {
  if (fields.brand !== null && !(await isListCode(db, "brands", fields.brand))) {
    return "brand: This code is not in the brands list.";
  }
  if (fields.member !== null && !(await areActiveMembers(db, [fields.member]))) {
    return "member: No active team member has this id.";
  }
  return null;
}

// Reads one KPI that is not deleted, or null.
async function findKpi(db: Db, id: number): Promise<Kpi | null> {
  const result = await db.query(`SELECT ${kpiColumns} FROM kpis WHERE id = $1 AND deleted_at IS NULL`, [id]);
  return result.rows.length > 0 ? toKpi(result.rows[0]) : null;
}

// Reads one KPI that is not deleted and locks its row until the transaction ends,
// so two admins saving at once cannot overwrite each other's checks.
async function lockKpiById(db: Db, id: number): Promise<Kpi | null> {
  const result = await db.query(`SELECT ${kpiColumns} FROM kpis WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [id]);
  return result.rows.length > 0 ? toKpi(result.rows[0]) : null;
}

// Saves the changed fields of a KPI, updatedAt and updatedBy.
async function updateKpiRow(db: Db, id: number, changed: KpiField[], after: Record<KpiField, unknown>, changedBy: number) {
  const values: unknown[] = [id, changedBy];
  const assignments = ["updated_at = now()", "updated_by = $2"];
  for (const field of changed) {
    values.push(after[field]);
    assignments.push(`${columnOfField[field]} = $${values.length}`);
  }
  await db.query(`UPDATE kpis SET ${assignments.join(", ")} WHERE id = $1`, values);
}

// Records one line of a KPI's history: who, what action, and for a change the field, old and new value.
async function writeKpiHistory(
  db: Db,
  kpiId: number,
  by: number,
  action: "created" | "updated",
  field: KpiField | null,
  oldValue: unknown,
  newValue: unknown,
) {
  await db.query(
    `INSERT INTO record_history (record_type, record_id, at, "by", action, field, old_value, new_value)
     VALUES ('kpis', $1, now(), $2, $3, $4, $5, $6)`,
    [kpiId, by, action, field, field === null ? null : JSON.stringify(oldValue), field === null ? null : JSON.stringify(newValue)],
  );
}

// Turns a kpi_values row into a typed KpiValue.
function toTypedValue(row: Record<string, unknown>): KpiValue {
  return {
    kpiId: Number(row.kpi_id),
    month: String(row.month),
    v: Number(row.value),
    auto: false,
    by: row.by === null ? null : Number(row.by),
    at: toTimestamp(row.at),
  };
}

// Turns a kpis row into the Kpi contract. Values the minimal table of slice 6 or the import left unset answer the
// artifact's defaults: group "Other", unit "#", Higher is better, company level, monthly, order 0.
function toKpi(row: Record<string, unknown>): Kpi {
  return KpiSchema.parse({
    id: row.id,
    name: row.name,
    group: row.kpi_group ?? "Other",
    unit: row.unit ?? "#",
    target: row.target === null ? null : Number(row.target),
    dir: row.dir ?? "up",
    source: row.source,
    headline: row.headline,
    level: row.level ?? "company",
    brand: row.brand,
    member: row.member_id,
    auto: row.auto,
    freq: row.freq ?? "monthly",
    archived: row.archived,
    demo: row.demo,
    order: Number(row.sort_order ?? 0),
  });
}
