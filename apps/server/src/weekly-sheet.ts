import type { Item } from "@platform/shared";
import type { Db } from "./db";
import { healthLabels, routineStateLabels, valueLabels } from "./item-history";
import { indiaTodaySql, isClosed, listItems } from "./items";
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
  const items = (await listItems(db, {})).filter((item) => involvesMember(item, memberId));
  const checkinDays = await countCheckinDays(db, memberId, days.workDays);
  const notes = await listWeekNotes(db, memberId, days.workDays);
  const memberNames = new Map(members.map((each) => [each.id, each.name]));
  const html = writeSheetHtml(member, items, days, checkinDays, notes, memberNames);
  return { fileName: `weekly-sheet-${member.name.toLowerCase()}-${days.monday}.html`, html };
}

// Reads India today and works out the Monday shown and its five work days, Monday to Friday.
async function readSheetDays(db: Db, week: string | undefined): Promise<SheetDays> {
  const result = await db.query(`SELECT ${indiaTodaySql}::text AS today`);
  const today = result.rows[0].today as string;
  const monday = week ?? findMonday(today);
  return { today, monday, workDays: [0, 1, 2, 3, 4].map((offset) => addDays(monday, offset)) };
}

// Tells whether a member owns or helps on an item (legacy involves).
function involvesMember(item: Item, memberId: number): boolean {
  return item.owner === memberId || item.helpers.includes(memberId);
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

// Writes the whole sheet page from the member's items, days, check-in count and notes.
function writeSheetHtml(
  member: { name: string; fullName: string },
  items: Item[],
  days: SheetDays,
  checkinDays: number,
  notes: WeekNote[],
  memberNames: Map<number, string>,
): string {
  const { today, monday } = days;
  const open = items.filter((item) => item.kind !== "routine" && !item.archived && !isClosed(item.status));
  const overdue = open.filter((item) => isOverdue(item, today));
  const dueSoon = open.filter((item) => item.due !== null && item.due >= today && item.due <= addDays(today, 7));
  const done = items.filter((item) => item.status === "done" && item.doneAt !== null && isInWeek(indiaDay(item.doneAt), monday));
  const routines = items.filter((item) => item.kind === "routine" && !item.archived && item.active);
  const periodDay = today < addDays(monday, 6) ? today : addDays(monday, 6);
  const fullName = member.fullName && member.fullName !== member.name
    ? ` <span style="font-weight:400;color:#626265;font-size:15px">${escapeHtml(member.fullName)}</span>` : "";
  // Writes one work row of this sheet.
  const row = (item: Item) => writeItemRow(item, today, memberNames);
  return (
    `<!doctype html><html><head><meta charset="utf-8"><title>Weekly sheet · ${escapeHtml(member.name)} · ${formatDay(monday, today, true)}</title>` +
    `<style>${sheetStyle}</style></head><body><div class="bar"></div><div class="vg">VISION GRAPHICS · MARKETING DESK</div>` +
    `<div class="k" style="margin-top:10px">Weekly sheet · week of ${formatDay(monday, today, true)}</div><h1>${escapeHtml(member.name)}${fullName}</h1>` +
    writeTiles(open.length, overdue.length, dueSoon.length, done.length, findRoutinePercent(routines, periodDay), checkinDays, days.workDays.length) +
    (overdue.length ? `<h2>Needs attention</h2><table>${overdue.map(row).join("")}</table>` : "") +
    `<h2>Open work by goal</h2>${writeOpenWorkByGoal(open, row)}` +
    `<h2>Routines this period</h2><table>${writeRoutineRows(routines, periodDay)}</table>` +
    `<h2>Done in the last 7 days</h2>${writeDoneList(done, today)}` +
    `<h2>Check-in notes this week</h2>${writeWeekNotes(notes, today, memberNames)}` +
    '<h2>Discussion notes</h2><div class="box"></div><h2>Agreed next steps</h2><div class="box"></div>' +
    `<p class="k" style="margin-top:16px">Generated ${escapeHtml(formatNow())} from Marketing Desk</p></body></html>`
  );
}

// Writes the six tiles: Open, Overdue, Due in 7 days, Done in 7 days, Routines done and Check-ins.
function writeTiles(
  open: number,
  overdue: number,
  dueSoon: number,
  done: number,
  routinePercent: number | null,
  checkinDays: number,
  workDays: number,
): string {
  return (
    `<div class="tiles"><div class="t"><b>${open}</b>Open</div><div class="t ${overdue ? "bad" : ""}"><b>${overdue}</b>Overdue</div>` +
    `<div class="t"><b>${dueSoon}</b>Due in 7 days</div><div class="t"><b>${done}</b>Done in 7 days</div>` +
    `<div class="t"><b>${routinePercent === null ? "—" : `${routinePercent}%`}</b>Routines done</div>` +
    `<div class="t"><b>${checkinDays}/${workDays}</b>Check-ins</div></div>`
  );
}

// Writes the open work grouped by goal, each group sorted by due date (undated last). Goals have no table until
// slice 6, so every item is "Not linked to a goal", as legacy shows an item whose goal it cannot find.
function writeOpenWorkByGoal(open: Item[], row: (item: Item) => string): string {
  if (open.length === 0) return "<p>No open projects or tasks.</p>";
  const sorted = [...open].sort((first, second) => compareDue(first.due, second.due));
  return `<div class="g">Not linked to a goal</div><table><tr><th>Item</th><th>Kind</th><th>Status</th><th>Due</th></tr>${sorted.map(row).join("")}</table>`;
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
function findRoutineState(routine: Item, periodDay: string): Item["log"][number]["s"] {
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
function showMentions(text: string, memberNames: Map<number, string>): string {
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
function indiaDay(timestamp: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(timestamp));
}

// A day as "Dec 7", with the year when asked or when it is not today's year (legacy fmtD).
function formatDay(day: string, today: string, withYear = false): string {
  const showYear = withYear || day.slice(0, 4) !== today.slice(0, 4);
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", ...(showYear ? { year: "numeric" } : {}), timeZone: "UTC" })
    .format(new Date(`${day}T00:00:00Z`));
}

// The time now, India time, for the footer (legacy toLocaleString).
function formatNow(): string {
  return new Date().toLocaleString("en-US", { timeZone: "Asia/Kolkata" });
}
