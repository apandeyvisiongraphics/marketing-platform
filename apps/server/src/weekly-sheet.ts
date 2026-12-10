import type { Item } from "@platform/shared";
import type { Db } from "./db";
import { healthLabels, routineStateLabels, valueLabels } from "./item-history";
import { indiaTodaySql, isClosed, listItemsOfMember } from "./items";
import { listMembers } from "./members";
import { findMonday, findPeriodKey } from "./routine-log";

// A built weekly sheet: the file name to save it under and the HTML page.
type WeeklySheet = { fileName: string; html: string };

// The days the sheet is about: India today, the Monday of the week shown, and its five work days.
type SheetDays = { today: string; monday: string; workDays: string[] };

// One check-in entry note of the person in the week shown, with the title of its item.
type WeekNote = { date: string; title: string; note: string };

// The artifact's names of the item kinds (legacy KIND).
const kindLabels: Record<Item["kind"], string> = { routine: "Routine", task: "One-off task", project: "Project" };

// The sheet's style: the artifact's, with system fonts in place of the Google font (Q54).
const sheetStyle =
  '@page{size:letter;margin:.5in}body{font:12px/1.4 system-ui,-apple-system,"Segoe UI","Helvetica Neue",Helvetica,Arial,sans-serif;color:#0e0d0f;margin:0;padding:24px}' +
  "h1{font-size:24px;margin:4px 0 0}.k{font-size:9px;line-height:1.4;letter-spacing:.12em;text-transform:uppercase;color:#626265}" +
  ".bar{height:5px;background:linear-gradient(90deg,#8ac202,#2b9fd9);margin:0 0 14px}.tiles{display:grid;grid-template-columns:repeat(6,1fr);gap:8px;margin:14px 0}" +
  ".t{border:1px solid #d9d9d9;border-radius:10px;padding:8px}.t b{display:block;font-size:20px}.t.bad b{color:#b42318}" +
  "h2{font-size:9.5px;line-height:1.5;letter-spacing:.1em;text-transform:uppercase;color:#3f6b00;margin:18px 0 6px;border-bottom:2px solid #8ac202;padding-bottom:3px}" +
  "table{width:100%;border-collapse:collapse}td,th{text-align:left;padding:5px 6px;border-bottom:1px solid #e5e5e5;vertical-align:top}th{font-size:10px;color:#626265}" +
  "ul{margin:4px 0 0;padding-left:14px;list-style:none}li.d{text-decoration:line-through;color:#888}.n{color:#3d3d3f;font-size:11px;margin-top:2px}" +
  ".late{color:#b42318;font-weight:700}.box{border:1px solid #bbb;border-radius:8px;min-height:90px;margin-top:6px}.g{font-weight:700;margin:10px 0 2px}" +
  ".vg{font-size:12px;letter-spacing:.06em}@media print{body{padding:0}}";

// Builds a member's weekly sheet (F24, legacy ACT.sheet) as a printable HTML page, with every value escaped.
// The week is its Monday; without one it is this week, India time. Open, overdue and due-soon work is as of today;
// "Done in 7 days" and the check-ins count the week shown. Returns null when no member has this id.
export async function buildWeeklySheet(db: Db, memberId: number, week: string | undefined): Promise<WeeklySheet | null> {
  const members = await listMembers(db, true);
  const member = members.find((candidate) => candidate.id === memberId);
  if (!member) return null;
  const days = await readSheetDays(db, week);
  const items = await listItemsOfMember(db, memberId);
  const checkinDays = await countCheckinDays(db, memberId, days.workDays);
  const notes = await listWeekNotes(db, memberId, days.workDays);
  const goalTitles = await listGoalTitles(db);
  const memberNames = new Map(members.map((each) => [each.id, each.name]));
  const html = writeSheetHtml(member, items, days, checkinDays, notes, memberNames, goalTitles);
  return { fileName: `weekly-sheet-${member.name.toLowerCase()}-${days.monday}.html`, html };
}

// Reads India today and works out the Monday shown and its five work days, Monday to Friday.
async function readSheetDays(db: Db, week: string | undefined): Promise<SheetDays> {
  const result = await db.query(`SELECT ${indiaTodaySql}::text AS today`);
  const today = result.rows[0].today as string;
  const monday = week ?? findMonday(today);
  return { today, monday, workDays: [0, 1, 2, 3, 4].map((offset) => addDays(monday, offset)) };
}

// Counts the given days on which the member has a check-in.
async function countCheckinDays(db: Db, memberId: number, workDays: string[]): Promise<number> {
  const result = await db.query(
    "SELECT count(*)::int AS days FROM daily_checkins WHERE member_id = $1 AND date = ANY($2::date[])",
    [memberId, workDays],
  );
  return result.rows[0].days as number;
}

// Lists the member's check-in entry notes on the given days, oldest first, leaving out empty notes and deleted items.
async function listWeekNotes(db: Db, memberId: number, workDays: string[]): Promise<WeekNote[]> {
  const result = await db.query(
    `SELECT entry.date::text AS date, items.title, entry.note FROM checkin_entries AS entry
     JOIN items ON items.id = entry.item_id AND items.deleted_at IS NULL
     WHERE entry.member_id = $1 AND entry.date = ANY($2::date[]) AND entry.note <> ''
     ORDER BY entry.date, entry.at, entry.item_id`,
    [memberId, workDays],
  );
  return result.rows as WeekNote[];
}

// Reads the title of every goal that is not deleted, by id, so the sheet can group open work by goal.
async function listGoalTitles(db: Db): Promise<Map<number, string>> {
  const result = await db.query("SELECT id, title FROM goals WHERE deleted_at IS NULL");
  return new Map(result.rows.map((row) => [Number(row.id), row.title as string]));
}

// The member's work as the sheet groups it: open, overdue and due-soon tasks and projects as of today, the items
// done in the week shown, and the open routines.
type SheetWork = { open: Item[]; overdue: Item[]; dueSoon: Item[]; done: Item[]; routines: Item[] };

// Writes the whole sheet page from the member's items, days, check-in count and notes.
function writeSheetHtml(
  member: { name: string; fullName: string },
  items: Item[],
  days: SheetDays,
  checkinDays: number,
  notes: WeekNote[],
  memberNames: Map<number, string>,
  goalTitles: Map<number, string>,
): string {
  const work = groupSheetWork(items, days);
  const periodDay = findRoutinePeriodDay(days);
  // Writes one work row of this sheet.
  const row = (item: Item) => writeItemRow(item, days.today, memberNames);
  return (
    writeSheetHead(member, days) +
    writeTiles(work, findRoutinePercent(work.routines, periodDay), checkinDays, days.workDays.length) +
    (work.overdue.length ? `<h2>Needs attention</h2><table>${work.overdue.map(row).join("")}</table>` : "") +
    `<h2>Open work by goal</h2>${writeOpenWorkByGoal(work.open, goalTitles, row)}` +
    `<h2>Routines this period</h2><table>${writeRoutineRows(work.routines, periodDay)}</table>` +
    `<h2>Done in the last 7 days</h2>${writeDoneList(work.done, days.today)}` +
    `<h2>Check-in notes this week</h2>${writeWeekNotes(notes, days.today, memberNames)}` +
    '<h2>Discussion notes</h2><div class="box"></div><h2>Agreed next steps</h2><div class="box"></div>' +
    `<p class="k" style="margin-top:16px">Generated ${escapeHtml(formatNow())} from Marketing Desk</p></body></html>`
  );
}

// Groups the member's items into the sheet's lists (legacy openWork, overdue, routineOpen).
function groupSheetWork(items: Item[], days: SheetDays): SheetWork {
  const { today, monday } = days;
  const open = items.filter((item) => item.kind !== "routine" && !item.archived && !isClosed(item.status));
  return {
    open,
    overdue: open.filter((item) => isOverdue(item, today)),
    dueSoon: open.filter((item) => item.due !== null && item.due >= today && item.due <= addDays(today, 7)),
    done: items.filter((item) => item.status === "done" && item.doneAt !== null && isInWeek(indiaDay(item.doneAt), monday)),
    routines: items.filter((item) => item.kind === "routine" && !item.archived && item.active),
  };
}

// The day whose routine periods the sheet shows: today, kept inside the week shown (no later than its Sunday and
// no earlier than its Monday).
function findRoutinePeriodDay(days: SheetDays): string {
  const sunday = addDays(days.monday, 6);
  if (days.today > sunday) return sunday;
  if (days.today < days.monday) return days.monday;
  return days.today;
}

// Writes the page head and the sheet's heading: the title, style, brand line, week and the member's names.
function writeSheetHead(member: { name: string; fullName: string }, days: SheetDays): string {
  const week = formatDay(days.monday, days.today, true);
  const fullName = member.fullName && member.fullName !== member.name
    ? ` <span style="font-weight:400;color:#626265;font-size:15px">${escapeHtml(member.fullName)}</span>` : "";
  return (
    `<!doctype html><html><head><meta charset="utf-8"><title>Weekly sheet · ${escapeHtml(member.name)} · ${week}</title>` +
    `<style>${sheetStyle}</style></head><body><div class="bar"></div><div class="vg">VISION GRAPHICS · MARKETING DESK</div>` +
    `<div class="k" style="margin-top:10px">Weekly sheet · week of ${week}</div><h1>${escapeHtml(member.name)}${fullName}</h1>`
  );
}

// Writes the six tiles: Open, Overdue, Due in 7 days, Done in 7 days, Routines done and Check-ins.
function writeTiles(
  work: SheetWork,
  routinePercent: number | null,
  checkinDays: number,
  workDays: number,
): string {
  const overdue = work.overdue.length;
  return (
    `<div class="tiles"><div class="t"><b>${work.open.length}</b>Open</div><div class="t ${overdue ? "bad" : ""}"><b>${overdue}</b>Overdue</div>` +
    `<div class="t"><b>${work.dueSoon.length}</b>Due in 7 days</div><div class="t"><b>${work.done.length}</b>Done in 7 days</div>` +
    `<div class="t"><b>${routinePercent === null ? "—" : `${routinePercent}%`}</b>Routines done</div>` +
    `<div class="t"><b>${checkinDays}/${workDays}</b>Check-ins</div></div>`
  );
}

// Writes the open work grouped by goal title (legacy byGoal), the groups in the order the open items first name
// them, each group sorted by due date (undated last).
function writeOpenWorkByGoal(open: Item[], goalTitles: Map<number, string>, row: (item: Item) => string): string {
  if (open.length === 0) return "<p>No open projects or tasks.</p>";
  const groups = new Map<string, Item[]>();
  for (const item of open) {
    const groupName = findGoalGroupName(item.goalId, goalTitles);
    groups.set(groupName, [...(groups.get(groupName) ?? []), item]);
  }
  return [...groups]
    .map(([groupName, groupItems]) => {
      const sorted = [...groupItems].sort((first, second) => compareDue(first.due, second.due));
      return `<div class="g">${escapeHtml(groupName)}</div><table><tr><th>Item</th><th>Kind</th><th>Status</th><th>Due</th></tr>${sorted.map(row).join("")}</table>`;
    })
    .join("");
}

// The sheet group of an item's goal: the goal's title, "Ad hoc / business as usual" for ad hoc work (DECISIONS:
// legacy filed it as not linked), or "Not linked to a goal" for no goal or a deleted or unknown one.
function findGoalGroupName(goalId: Item["goalId"], goalTitles: Map<number, string>): string {
  if (goalId === "_adhoc") return "Ad hoc / business as usual";
  const title = goalId === null ? undefined : goalTitles.get(goalId);
  return title ?? "Not linked to a goal";
}

// Orders two due dates, earliest first, with no date last (legacy by('due')).
function compareDue(first: string | null, second: string | null): number {
  if (first === null) return second === null ? 0 : 1;
  if (second === null) return -1;
  return first < second ? -1 : first > second ? 1 : 0;
}

// Writes one work row: the title, the last check-in note and the sub-tasks (open first), the kind, the status with
// the light, and the due date (in red when overdue).
function writeItemRow(item: Item, today: string, memberNames: Map<number, string>): string {
  const note = item.lastCheck?.note ? `<div class="n">${escapeHtml(showMentions(item.lastCheck.note, memberNames))}</div>` : "";
  const subtasks = [...item.subtasks].sort((first, second) => Number(first.done) - Number(second.done));
  const subtaskList = subtasks.length
    ? `<ul>${subtasks.map((subtask) => `<li class="${subtask.done ? "d" : ""}">☐ ${escapeHtml(subtask.text)}${subtask.due ? ` · ${formatDay(subtask.due, today)}` : ""}</li>`).join("")}</ul>`
    : "";
  const light = item.health ? ` · ${escapeHtml(healthLabels[item.health])}` : "";
  return (
    `<tr><td><b>${escapeHtml(item.title)}</b>${note}${subtaskList}</td><td>${escapeHtml(kindLabels[item.kind])}</td>` +
    `<td>${escapeHtml(valueLabels.status[item.status])}${light}</td>` +
    `<td class="${isOverdue(item, today) ? "late" : ""}">${item.due ? formatDay(item.due, today) : "—"}</td></tr>`
  );
}

// Writes the routine rows with their state in the period that holds the given day, or "No routines.".
function writeRoutineRows(routines: Item[], periodDay: string): string {
  if (routines.length === 0) return "<tr><td>No routines.</td></tr>";
  return routines
    .map((routine) => {
      const state = findRoutineState(routine, periodDay);
      return (
        `<tr><td>${state === "done" ? "☑" : "☐"} ${escapeHtml(routine.title)}</td>` +
        `<td>${escapeHtml(valueLabels.cadence[routine.cadence ?? ""] ?? "")}</td><td>${escapeHtml(routineStateLabels[state])}</td></tr>`
      );
    })
    .join("");
}

// The share of routines done or skipped in the period that holds the given day, in whole percent, or null when
// there are none (legacy routinePct).
function findRoutinePercent(routines: Item[], periodDay: string): number | null {
  if (routines.length === 0) return null;
  const ticked = routines.filter((routine) => ["done", "skip"].includes(findRoutineState(routine, periodDay))).length;
  return Math.round((ticked / routines.length) * 100);
}

// A routine's state in the period of its cadence that holds the given day; "todo" when not ticked (legacy rState).
export function findRoutineState(routine: Item, periodDay: string): Item["log"][number]["s"] {
  const periodKey = findPeriodKey(routine.cadence ?? "daily", periodDay);
  return routine.log.find((entry) => entry.periodKey === periodKey)?.s ?? "todo";
}

// Writes the items done in the week shown, struck through with their India done day, or the empty text.
function writeDoneList(done: Item[], today: string): string {
  if (done.length === 0) return "<p>Nothing marked done this week.</p>";
  return `<ul>${done.map((item) => `<li class="d">${escapeHtml(item.title)} · ${formatDay(indiaDay(item.doneAt!), today)}</li>`).join("")}</ul>`;
}

// Writes the week's check-in notes, one line each with the day and the item, or "No general notes.".
function writeWeekNotes(notes: WeekNote[], today: string, memberNames: Map<number, string>): string {
  if (notes.length === 0) return "<p>No general notes.</p>";
  return notes
    .map((note) => `<p><b>${formatDay(note.date, today)} · ${escapeHtml(note.title)}:</b> ${escapeHtml(showMentions(note.note, memberNames))}</p>`)
    .join("");
}

// Tells whether an open task or project is past its due date (legacy overdue).
function isOverdue(item: Item, today: string): boolean {
  return item.kind !== "routine" && !item.archived && !isClosed(item.status) && item.due !== null && item.due < today;
}

// Tells whether a day falls in the week (Monday to Sunday) that starts on the given Monday.
function isInWeek(day: string, monday: string): boolean {
  return day >= monday && day <= addDays(monday, 6);
}

// Writes `@{memberId}` mentions as "@<name>", or "@someone" for an unknown member (legacy toDisplay).
export function showMentions(text: string, memberNames: Map<number, string>): string {
  return text.replace(/@\{(\d{1,9})\}/g, (_mention, id: string) => `@${memberNames.get(Number(id)) ?? "someone"}`);
}

// Escapes the characters that mean something in HTML, so a value is always shown as text.
function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// The day a number of days after a "YYYY-MM-DD" day.
function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

// The India day of a moment, as "YYYY-MM-DD".
export function indiaDay(timestamp: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(timestamp));
}

// A day as "Dec 7", with the year when asked or when it is not today's year (legacy fmtD).
export function formatDay(day: string, today: string, withYear = false): string {
  const showYear = withYear || day.slice(0, 4) !== today.slice(0, 4);
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", ...(showYear ? { year: "numeric" } : {}), timeZone: "UTC" })
    .format(new Date(`${day}T00:00:00Z`));
}

// The time now, India time, for the footer (legacy toLocaleString).
function formatNow(): string {
  return new Date().toLocaleString("en-US", { timeZone: "Asia/Kolkata" });
}
