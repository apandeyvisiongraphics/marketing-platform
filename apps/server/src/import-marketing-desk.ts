import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { createPool, type Db } from "./db";

// One record of the artifact's full export (spec Q18): its doc id and its stored fields. `trashed` is set on a record
// that came out of the artifact's trash collection, with when and by whom it was deleted.
type LegacyData = Record<string, unknown>;
type LegacyRecord = { id: string; data: LegacyData; trashed?: { at: unknown; by: unknown } };
type LegacyExport = { collections: Record<string, LegacyRecord[]> };

// What the import did: per export part the records found and written, the lists for the person to check, and the
// rows in each target table at the end.
export type ImportReport = {
  counts: Map<string, { target: string; exported: number; written: number }>;
  notes: Map<string, Map<string, number>>;
  tableRows: [string, number][];
};

// The state of one import run: the database, the export, the old id → new id maps and the report being built.
type ImportContext = { db: Db; collections: Record<string, LegacyRecord[]>; ids: Record<string, Map<string, number>>; report: ImportReport };

// The databases the import must never write to: the dev database and the end-to-end database (Q18).
const protectedDatabases = ["marketing", "marketing_e2e"];

// The settings lists that become list_values rows (migration 003).
const listNames = ["brands", "workTypes", "requestTypes", "contentTypes", "channels", "salespeople", "activityTypes"];

// The item sources the items table allows (migration 008).
const itemSources = ["manual", "pipeline", "starter", "email", "teams", "vector"];

// The legacy health values the new tables do not have, and what they become (Q20).
const healthFixes: Record<string, string> = { off: "blocked", done: "on" };

// The history lines the artifact's reports read, and the action each becomes (legacy regexes, spec section 7, Q42).
const historyActions: [RegExp, string][] = [
  [/^Approved\b|→ Approved & closed|^Status: Done/, "approved"],
  [/^Revision required|→ Revision required/, "sent_back"],
  [/^Converted/, "converted"],
];

// Every field the import reads, per export part (spec section 4.1). Other fields go to `extra` on items, goals and
// requests, and are listed as "not imported" everywhere else.
const audit = " createdAt createdBy updatedAt updatedBy";
const historyFields = "at by t";
const linkFields = "url label at by del";
const knownFields: Record<string, string> = {
  members: "name fullName role color active uid order linkedAt linkedBy mgr" + audit,
  items:
    "kind title status health priority owner helpers type brand goalId initId cadence when active log start due dueOrig " +
    "dueHist dueReq estHours desc deliverables contentType channel publishDate publishedOn cstage publishedUrl subtasks " +
    "milestones links files requestId template actType qty reviewAsk reviewNote reviewAt reviewBy approvedAt approvedBy " +
    "doneAt blocked blockedSince escalatedAt blockNote blockWho blockDept blockEta lastCheck streak dependsOn archived " +
    "demo source order history" + audit,
  goals: "title quarter owner gstatus brand stratId desc order archived demo history metric kpiIds" + audit,
  requests:
    "num title reqType stage brand priority salesperson requester account neededBy assignee goalId purpose details " +
    "brief convertedTo source externalRef deliverableUrl completedAt completedOn order demo links files history" + audit,
  kpis: "name group unit target dir source headline level brand member archived order freq auto suggested demo" + audit,
  kpivals: "vals",
  "kpivals.vals": "v by at",
  comments: "ref by text mentions at kind h",
  notifs: "to from kind ref text at read",
  checkins: "date member by at note entries",
  "checkins.entries": "h note blocker kind at",
  updates: "text by at pinned",
  "items.subtasks": "text done doneAt owner due order at del",
  "items.milestones": "name date off done doneAt order at del",
  "items.links": linkFields,
  "requests.links": linkFields,
  "items.log": "s by at",
  "items.dueHist": "from to by at reason approvedBy field",
  "items.dueReq": "field label from to reason by at",
  "items.history": historyFields,
  "goals.history": historyFields,
  "requests.history": historyFields,
  "kpis.history": historyFields,
  "members.history": historyFields,
  "config/settings": [...listNames, "templates", "quarters", "checkin", "reminders", "perms"].join(" "),
  "config/settings.templates": "id name kind type ms",
  "config/settings.quarters": "id hidden archived",
  ...Object.fromEntries(listNames.map((list) => [`config/settings.${list}`, "id name color domain area hidden"])),
};

// Fields the import leaves out on purpose, with the decision behind each.
const skippedFields: Record<string, string> = {
  "members.uid": "Claude user id; logins link by email (Q41, Q50)",
  "items.lastCheck": "computed from check-in entries (Q21)",
  "items.streak": "computed from check-in entries (Q21)",
  "items.files": "stored files are not copied by this import",
  "requests.files": "stored files are not copied by this import",
  "checkins.note": "dropped (Q25)",
  "kpis.suggested": "dropped (Q27)",
};

// Config documents and whole collections the import does not write, with the reason.
const leftOutParts: Record<string, string> = {
  "config/aibrief": "Skipped by design: AI summary (Wave 3)",
  "config/aikpi": "Skipped by design: AI summary (Wave 3)",
  "config/backups": "Skipped by design: backups list (Q15)",
  "config/content": "Not imported: content targets (the Wave 2 tables do not exist yet)",
  "config/plan": "Not imported: vision, strategies and initiatives (the Wave 2 tables do not exist yet)",
  seo: "Not imported: SEO numbers (the Wave 2 table seo_metrics does not exist yet)",
  webhealth: "Not imported: website health (the Wave 2 table website_health does not exist yet)",
  chmetrics: "Not imported: channel metrics (the Wave 2 table channel_metrics does not exist yet)",
  backups: "Skipped by design: backups (Q15)",
};

// The collections whose tables have deleted_at, so their trashed records are imported as deleted (spec section 4.2).
const trashableCollections = ["items", "goals", "requests", "kpis"];

// The collections this import writes; any other collection in the export is reported as not imported.
const importedCollections = ["members", "config", "kpis", "kpivals", "goals", "requests", "items", "comments", "notifs", "checkins", "updates", "trash"];

// The tables the import writes, counted at the end of the run.
const targetTables = [
  "team_members", "list_values", "project_templates", "project_template_milestones", "quarters", "app_settings",
  "kpis", "kpi_values", "goals", "goal_kpis", "requests", "items", "item_helpers", "item_dependencies", "subtasks",
  "milestones", "attachments", "routine_log", "due_changes", "date_change_requests", "record_history", "comments",
  "notifications", "daily_checkins", "checkin_entries", "team_updates",
];

// Imports the whole export into the database through `db`, which the caller has put inside a transaction
// (every record is written in its own savepoint, so a refused record is listed and the rest still import).
// Order matters: each part is written after the parts it points to. Returns the report.
export async function importMarketingDesk(db: Db, legacyExport: LegacyExport, emailsCsv: string): Promise<ImportReport> {
  const emails = readMemberEmails(emailsCsv);
  const ids = Object.fromEntries(["members", "kpis", "goals", "requests", "items", "milestones", "updates"].map((name) => [name, new Map()]));
  const report: ImportReport = { counts: new Map(), notes: new Map(), tableRows: [] };
  const context: ImportContext = { db, collections: legacyExport.collections, ids, report };
  await importMembers(context, emails);
  await importConfig(context);
  await importKpis(context);
  await importGoals(context);
  await importRequests(context);
  await importItems(context);
  await linkItemsAndRequests(context);
  await importComments(context);
  await importUpdates(context);
  await importNotifications(context);
  await importCheckins(context);
  noteLeftOutCollections(context);
  report.tableRows = await countTableRows(db);
  return report;
}

// Returns the database name of the connection string, and stops when it is missing or is the dev or end-to-end
// database, so the import only ever writes to the database the person named (Q18).
export function findTargetDatabase(connectionString: string | undefined): string {
  if (!connectionString) throw new Error("Set DATABASE_URL to the target database, for example .../marketing_live.");
  const name = decodeURIComponent(new URL(connectionString).pathname.slice(1));
  if (!name || protectedDatabases.includes(name)) {
    throw new Error(`Refusing to import into "${name}": use a new, empty database such as marketing_live.`);
  }
  return name;
}

// Reads member-emails.csv (legacy_id,name,email) into old member id → email. Only legacy_id is matched; the name is
// for a human (Q51). Stops before anything is written when two members share an email.
function readMemberEmails(csv: string): Map<string, string> {
  const emails = new Map<string, string>();
  for (const line of csv.trim().split(/\r?\n/).slice(1)) {
    const cells = line.split(",").map((cell) => cell.trim());
    if (cells.at(-1)) emails.set(cells[0], cells.at(-1)!);
  }
  const lowerCase = [...emails.values()].map((email) => email.toLowerCase());
  const shared = lowerCase.filter((email, index) => lowerCase.indexOf(email) !== index);
  if (shared.length > 0) throw new Error(`These emails belong to more than one member: ${[...new Set(shared)].join(", ")}`);
  return emails;
}

// Adds one line to a report section, counting repeats.
function note(context: ImportContext, section: string, line: string) {
  const lines = context.report.notes.get(section) ?? new Map<string, number>();
  lines.set(line, (lines.get(line) ?? 0) + 1);
  context.report.notes.set(section, lines);
}

// Returns the export-vs-written counter of one export part, creating it at zero.
function counter(context: ImportContext, source: string, target: string) {
  const count = context.report.counts.get(source) ?? { target, exported: 0, written: 0 };
  context.report.counts.set(source, count);
  return count;
}

// Returns a collection's records plus, for the tables with deleted_at, the ones of that collection found in the
// trash, marked as trashed.
function recordsOf(context: ImportContext, collection: string): LegacyRecord[] {
  const trashed = (context.collections.trash ?? [])
    .filter((entry) => entry.data.coll === collection && trashableCollections.includes(collection))
    .map((entry) => ({ id: String(entry.data.rid), data: entry.data.data as LegacyData, trashed: { at: entry.data.at, by: entry.data.by } }));
  return [...(context.collections[collection] ?? []), ...trashed];
}

// Turns an artifact map (id → fields) into records; arrays and a missing map give their entries or none.
function entriesOf(map: unknown): LegacyRecord[] {
  return Object.entries((map ?? {}) as Record<string, LegacyData>).map(([id, data]) => ({ id, data }));
}

// Writes each record with `write` in its own savepoint and counts it. A record the database or the import refuses
// is rolled back alone and listed with the reason; records from the trash are counted under "trash".
async function importRecords(
  context: ImportContext,
  source: string,
  target: string,
  records: LegacyRecord[],
  write: (record: LegacyRecord) => Promise<void>,
) {
  for (const record of records) {
    const count = record.trashed ? counter(context, "trash", "deleted_at on its table") : counter(context, source, target);
    count.exported++;
    checkFields(context, source, record.data);
    await context.db.query("SAVEPOINT legacy_record");
    try {
      await write(record);
      await context.db.query("RELEASE SAVEPOINT legacy_record");
      count.written++;
    } catch (error) {
      await context.db.query("ROLLBACK TO SAVEPOINT legacy_record");
      note(context, "Not written (refused by a rule or the database)", `${source} ${record.id}: ${(error as Error).message}`);
    }
  }
}

// Lists the fields of a record that the import skips on purpose or does not know. Unknown fields of items, goals
// and requests are kept in their `extra` column; elsewhere they are not imported.
function checkFields(context: ImportContext, source: string, data: LegacyData) {
  const known = (knownFields[source] ?? "").split(" ");
  for (const field of Object.keys(data ?? {})) {
    const name = `${source}.${field}`;
    if (skippedFields[name]) note(context, "Skipped by design", `${name}: ${skippedFields[name]}`);
    else if (known.includes(field)) continue;
    else if (["items", "goals", "requests"].includes(source)) note(context, "Kept in extra (no column)", name);
    else note(context, "Not imported (no column)", name);
  }
}

// Returns the fields of a record that have no column, for the `extra` column of items, goals and requests.
function unknownFieldValues(source: string, data: LegacyData): LegacyData {
  const known = knownFields[source].split(" ");
  return Object.fromEntries(Object.entries(data).filter(([field]) => !known.includes(field)));
}

// The artifact writes '' for "not set"; the new tables use NULL. Other values pass unchanged.
function blank(value: unknown): unknown {
  return value === "" ? null : value;
}

// Turns epoch milliseconds into a date. A missing value stays missing; 0 and '' mean "none" in the artifact.
function toTimestamp(value: unknown): Date | null | undefined {
  if (value === undefined) return undefined;
  return value ? new Date(Number(value)) : null;
}

// Returns the new id of an old record, or NULL for '' (not set). An old id with no imported record is listed
// under "references to missing records" and stored as NULL. A missing value stays missing.
function findNewId(context: ImportContext, collection: string, legacyId: unknown, field: string): number | null | undefined {
  if (legacyId === undefined) return undefined;
  if (legacyId === "" || legacyId === null) return null;
  const newId = context.ids[collection].get(String(legacyId));
  if (newId === undefined) note(context, "References to missing records (stored as NULL)", `${field} → ${String(legacyId)}`);
  return newId ?? null;
}

// Returns the new id of an old record that a row cannot do without; refuses the row when there is none.
function findRequiredId(context: ImportContext, collection: string, legacyId: unknown, field: string): number {
  const newId = context.ids[collection]?.get(String(legacyId));
  if (newId === undefined) throw new Error(`${field} points to a missing ${collection} record ${String(legacyId)}`);
  return newId;
}

// Rewrites each `@{<old member id>}` in a text to `@{<new member id>}`. A token of an unknown member stays as it is
// and is listed. Values that are not text pass unchanged.
function rewriteMentions(context: ImportContext, text: unknown, field: string): unknown {
  if (typeof text !== "string") return text;
  return text.replace(/@\{([^}]+)\}/g, (token, legacyId: string) => {
    const newId = findNewId(context, "members", legacyId, `${field} mention`);
    return newId ? `@{${newId}}` : token;
  });
}

// Returns the health value the new tables allow, listing each legacy off/done it changes (Q20).
function normalizeHealth(context: ImportContext, where: string, health: unknown): unknown {
  const value = blank(health);
  if (typeof value !== "string" || !(value in healthFixes)) return value;
  note(context, "Health values changed (Q20)", `${where}: ${value} → ${healthFixes[value]}`);
  return healthFixes[value];
}

// Splits an artifact reference such as 'items:it-1' into its collection and old id.
function splitReference(reference: unknown): [string, string] {
  const text = String(reference);
  return [text.slice(0, text.indexOf(":")), text.slice(text.indexOf(":") + 1)];
}

// Inserts one row, or updates the row that already has the same key, so a second run changes nothing. Missing
// (undefined) values are left out so the column default applies. Returns the written row; none when the row
// already existed and there is nothing to update.
async function upsertRow(db: Db, table: string, key: string[], values: Record<string, unknown>) {
  const columns = Object.keys(values).filter((column) => values[column] !== undefined);
  const updates = columns.filter((column) => !key.includes(column)).map((column) => `"${column}" = EXCLUDED."${column}"`);
  const result = await db.query(
    `INSERT INTO ${table} (${columns.map((column) => `"${column}"`).join(", ")})
     VALUES (${columns.map((_, index) => `$${index + 1}`).join(", ")})
     ON CONFLICT (${key.join(", ")}) ${updates.length > 0 ? `DO UPDATE SET ${updates.join(", ")}` : "DO NOTHING"}
     RETURNING *`,
    columns.map((column) => values[column]),
  );
  return result.rows[0];
}

// The audit and soft-delete columns of a main record: created and updated (time and member), and deleted from
// the trash entry's time and member (spec section 4.2).
function auditColumns(context: ImportContext, source: string, record: LegacyRecord) {
  return {
    created_at: toTimestamp(record.data.createdAt),
    created_by: findNewId(context, "members", record.data.createdBy, `${source}.createdBy`),
    updated_at: toTimestamp(record.data.updatedAt),
    updated_by: findNewId(context, "members", record.data.updatedBy, `${source}.updatedBy`),
    deleted_at: record.trashed ? toTimestamp(record.trashed.at) : undefined,
    deleted_by: record.trashed ? findNewId(context, "members", record.trashed.by, "trash.by") : undefined,
  };
}

// Imports the team. A member gets the email of its legacy id from the emails file; one whose email matches an
// existing member (the seeded first admin) is merged into it and keeps role admin (Q47). Who created and changed
// each member is set once every member exists.
async function importMembers(context: ImportContext, emails: Map<string, string>) {
  const records = recordsOf(context, "members");
  await importRecords(context, "members", "team_members", records, async (record) => {
    const data = record.data;
    const email = emails.get(record.id) ?? null;
    if (!email) note(context, "Members without an email (no login until an admin adds one)", `${record.id} ${String(data.fullName ?? data.name)}`);
    const existing = await context.db.query(
      "SELECT id, legacy_id, role FROM team_members WHERE legacy_id = $1 OR (legacy_id IS NULL AND lower(email) = lower($2)) ORDER BY legacy_id IS NULL",
      [record.id, email],
    );
    const match = existing.rows[0];
    if (match && match.legacy_id === null) {
      await context.db.query("UPDATE team_members SET legacy_id = $2 WHERE id = $1", [match.id, record.id]);
      note(context, "Merged into an existing member with the same email (Q47)", `${record.id} → team member ${String(match.id)}`);
    }
    const row = await upsertRow(context.db, "team_members", ["legacy_id"], {
      legacy_id: record.id, email, name: data.name, full_name: blank(data.fullName),
      role: match?.role === "admin" ? "admin" : data.role, color: blank(data.color), active: data.active,
      is_manager: data.mgr, sort_order: data.order, linked_at: toTimestamp(data.linkedAt), linked_by: blank(data.linkedBy),
      created_at: toTimestamp(data.createdAt), updated_at: toTimestamp(data.updatedAt),
    });
    context.ids.members.set(record.id, Number(row.id));
  });
  for (const record of records.filter((member) => context.ids.members.has(member.id))) {
    await context.db.query("UPDATE team_members SET created_by = $2, updated_by = $3 WHERE legacy_id = $1", [
      record.id,
      findNewId(context, "members", record.data.createdBy, "members.createdBy") ?? null,
      findNewId(context, "members", record.data.updatedBy, "members.updatedBy") ?? null,
    ]);
    await importHistory(context, "members", context.ids.members.get(record.id)!, record);
  }
}

// Imports config/settings (lists, templates, quarters, check-in and other settings) and lists the other config
// documents as skipped or not imported.
async function importConfig(context: ImportContext) {
  const count = counter(context, "config", "settings tables");
  for (const record of context.collections.config ?? []) {
    count.exported++;
    if (record.id !== "settings") {
      note(context, "Config documents left out", `config/${record.id}: ${leftOutParts[`config/${record.id}`] ?? "Not imported: unknown document"}`);
      continue;
    }
    checkFields(context, "config/settings", record.data);
    await importLists(context, record.data);
    await importTemplates(context, record.data);
    await importQuarters(context, record.data);
    await importAppSettings(context, record.data);
    count.written++;
  }
}

// Writes the settings list values in the artifact's order, renaming the brand "Printology" to "Printnology".
async function importLists(context: ImportContext, settings: LegacyData) {
  for (const list of listNames) {
    const values = (settings[list] ?? []) as LegacyData[];
    const records = values.map((value) => ({ id: String(value.id), data: value }));
    await importRecords(context, `config/settings.${list}`, "list_values", records, async (record) => {
      const value = record.data;
      const renamed = list === "brands" && value.name === "Printology";
      if (renamed) note(context, "Brand renamed", `${record.id}: Printology → Printnology`);
      await upsertRow(context.db, "list_values", ["list", "code"], {
        list, code: record.id, name: renamed ? "Printnology" : value.name, color: blank(value.color),
        domain: blank(value.domain), area: blank(value.area), hidden: value.hidden ?? false, sort_order: values.indexOf(value),
      });
    });
  }
}

// Writes the project templates and their milestones in order; milestone positions past the artifact's list are
// removed, so the template matches the artifact.
async function importTemplates(context: ImportContext, settings: LegacyData) {
  const templates = (settings.templates ?? []) as LegacyData[];
  const records = templates.map((template) => ({ id: String(template.id), data: template }));
  await importRecords(context, "config/settings.templates", "project_templates", records, async (record) => {
    const template = record.data;
    const milestones = (template.ms ?? []) as [string, number][];
    await upsertRow(context.db, "project_templates", ["code"], {
      code: record.id, name: template.name, kind: template.kind, work_type: blank(template.type), sort_order: templates.indexOf(template),
    });
    for (const [position, [name, daysAfterStart]] of milestones.entries()) {
      await upsertRow(context.db, "project_template_milestones", ["template_code", "position"], {
        template_code: record.id, position, name, days_after_start: daysAfterStart,
      });
    }
    await context.db.query("DELETE FROM project_template_milestones WHERE template_code = $1 AND position >= $2", [record.id, milestones.length]);
  });
}

// Writes the goal quarters in the artifact's order.
async function importQuarters(context: ImportContext, settings: LegacyData) {
  const quarters = (settings.quarters ?? []) as LegacyData[];
  const records = quarters.map((quarter) => ({ id: String(quarter.id), data: quarter }));
  await importRecords(context, "config/settings.quarters", "quarters", records, async (record) => {
    await upsertRow(context.db, "quarters", ["id"], {
      id: record.id, hidden: record.data.hidden ?? false, archived: record.data.archived ?? false, sort_order: quarters.indexOf(record.data),
    });
  });
}

// Writes the check-in, reminder and permission settings that the export holds, each as one app_settings value.
async function importAppSettings(context: ImportContext, settings: LegacyData) {
  for (const key of ["checkin", "reminders", "perms"].filter((name) => settings[name] !== undefined)) {
    await importRecords(context, `config/settings.${key}`, "app_settings", [{ id: key, data: {} }], async () => {
      await upsertRow(context.db, "app_settings", ["key"], { key, value: JSON.stringify(settings[key]) });
    });
  }
}

// Imports the KPI definitions and then their monthly values (kpivals, one document per KPI).
async function importKpis(context: ImportContext) {
  await importRecords(context, "kpis", "kpis", recordsOf(context, "kpis"), async (record) => {
    const data = record.data;
    const row = await upsertRow(context.db, "kpis", ["legacy_id"], {
      legacy_id: record.id, name: data.name, kpi_group: blank(data.group), unit: blank(data.unit), target: blank(data.target),
      dir: blank(data.dir), source: blank(data.source), headline: data.headline, level: blank(data.level), brand: blank(data.brand),
      member_id: findNewId(context, "members", data.member, "kpis.member"), auto: blank(data.auto), freq: blank(data.freq),
      archived: data.archived, demo: data.demo, sort_order: data.order, ...auditColumns(context, "kpis", record),
    });
    context.ids.kpis.set(record.id, Number(row.id));
    await importHistory(context, "kpis", Number(row.id), record);
  });
  await importRecords(context, "kpivals", "kpi_values", recordsOf(context, "kpivals"), async (record) => {
    const kpiId = findRequiredId(context, "kpis", record.id, "kpivals");
    await importRecords(context, "kpivals.vals", "kpi_values", entriesOf(record.data.vals), async (value) => {
      await upsertRow(context.db, "kpi_values", ["kpi_id", "month"], {
        kpi_id: kpiId, month: value.id, value: blank(value.data.v),
        by: findNewId(context, "members", value.data.by, "kpivals.by"), at: toTimestamp(value.data.at),
      });
    });
  });
}

// Imports the goals with their metric, linked KPIs and history. '_adhoc' is no goal (Q19).
async function importGoals(context: ImportContext) {
  await importRecords(context, "goals", "goals", recordsOf(context, "goals"), async (record) => {
    const data = record.data;
    const metric = (data.metric ?? {}) as LegacyData;
    const row = await upsertRow(context.db, "goals", ["legacy_id"], {
      legacy_id: record.id, title: data.title, quarter: blank(data.quarter),
      owner_id: findNewId(context, "members", data.owner, "goals.owner"), gstatus: data.gstatus, brand: blank(data.brand),
      strategy: blank(data.stratId), description: blank(rewriteMentions(context, data.desc, "goals.desc")),
      sort_order: data.order, archived: data.archived, demo: data.demo, metric_name: blank(metric.name),
      metric_unit: blank(metric.unit), metric_dir: blank(metric.dir), metric_base: blank(metric.base),
      metric_target: blank(metric.target), metric_current: blank(metric.current),
      extra: JSON.stringify(unknownFieldValues("goals", data)), ...auditColumns(context, "goals", record),
    });
    const goalId = Number(row.id);
    context.ids.goals.set(record.id, goalId);
    for (const kpiId of (data.kpiIds ?? []) as string[]) {
      const newKpiId = findNewId(context, "kpis", kpiId, "goals.kpiIds");
      if (newKpiId) await upsertRow(context.db, "goal_kpis", ["goal_id", "kpi_id"], { goal_id: goalId, kpi_id: newKpiId });
    }
    await importHistory(context, "goals", goalId, record);
  });
}

// Imports the pipeline requests with their links and history. Numbers are kept as they are: duplicates and requests
// without a number are listed, and the number sequence is moved past the highest imported number first (Q29).
async function importRequests(context: ImportContext) {
  const records = recordsOf(context, "requests");
  const numbers = records.map((record) => record.data.num).filter((num) => typeof num === "number") as number[];
  for (const num of new Set(numbers.filter((num, index) => numbers.indexOf(num) !== index))) {
    note(context, "Duplicate request numbers (kept, Q29)", `REQ-${num}: ${records.filter((record) => record.data.num === num).map((record) => record.id).join(", ")}`);
  }
  if (numbers.length > 0) {
    // setval is not undone by a rollback, so it never moves the sequence back, not even on a dry run.
    await context.db.query("SELECT setval('request_number_seq', GREATEST($1::bigint, (SELECT last_value FROM request_number_seq)))", [Math.max(...numbers)]);
  }
  await importRecords(context, "requests", "requests", records, async (record) => {
    const data = record.data;
    if (typeof data.num !== "number") note(context, "Requests without a number (given the next number)", record.id);
    const row = await upsertRow(context.db, "requests", ["legacy_id"], {
      legacy_id: record.id, num: data.num, title: data.title, request_type: blank(data.reqType), stage: data.stage,
      brand: blank(data.brand), priority: data.priority, salesperson: blank(data.salesperson), requester: blank(data.requester),
      account: blank(data.account), needed_by: blank(data.neededBy),
      assignee_id: findNewId(context, "members", data.assignee, "requests.assignee"),
      ...goalColumns(context, "requests", data.goalId), purpose: blank(data.purpose),
      details: blank(rewriteMentions(context, data.details, "requests.details")), brief: blank(data.brief),
      source: data.source, external_ref: blank(data.externalRef), deliverable_url: blank(data.deliverableUrl),
      completed_at: toTimestamp(data.completedAt), completed_on: blank(data.completedOn), sort_order: data.order, demo: data.demo,
      extra: JSON.stringify(unknownFieldValues("requests", data)), ...auditColumns(context, "requests", record),
    });
    context.ids.requests.set(record.id, Number(row.id));
    await importLinks(context, "requests", Number(row.id), record.data.links);
    await importHistory(context, "requests", Number(row.id), record);
  });
}

// The goal columns of an item or request: '_adhoc' sets is_ad_hoc with no goal (Q19), anything else is a goal id.
function goalColumns(context: ImportContext, source: string, goalId: unknown) {
  if (goalId === "_adhoc") return { goal_id: null, is_ad_hoc: true };
  return { goal_id: findNewId(context, "goals", goalId, `${source}.goalId`), is_ad_hoc: goalId === undefined ? undefined : false };
}

// Imports the work items and everything kept inside each one: helpers, sub-tasks, milestones, links, routine log,
// due date changes, the pending date request and history.
async function importItems(context: ImportContext) {
  await importRecords(context, "items", "items", recordsOf(context, "items"), async (record) => {
    const itemId = await writeItem(context, record);
    context.ids.items.set(record.id, itemId);
    for (const helper of (record.data.helpers ?? []) as string[]) {
      const memberId = findNewId(context, "members", helper, "items.helpers");
      if (memberId) await upsertRow(context.db, "item_helpers", ["item_id", "member_id"], { item_id: itemId, member_id: memberId });
    }
    await importSubtasks(context, itemId, record.data.subtasks);
    await importMilestones(context, itemId, record.data.milestones);
    await importLinks(context, "items", itemId, record.data.links);
    await importRoutineLog(context, itemId, record.data.log);
    await importDueChanges(context, itemId, record.data.dueHist);
    await importDateRequest(context, itemId, record);
    await importHistory(context, "items", itemId, record);
  });
}

// Writes one item row and returns its new id. A source the items table does not allow is stored as 'manual' with
// the artifact's value kept in extra.source and listed. template, when and estHours go to extra (spec section 4.2).
async function writeItem(context: ImportContext, record: LegacyRecord): Promise<number> {
  const data = record.data;
  const sourceAllowed = data.source === undefined || itemSources.includes(String(data.source));
  if (!sourceAllowed) note(context, "Values the new table does not allow (stored as 'manual', kept in extra.source)", `items.source '${String(data.source)}'`);
  const extra = { template: data.template, when: data.when, estHours: data.estHours, ...(sourceAllowed ? {} : { source: data.source }), ...unknownFieldValues("items", data) };
  // The new team member id of one of the item's member fields.
  const member = (field: string) => findNewId(context, "members", data[field], `items.${field}`);
  const row = await upsertRow(context.db, "items", ["legacy_id"], {
    legacy_id: record.id, kind: data.kind, title: data.title, status: data.status,
    health: normalizeHealth(context, `items ${record.id}`, data.health), priority: data.priority, owner_id: member("owner"),
    work_type: blank(data.type), brand: blank(data.brand), initiative: blank(data.initId), ...goalColumns(context, "items", data.goalId),
    cadence: blank(data.cadence), active: data.active, start_date: blank(data.start), due_date: blank(data.due),
    due_original: blank(data.dueOrig), description: blank(rewriteMentions(context, data.desc, "items.desc")),
    deliverables: blank(data.deliverables), content_type: blank(data.contentType), channel: blank(data.channel),
    publish_date: blank(data.publishDate), content_stage: blank(data.cstage), published_url: blank(data.publishedUrl),
    published_on: blank(data.publishedOn), request_id: findNewId(context, "requests", data.requestId, "items.requestId"),
    activity_type: blank(data.actType), quantity: data.qty, review_ask: blank(data.reviewAsk),
    review_note: blank(rewriteMentions(context, data.reviewNote, "items.reviewNote")), review_at: toTimestamp(data.reviewAt),
    review_by: member("reviewBy"), approved_at: toTimestamp(data.approvedAt), approved_by: member("approvedBy"),
    done_at: toTimestamp(data.doneAt), blocked: data.blocked, blocked_since: toTimestamp(data.blockedSince),
    block_note: blank(rewriteMentions(context, data.blockNote, "items.blockNote")), block_who: member("blockWho"),
    block_dept: blank(data.blockDept), block_eta: blank(data.blockEta), escalated_at: toTimestamp(data.escalatedAt),
    archived: data.archived, demo: data.demo, source: sourceAllowed ? data.source : "manual", sort_order: data.order,
    extra: JSON.stringify(extra), ...auditColumns(context, "items", record),
  });
  return Number(row.id);
}

// Writes an item's sub-tasks (legacy subtasks map). `del` becomes `deleted`.
async function importSubtasks(context: ImportContext, itemId: number, subtasks: unknown) {
  await importRecords(context, "items.subtasks", "subtasks", entriesOf(subtasks), async (entry) => {
    const data = entry.data;
    await upsertRow(context.db, "subtasks", ["legacy_id"], {
      legacy_id: entry.id, item_id: itemId, text: data.text, done: data.done, done_at: toTimestamp(data.doneAt),
      owner_id: findNewId(context, "members", data.owner, "items.subtasks.owner"), due_date: blank(data.due),
      sort_order: data.order, deleted: data.del, created_at: toTimestamp(data.at),
    });
  });
}

// Writes a project's milestones (legacy milestones map) and remembers their new ids for date requests on them.
async function importMilestones(context: ImportContext, itemId: number, milestones: unknown) {
  await importRecords(context, "items.milestones", "milestones", entriesOf(milestones), async (entry) => {
    const data = entry.data;
    const row = await upsertRow(context.db, "milestones", ["legacy_id"], {
      legacy_id: entry.id, item_id: itemId, name: data.name, date: blank(data.date), offset_days: blank(data.off),
      done: data.done, done_at: toTimestamp(data.doneAt), sort_order: data.order, deleted: data.del, created_at: toTimestamp(data.at),
    });
    context.ids.milestones.set(entry.id, Number(row.id));
  });
}

// Writes the links of an item or request as attachments of kind 'link'. The adder is required (DECISIONS 70).
async function importLinks(context: ImportContext, recordType: string, recordId: number, links: unknown) {
  await importRecords(context, `${recordType}.links`, "attachments", entriesOf(links), async (entry) => {
    const data = entry.data;
    await upsertRow(context.db, "attachments", ["record_type", "record_id", "legacy_id"], {
      legacy_id: entry.id, record_type: recordType, record_id: recordId, kind: "link", url: blank(data.url),
      label: blank(data.label), deleted: data.del, created_at: toTimestamp(data.at),
      created_by: findRequiredId(context, "members", data.by, `${recordType}.links.by`),
    });
  });
}

// Writes a routine's log (period key → state) as routine_log rows; the period key is kept as written.
async function importRoutineLog(context: ImportContext, itemId: number, log: unknown) {
  await importRecords(context, "items.log", "routine_log", entriesOf(log), async (entry) => {
    await upsertRow(context.db, "routine_log", ["item_id", "period_key"], {
      item_id: itemId, period_key: entry.id, state: entry.data.s,
      by: findRequiredId(context, "members", entry.data.by, "items.log.by"), at: toTimestamp(entry.data.at), updated_at: toTimestamp(entry.data.at),
    });
  });
}

// Writes an item's applied date changes (legacy dueHist); `field` holds the label of a date other than due.
async function importDueChanges(context: ImportContext, itemId: number, dueHistory: unknown) {
  await importRecords(context, "items.dueHist", "due_changes", entriesOf(dueHistory), async (entry) => {
    const data = entry.data;
    await upsertRow(context.db, "due_changes", ["legacy_id"], {
      legacy_id: entry.id, item_id: itemId, field_label: blank(data.field), from_date: blank(data.from), to_date: blank(data.to),
      by: findRequiredId(context, "members", data.by, "items.dueHist.by"),
      approved_by: findNewId(context, "members", data.approvedBy, "items.dueHist.approvedBy"),
      at: toTimestamp(data.at), reason: blank(data.reason),
    });
  });
}

// Writes an item's pending date change request (legacy dueReq). A milestone date 'ms:<old id>' points to the
// milestone's new id.
async function importDateRequest(context: ImportContext, itemId: number, record: LegacyRecord) {
  const request = record.data.dueReq as LegacyData | null | undefined;
  await importRecords(context, "items.dueReq", "date_change_requests", request ? [{ id: record.id, data: request }] : [], async (entry) => {
    const field = String(entry.data.field ?? "due");
    await upsertRow(context.db, "date_change_requests", ["item_id"], {
      item_id: itemId,
      field: field.startsWith("ms:") ? `ms:${findRequiredId(context, "milestones", field.slice(3), "items.dueReq.field")}` : field,
      label: blank(entry.data.label), from_date: blank(entry.data.from), to_date: blank(entry.data.to), reason: entry.data.reason,
      by: findRequiredId(context, "members", entry.data.by, "items.dueReq.by"), at: toTimestamp(entry.data.at),
    });
  });
}

// Writes a record's history map to record_history, keeping each line as legacy_text (Q23). Lines the artifact's
// reports read become actions; the rest are flagged and listed as unparsed (Q42). History ids repeat across
// records, so a line already written for this record is skipped.
async function importHistory(context: ImportContext, recordType: string, recordId: number, record: LegacyRecord) {
  await importRecords(context, `${recordType}.history`, "record_history", entriesOf(record.data.history), async (entry) => {
    const text = String(entry.data.t);
    const action = historyActions.find(([pattern]) => pattern.test(text))?.[1] ?? null;
    if (!action) note(context, "Unparsed history lines (Q42)", `${recordType} ${record.id} ${entry.id}: ${text}`);
    await context.db.query(
      `INSERT INTO record_history (legacy_id, record_type, record_id, at, "by", action, legacy_text, legacy_parse_status)
       SELECT $1::text, $2::text, $3::integer, $4::timestamptz, $5::integer, $6::text, $7::text, $8::text
       WHERE NOT EXISTS (SELECT 1 FROM record_history WHERE legacy_id = $1 AND record_type = $2 AND record_id = $3)`,
      [
        entry.id, recordType, recordId, toTimestamp(entry.data.at),
        findNewId(context, "members", entry.data.by, `${recordType}.history.by`) ?? null, action, text, action ? "parsed" : "unparsed",
      ],
    );
  });
}

// Links what can only be linked once every item exists: the items each item waits on (dependsOn) and the item each
// request was converted into (convertedTo 'items:<id>').
async function linkItemsAndRequests(context: ImportContext) {
  for (const record of recordsOf(context, "items").filter((item) => context.ids.items.has(item.id))) {
    for (const dependsOn of (record.data.dependsOn ?? []) as string[]) {
      const dependsOnId = findNewId(context, "items", dependsOn, "items.dependsOn");
      if (dependsOnId) {
        await upsertRow(context.db, "item_dependencies", ["item_id", "depends_on_id"], { item_id: context.ids.items.get(record.id), depends_on_id: dependsOnId });
      }
    }
  }
  for (const record of recordsOf(context, "requests").filter((request) => context.ids.requests.has(request.id) && request.data.convertedTo)) {
    const itemId = findNewId(context, "items", splitReference(record.data.convertedTo)[1], "requests.convertedTo");
    await context.db.query("UPDATE requests SET converted_item_id = $2 WHERE id = $1", [context.ids.requests.get(record.id), itemId]);
  }
}

// Imports the comments on items, goals and requests. Every comment keeps its author; mentions are rewritten.
async function importComments(context: ImportContext) {
  await importRecords(context, "comments", "comments", recordsOf(context, "comments"), async (record) => {
    const data = record.data;
    const [recordType, legacyRecordId] = splitReference(data.ref);
    const mentions = data.mentions === undefined ? undefined : (data.mentions as string[])
      .map((memberId) => findNewId(context, "members", memberId, "comments.mentions"))
      .filter((memberId) => memberId);
    await upsertRow(context.db, "comments", ["legacy_id"], {
      legacy_id: record.id, record_type: recordType, record_id: findRequiredId(context, recordType, legacyRecordId, "comments.ref"),
      by: findRequiredId(context, "members", data.by, "comments.by"), text: blank(rewriteMentions(context, data.text, "comments.text")),
      mentions, kind: data.kind, health: normalizeHealth(context, `comments ${record.id}`, data.h), at: toTimestamp(data.at),
    });
  });
}

// Imports the key updates on Home. Every update keeps its author; mentions are rewritten.
async function importUpdates(context: ImportContext) {
  await importRecords(context, "updates", "team_updates", recordsOf(context, "updates"), async (record) => {
    const row = await upsertRow(context.db, "team_updates", ["legacy_id"], {
      legacy_id: record.id, text: blank(rewriteMentions(context, record.data.text, "updates.text")),
      by: findRequiredId(context, "members", record.data.by, "updates.by"), pinned: record.data.pinned, at: toTimestamp(record.data.at),
    });
    context.ids.updates.set(record.id, Number(row.id));
  });
}

// Imports the notifications, pointing each one at the new id of its member and record.
async function importNotifications(context: ImportContext) {
  await importRecords(context, "notifs", "notifications", recordsOf(context, "notifs"), async (record) => {
    const data = record.data;
    const [refType, legacyRefId] = splitReference(data.ref);
    await upsertRow(context.db, "notifications", ["legacy_id"], {
      legacy_id: record.id, to_member: findRequiredId(context, "members", data.to, "notifs.to"),
      from_member: findNewId(context, "members", data.from, "notifs.from"), kind: data.kind, ref_type: refType,
      ref_id: findRequiredId(context, refType, legacyRefId, "notifs.ref"), text: blank(rewriteMentions(context, data.text, "notifs.text")),
      read: data.read, at: toTimestamp(data.at),
    });
  });
}

// Imports the daily check-ins and their entries (one per item checked in). An entry's author is the check-in's.
async function importCheckins(context: ImportContext) {
  await importRecords(context, "checkins", "daily_checkins", recordsOf(context, "checkins"), async (record) => {
    const data = record.data;
    const memberId = findRequiredId(context, "members", data.member, "checkins.member");
    const by = findRequiredId(context, "members", data.by, "checkins.by");
    await upsertRow(context.db, "daily_checkins", ["date", "member_id"], { date: data.date, member_id: memberId, by, at: toTimestamp(data.at) });
    await importRecords(context, "checkins.entries", "checkin_entries", entriesOf(data.entries), async (entry) => {
      await upsertRow(context.db, "checkin_entries", ["date", "member_id", "item_id"], {
        date: data.date, member_id: memberId, item_id: findRequiredId(context, "items", entry.id, "checkins.entries"),
        health: normalizeHealth(context, `checkins ${record.id} ${entry.id}`, entry.data.h),
        note: rewriteMentions(context, entry.data.note, "checkins.entries.note"),
        blocker: rewriteMentions(context, entry.data.blocker, "checkins.entries.blocker"), item_kind: entry.data.kind, by,
        at: toTimestamp(entry.data.at), updated_at: toTimestamp(entry.data.at),
      });
    });
  });
}

// Counts and lists the collections and trash entries this import does not write.
function noteLeftOutCollections(context: ImportContext) {
  for (const [collection, records] of Object.entries(context.collections)) {
    if (importedCollections.includes(collection)) continue;
    counter(context, collection, "not imported").exported += records.length;
    if (records.length > 0) note(context, "Collections left out", `${collection}: ${leftOutParts[collection] ?? "Not imported: unknown collection"}`);
  }
  for (const entry of (context.collections.trash ?? []).filter((trashed) => !trashableCollections.includes(String(trashed.data.coll)))) {
    counter(context, "trash", "deleted_at on its table").exported++;
    note(context, "Collections left out", `trash ${entry.id}: Not imported: deleted ${String(entry.data.coll)} record`);
  }
}

// Counts the rows in each table the import writes, for the comparison with the export.
async function countTableRows(db: Db): Promise<[string, number][]> {
  const rows: [string, number][] = [];
  for (const table of targetTables) {
    const result = await db.query(`SELECT count(*) AS total FROM ${table}`);
    rows.push([table, Number(result.rows[0].total)]);
  }
  return rows;
}

// Turns the report into the text printed at the end: counts per export part, rows per table, then each list.
function formatReport(report: ImportReport, databaseName: string, applied: boolean): string {
  const lines = [applied ? `Import saved to ${databaseName}.` : `Dry run on ${databaseName}: nothing was saved. Add --apply to save.`, ""];
  lines.push("Export part → table: in export / written");
  for (const [source, count] of report.counts) lines.push(`  ${source} → ${count.target}: ${count.exported} / ${count.written}`);
  lines.push("", "Rows in each table now:", `  ${report.tableRows.map(([table, total]) => `${table} ${total}`).join(", ")}`);
  for (const [section, entries] of report.notes) {
    lines.push("", `${section} (${[...entries.values()].reduce((sum, total) => sum + total, 0)}):`);
    for (const [line, total] of entries) lines.push(`  ${line}${total > 1 ? ` ×${total}` : ""}`);
  }
  return lines.join("\n");
}

// Runs the import from the command line: `<export.json> <emails.csv> [--apply]` against DATABASE_URL. The whole
// import is one transaction, rolled back on a dry run and committed with --apply. Prints the report.
async function runImportFromCommandLine() {
  const [exportPath, emailsPath, ...flags] = process.argv.slice(2);
  if (!exportPath || !emailsPath) throw new Error("Usage: pnpm import:legacy <export.json> <emails.csv> [--apply]");
  const databaseName = findTargetDatabase(process.env.DATABASE_URL);
  const applied = flags.includes("--apply");
  const legacyExport = JSON.parse(await readFile(exportPath, "utf8")) as LegacyExport;
  const emailsCsv = await readFile(emailsPath, "utf8");
  const pool = createPool(process.env.DATABASE_URL!);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const report = await importMarketingDesk(client, legacyExport, emailsCsv);
    await client.query(applied ? "COMMIT" : "ROLLBACK");
    console.log(formatReport(report, databaseName, applied));
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

// Runs only when started as a script (pnpm import:legacy), not when a test imports this file.
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await runImportFromCommandLine();
