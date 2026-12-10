import {
  ReportSchema,
  type Item,
  type Kpi,
  type ListValue,
  type Member,
  type Output,
  type Report,
  type ReportPeriod,
  type Request,
  type Settings,
} from "@platform/shared";
import { findItemProgress } from "./csv-export";
import type { Db } from "./db";
import { isClosed, listItems } from "./items";
import { listKpis, listValuesOfKpis } from "./kpis";
import { listMembers } from "./members";
import { readOutput } from "./output";
import { addDays } from "./project-templates";
import { listRequests } from "./requests";
import { findMonday } from "./routine-log";
import { readSettings } from "./settings";
import { formatDay, indiaDay, showMentions } from "./weekly-sheet";

// One section of a report and one of its cells.
type ReportSection = Report["sections"][number];
type ReportCell = ReportSection["rows"][number][number];

// The period a report covers: its kind and its first and last India day.
type ReportDays = Pick<Report, "period" | "from" | "to">;

// What the sections are built from: the period, India today, the items and requests that are not deleted or DEMO
// (items also by id), the work lists several sections share, every member (removed ones too, for names), the
// settings and the Output counts of the period by person.
type ReportContext = ReportDays & {
  today: string;
  items: Item[];
  itemsById: Map<number, Item>;
  openWork: Item[];
  doneWork: Item[];
  overdueAtPeriodEnd: Item[];
  requests: Request[];
  members: Member[];
  settings: Settings;
  output: Output;
};

// The content stages in the artifact's order and their names (legacy CSTAGE).
const contentStages = [
  ["planned", "Planned"],
  ["inprogress", "In progress"],
  ["submitted", "Submitted"],
  ["revise", "Revision required"],
  ["approved", "Approved"],
  ["published", "Published"],
] as const;

// The activity type areas in the artifact's order and their names (legacy AREAS).
const activityAreas = [
  ["content", "Content"],
  ["creative", "Creative"],
  ["website", "Website"],
  ["crm", "CRM"],
  ["seo", "SEO"],
  ["ads", "Paid ads"],
  ["other", "Other"],
] as const;

// The names of the status lights a project at risk lists (legacy CKL).
const riskLightNames: Partial<Record<NonNullable<Item["health"]>, string>> = { risk: "At risk", blocked: "Blocked", late: "Late" };

// The words of a KPI status (legacy reportData kpis).
const kpiStatusNames = { ok: "On target", risk: "Close", off: "Off target", none: "—" } as const;

// Finds the days of a report (slice 9 brief, decision 13): the week (Monday to Sunday), month or year a day falls
// in. Without a day it copies legacy rPeriod, India time: this week, or the previous week on a Monday; this month,
// or the previous month on the 1st; this year. `today` is India today ("YYYY-MM-DD").
export function findReportDays(period: ReportPeriod, date: string | undefined, today: string): ReportDays {
  if (period === "week") {
    const from = findMonday(date ?? (findMonday(today) === today ? addDays(today, -7) : today));
    return { period, from, to: addDays(from, 6) };
  }
  if (period === "month") {
    const month = date ? date.slice(0, 7) : addDays(today, today.endsWith("-01") ? -1 : 0).slice(0, 7);
    return { period, from: `${month}-01`, to: findMonthEnd(month) };
  }
  const year = (date ?? today).slice(0, 4);
  return { period, from: `${year}-01-01`, to: `${year}-12-31` };
}

// The last day of a "YYYY-MM" month.
function findMonthEnd(month: string): string {
  const nextMonth = addDays(`${month}-28`, 4).slice(0, 7);
  return addDays(`${nextMonth}-01`, -1);
}

// Builds a report (F36, legacy reportData and RSECT): every section of the period in the artifact's order, computed
// on the server (Q31) as of India today. A monthly report adds the KPIs and the two Wave 2 sections, which are not
// available yet (Q38).
export async function buildReport(db: Db, days: ReportDays, today: string): Promise<Report> {
  const context = await readReportContext(db, days, today);
  const content = listPublishedContent(context);
  const moves = listDueDateChanges(context);
  const sections = [
    buildSummarySection(context, content.length, moves.length),
    buildPipelineSection(context),
    buildPeopleSection(context),
    buildOutputSection(context),
    buildProjectsSection(context),
    buildAtRiskSection(context),
    buildIssuesSection(context),
    buildDecisionsSection(context),
    buildBrandsSection(context),
    toSection("content", "Content published", ["Content", "Brand", "Type", "Channel", "Published", "Link"], content),
    toSection("moves", "Due date changes", ["Task", "Owner", "From", "To", "Moved", "By", "Reason"], moves),
    buildRequestsSection(context),
  ];
  if (days.period === "month") {
    sections.push(
      await buildKpisSection(db, context),
      toUnavailableSection("channels", "Leads & engagement", ["Brand", "Spend", "Leads", "CPL", "Customers", "Conversion", "Engagement"]),
      toUnavailableSection("web", "Website health", ["Brand", "Checked", "Broken links", "PageSpeed mobile", "Outdated pages", "Notes"]),
    );
  }
  return ReportSchema.parse({ ...days, sections });
}

// Reads what the sections are built from. DEMO items and requests are left out, as the Output dashboard and the
// KPIs do; deleted records are never read. The work lists follow legacy reportData: `work` is the projects and tasks
// that are not archived, `done` the work done in the period (India day of doneAt), `od` the open work past its due
// date at the period's end, or today when the period has not ended.
async function readReportContext(db: Db, days: ReportDays, today: string): Promise<ReportContext> {
  const items = (await listItems(db, {})).filter((item) => !item.demo);
  const work = items.filter((item) => !item.archived && item.kind !== "routine");
  const openWork = work.filter(isOpen);
  const cutOff = days.to < today ? days.to : today;
  return {
    ...days,
    today,
    items,
    itemsById: new Map(items.map((item) => [item.id, item])),
    openWork,
    doneWork: work.filter((item) => isDoneInPeriod(item, days)),
    overdueAtPeriodEnd: openWork.filter((item) => item.due !== null && item.due < cutOff),
    requests: (await listRequests(db)).filter((request) => !request.demo),
    members: await listMembers(db, true),
    settings: await readSettings(db),
    output: await readOutput(db, { from: days.from, to: days.to, by: "person" }),
  };
}

// An available section with its columns and rows.
function toSection(id: string, title: string, columns: string[], rows: ReportCell[][]): ReportSection {
  return { id, title, available: true, columns, rows };
}

// A Wave 2 section with the artifact's columns, shown as "not available yet" (Q38).
function toUnavailableSection(id: string, title: string, columns: string[]): ReportSection {
  return { id, title, available: false, columns, rows: [] };
}

// Tells whether an India day is in the report's period; no day never is.
function isInPeriod(day: string | null, days: ReportDays): boolean {
  return day !== null && day >= days.from && day <= days.to;
}

// Tells whether an item was done in the period, by the India day of doneAt.
function isDoneInPeriod(item: Item, days: ReportDays): boolean {
  return item.status === "done" && isInPeriod(findIndiaDay(item.doneAt), days);
}

// The India day of a moment, or null when there is none.
function findIndiaDay(timestamp: string | null): string | null {
  return timestamp === null ? null : indiaDay(timestamp);
}

// Tells whether an item is open: not archived, not done and not dropped (legacy isOpen).
function isOpen(item: Item): boolean {
  return !item.archived && !isClosed(item.status);
}

// Tells whether open work is past its due date today (legacy overdue).
function isOverdue(item: Item, context: ReportContext): boolean {
  return item.kind !== "routine" && isOpen(item) && item.due !== null && item.due < context.today;
}

// Tells whether a member owns or helps on an item (legacy involves).
function involves(item: Item, memberId: number): boolean {
  return item.owner === memberId || item.helpers.includes(memberId);
}

// Tells whether an item is waiting or blocked (legacy `x.status === 'waiting' || x.blocked`).
function isBlocked(item: Item): boolean {
  return item.status === "waiting" || item.blocked;
}

// Tells whether a content piece is published: its stage is Published, or it has no stage and is done.
function isPublished(item: Item): boolean {
  return item.cstage === "published" || (item.cstage === null && item.status === "done");
}

// A member's first name, or the fallback when the member is unknown or not set (legacy mname).
function findMemberName(memberId: number | null, context: ReportContext, fallback = "No owner"): string {
  return context.members.find((member) => member.id === memberId)?.name ?? fallback;
}

// The member names by id, for @mentions.
function findMemberNames(context: ReportContext): Map<number, string> {
  return new Map(context.members.map((member) => [member.id, member.name]));
}

// The name of a list value, hidden ones too, or "" when the code is not set or not in the list (legacy Ln).
function findListName(values: ListValue[], code: string | null): string {
  return values.find((value) => value.id === code)?.name ?? "";
}

// A day as "Dec 7", with the year when it is not this year (legacy fmtD); "—" when there is none.
function formatReportDay(day: string | null, context: ReportContext): string {
  return day === null ? "—" : formatDay(day, context.today);
}

// A share in whole percent with a % sign, or "—" when there is nothing to share (legacy reports).
function formatPercent(part: number, whole: number): string {
  return whole === 0 ? "—" : `${Math.round((part / whole) * 100)}%`;
}

// The summary tiles (legacy reportData summary), one row under the tile names.
function buildSummarySection(context: ReportContext, published: number, dueDateChanges: number): ReportSection {
  const open = context.openWork;
  const columns = [
    "Completed", "Pending", "Overdue", "In review", "Revision required", "Content published", "Routines done", "Due dates moved",
  ];
  const row = [
    context.doneWork.length,
    open.length,
    context.overdueAtPeriodEnd.length,
    open.filter((item) => item.status === "review").length,
    open.filter((item) => item.status === "revise").length,
    published,
    findRoutinesDone(context),
    dueDateChanges,
  ];
  return toSection("summary", "Summary", columns, [row]);
}

// The share of the open routines' log rows whose period starts in the report's period that are done (legacy
// reportData `rn`/`rd`); a week by its Monday, a month by its 1st, a quarter by its first day, as the Output counts.
function findRoutinesDone(context: ReportContext): string {
  const routines = context.items.filter((item) => item.kind === "routine" && !item.archived && item.active);
  const entries = routines.flatMap((routine) => routine.log).filter((entry) => isInPeriod(findPeriodStart(entry.periodKey), context));
  return formatPercent(entries.filter((entry) => entry.s === "done").length, entries.length);
}

// The first day of a routine period key (legacy rKeyDate): "W<Monday>", "YYYY-MM-DD", "YYYY-MM" or "YYYY-Qn".
function findPeriodStart(periodKey: string): string {
  if (periodKey.startsWith("W")) return periodKey.slice(1);
  if (/^\d{4}-Q[1-4]$/.test(periodKey)) {
    const firstMonth = Number(periodKey.slice(6)) * 3 - 2;
    return `${periodKey.slice(0, 4)}-${String(firstMonth).padStart(2, "0")}-01`;
  }
  if (/^\d{4}-\d{2}$/.test(periodKey)) return `${periodKey}-01`;
  return periodKey;
}

// The content pipeline (legacy reportData stages): content pieces that are not archived, by stage (no stage counts
// as Published when done, else Planned), whose publish date, or else due date, is in the period. One row.
function buildPipelineSection(context: ReportContext): ReportSection {
  const content = context.items.filter(
    (item) => !item.archived && item.contentType !== null && isInPeriod(item.publishDate ?? item.due, context),
  );
  // The stage a piece counts under: its own, else Published when done, else Planned.
  const stageOf = (item: Item) => item.cstage ?? (item.status === "done" ? "published" : "planned");
  const row = contentStages.map(([stage]) => content.filter((item) => stageOf(item) === stage).length);
  return toSection("pipeline", "Content pipeline", contentStages.map(([, name]) => name), [row]);
}

// "By person" (legacy reportData people and the Output report): each active member's work done in the period,
// activities, open and overdue work (owned or helped on), on-time share and approval rate; null is "no data" (Q42).
function buildPeopleSection(context: ReportContext): ReportSection {
  const { doneWork: done, openWork: open, overdueAtPeriodEnd: overdue } = context;
  const rows = context.members
    .filter((member) => member.active)
    .map((member) => {
      const mine = done.filter((item) => involves(item, member.id));
      const withDue = mine.filter((item) => item.due !== null);
      const onTime = withDue.filter((item) => indiaDay(item.doneAt as string) <= (item.due as string)).length;
      const counted = context.output.people.find((person) => person.member === member.id);
      return [
        member.name,
        mine.length,
        counted?.activities ?? 0,
        open.filter((item) => involves(item, member.id)).length,
        overdue.filter((item) => involves(item, member.id)).length,
        formatPercent(onTime, withDue.length),
        counted?.approvalRatePct == null ? null : `${counted.approvalRatePct}%`,
      ];
    });
  return toSection("people", "By person", ["Person", "Completed", "Activities", "Pending", "Overdue", "On time", "Approval rate"], rows);
}

// "Output by activity type" (legacy outRep and outMatrix by person): one row per activity type with counted work, an
// area subtotal after each area, "No activity type" for unknown or missing types, and the total; one column per
// person of the Output people table, "No owner" when some work has none, and the total. No rows when nothing counted.
function buildOutputSection(context: ReportContext): ReportSection {
  const { rows: counts, people } = context.output;
  const keys = [...people.map((person) => String(person.member)), ...(counts.some((count) => count.key === "none") ? ["none"] : [])];
  const keyNames = keys.map((key) => (key === "none" ? "No owner" : findMemberName(Number(key), context)));
  const columns = ["Area", "Activity type", ...keyNames, "Total"];
  if (counts.length === 0) return toSection("output", "Output by activity type", columns, []);
  // One row: the area and title, the sum of the included counts per column, and their total.
  const sumRow = (area: string, title: string, included: Output["rows"]) => {
    const perKey = keys.map((key) => included.filter((count) => count.key === key).reduce((sum, count) => sum + count.count, 0));
    return [area, title, ...perKey, perKey.reduce((sum, value) => sum + value, 0)];
  };
  const types = context.settings.activityTypes;
  const rows: ReportCell[][] = [];
  for (const [area, areaName] of activityAreas) {
    const areaTypes = types.filter((type) => findArea(type) === area);
    const typeRows = areaTypes
      .map((type) => sumRow(areaName, type.name, counts.filter((count) => count.actType === type.id)))
      .filter((row) => row[row.length - 1] !== 0);
    if (typeRows.length === 0) continue;
    const areaCodes = areaTypes.map((type) => type.id);
    rows.push(...typeRows, sumRow(areaName, "Subtotal", counts.filter((count) => areaCodes.includes(count.actType))));
  }
  const untagged = counts.filter((count) => !types.some((type) => type.id === count.actType));
  if (untagged.length > 0) rows.push(sumRow("Not tagged", "No activity type", untagged));
  rows.push(sumRow("All areas", "Total", counts));
  return toSection("output", "Output by activity type", columns, rows);
}

// The area of an activity type, "other" when it has none or an unknown one (legacy areaOf).
function findArea(type: ListValue): string {
  return activityAreas.some(([area]) => area === type.area) ? (type.area as string) : "other";
}

// "Projects in progress" (legacy reportData projects): open projects with owner, progress, next undone dated
// milestone and due date.
function buildProjectsSection(context: ReportContext): ReportSection {
  const rows = listOpenProjects(context).map((project) => {
    const next = project.milestones.find((milestone) => !milestone.done && milestone.date !== null);
    return [
      project.title,
      findMemberName(project.owner, context),
      `${findItemProgress(project) ?? 0}%`,
      next ? `${next.name} · ${formatReportDay(next.date, context)}` : "—",
      formatReportDay(project.due, context),
    ];
  });
  return toSection("projects", "Projects in progress", ["Project", "Owner", "Progress", "Next milestone", "Due"], rows);
}

// The open projects that are not archived, in the items' order.
function listOpenProjects(context: ReportContext): Item[] {
  return context.items.filter((item) => item.kind === "project" && isOpen(item));
}

// "Projects at risk" (legacy atRiskProjects): open projects with a reason: an At risk, Blocked or Late light, past
// due, a passed milestone, waiting on late work, or Waiting.
function buildAtRiskSection(context: ReportContext): ReportSection {
  const rows = listOpenProjects(context)
    .map((project) => ({ project, reasons: listRiskReasons(project, context) }))
    .filter((row) => row.reasons.length > 0)
    .map(({ project, reasons }) => [
      project.title,
      findMemberName(project.owner, context),
      reasons.join("; "),
      formatReportDay(project.due, context),
    ]);
  return toSection("atrisk", "Projects at risk", ["Project", "Owner", "Why", "Due"], rows);
}

// Why an open project is at risk, in the artifact's order; none when it is not.
function listRiskReasons(project: Item, context: ReportContext): string[] {
  const reasons: string[] = [];
  const lightName = project.health === null ? undefined : riskLightNames[project.health];
  if (lightName) reasons.push(lightName);
  if (isOverdue(project, context)) reasons.push(`Past due ${formatReportDay(project.due, context)}`);
  const passed = project.milestones.find((milestone) => !milestone.done && milestone.date !== null && milestone.date < context.today);
  if (passed) reasons.push(`Milestone passed: ${passed.name}`);
  if (listLateDependencies(project, context).length > 0) reasons.push("Waiting on late work");
  if (project.status === "waiting") reasons.push("Blocked");
  return reasons;
}

// The open items an item waits on that are overdue or due after it (legacy depRisk).
function listLateDependencies(item: Item, context: ReportContext): Item[] {
  return item.dependsOn
    .map((id) => context.itemsById.get(id))
    .filter((other): other is Item => other !== undefined)
    .filter((other) => isOpen(other) && (isOverdue(other, context) || (item.due !== null && other.due !== null && other.due > item.due)));
}

// The open projects and tasks that are waiting or blocked (legacy blockedItems).
function listBlockedWork(context: ReportContext): Item[] {
  return context.openWork.filter(isBlocked);
}

// Why a blocker is escalated (legacy escInfo): its fix date passed, or it has been blocked longer than
// reminders.escDays; "" when it is not.
function describeEscalation(item: Item, context: ReportContext): string {
  if (item.blockEta !== null && item.blockEta < context.today) return `Fix date passed (${formatReportDay(item.blockEta, context)})`;
  const blockedMilliseconds = item.blockedSince === null ? 0 : Date.now() - Date.parse(item.blockedSince);
  const dayMilliseconds = 24 * 60 * 60 * 1000;
  if (blockedMilliseconds > context.settings.reminders.escDays * dayMilliseconds) {
    return `Blocked ${Math.floor(blockedMilliseconds / dayMilliseconds)} days`;
  }
  return "";
}

// "Issues and dependencies" (legacy reportData issues): blocked work with its blocker, who can clear it, fix date and
// escalation, then open work that is not blocked but waits on late work.
function buildIssuesSection(context: ReportContext): ReportSection {
  const names = findMemberNames(context);
  const blockedRows = listBlockedWork(context).map((item) => [
    item.title,
    findMemberName(item.owner, context),
    showMentions(item.blockNote || item.lastCheck?.blocker || "", names),
    item.blockWho === null ? item.blockDept || "—" : findMemberName(item.blockWho, context),
    formatReportDay(item.blockEta, context),
    describeEscalation(item, context),
  ]);
  const waitingRows = context.items
    .filter((item) => isOpen(item) && !isBlocked(item))
    .map((item) => ({ item, late: listLateDependencies(item, context) }))
    .filter((row) => row.late.length > 0)
    .map(({ item, late }) => [
      item.title,
      findMemberName(item.owner, context),
      `Waiting on: ${late.map((other) => other.title).join(", ")}`,
      late.map((other) => findMemberName(other.owner, context)).join(", "),
      "—",
      "",
    ]);
  const columns = ["Work", "Owner", "Issue", "Who can clear it", "Fix date", "Escalated"];
  return toSection("issues", "Issues and dependencies", columns, [...blockedRows, ...waitingRows]);
}

// "Decisions needed from Amit" (legacy reportData decisions): work in review, date change requests, escalated
// blockers and requests new for more than 3 days.
function buildDecisionsSection(context: ReportContext): ReportSection {
  const names = findMemberNames(context);
  // The India day of a moment as the report shows it, "—" when there is none.
  const day = (timestamp: string | null) => formatReportDay(findIndiaDay(timestamp), context);
  const reviewRows = context.items
    .filter((item) => !item.archived && item.status === "review")
    .map((item) => [
      "Approve or send back",
      item.title,
      findMemberName(item.reviewBy ?? item.owner, context),
      day(item.reviewAt),
      showMentions(item.reviewAsk, names),
    ]);
  const dateRows = context.items
    .filter((item) => isOpen(item) && item.dueReq !== null)
    .map((item) => {
      const request = item.dueReq as NonNullable<Item["dueReq"]>;
      const detail = `${formatReportDay(request.from, context)} to ${formatReportDay(request.to, context)}: ${request.reason}`;
      return [`${request.label ?? "Due date"} change`, item.title, findMemberName(request.by, context), day(request.at), detail];
    });
  const escalationRows = listBlockedWork(context)
    .map((item) => ({ item, why: describeEscalation(item, context) }))
    .filter((row) => row.why !== "")
    .map(({ item, why }) => [
      "Clear an escalated blocker",
      item.title,
      findMemberName(item.owner, context),
      day(item.blockedSince),
      why + (item.blockNote ? `: ${showMentions(item.blockNote, names)}` : ""),
    ]);
  const threeDaysAgo = Date.now() - 3 * 24 * 60 * 60 * 1000;
  const requestRows = context.requests
    .filter((request) => request.stage === "new" && Date.parse(request.createdAt) < threeDaysAgo)
    .map((request) => [
      "Accept or decline a request",
      `REQ-${String(request.num).padStart(4, "0")} ${request.title}`,
      request.requester || "Sales",
      day(request.createdAt),
      "New for more than 3 days",
    ]);
  const columns = ["Decision", "Item", "Raised by", "Since", "Detail"];
  return toSection("decisions", "Decisions needed from Amit", columns, [...reviewRows, ...dateRows, ...escalationRows, ...requestRows]);
}

// "Brand summary" (legacy brandRows): per brand that is not hidden, open and overdue work, work done and content
// published in the period. Leads, CPL, conversion and the website check come with Wave 2 (Q38), so they are null.
function buildBrandsSection(context: ReportContext): ReportSection {
  const counts = countByBrand(context);
  const rows = context.settings.brands
    .filter((brand) => !brand.hidden)
    .map((brand) => [brand.name, ...(counts.get(brand.id) ?? [0, 0, 0, 0]), null, null, null, null]);
  const columns = ["Brand", "Open", "Overdue", "Completed", "Published", "Leads", "CPL", "Conversion", "Website check"];
  return toSection("brands", "Brand summary", columns, rows);
}

// Counts, per brand code in one pass over the items that are not archived, the Brand summary numbers: open work,
// overdue work (today), work done in the period, and content published in the period by its published-on day, else
// publish date, else done day.
function countByBrand(context: ReportContext): Map<string, [number, number, number, number]> {
  const counts = new Map<string, [number, number, number, number]>();
  for (const item of context.items) {
    if (item.archived || item.brand === null) continue;
    const [open, overdue, completed, published] = counts.get(item.brand) ?? [0, 0, 0, 0];
    const isWork = item.kind !== "routine";
    const publishedDay = item.publishedOn ?? item.publishDate ?? findIndiaDay(item.doneAt);
    counts.set(item.brand, [
      open + (isWork && isOpen(item) ? 1 : 0),
      overdue + (isOverdue(item, context) ? 1 : 0),
      completed + (isWork && isDoneInPeriod(item, context) ? 1 : 0),
      published + (item.contentType !== null && isPublished(item) && isInPeriod(publishedDay, context) ? 1 : 0),
    ]);
  }
  return counts;
}

// The rows of "Content published" (legacy reportData content): content pieces that are not archived, published,
// whose publish date, or else done day, is in the period.
function listPublishedContent(context: ReportContext): ReportCell[][] {
  return context.items
    .filter((item) => !item.archived && item.contentType !== null && isPublished(item))
    .map((item) => ({ item, day: item.publishDate ?? findIndiaDay(item.doneAt) }))
    .filter((row) => isInPeriod(row.day, context))
    .map(({ item, day }) => [
      item.title,
      findListName(context.settings.brands, item.brand),
      findListName(context.settings.contentTypes, item.contentType),
      findListName(context.settings.channels, item.channel),
      formatReportDay(day, context),
      item.publishedUrl ?? "",
    ]);
}

// The rows of "Due date changes" (legacy reportData moves): every date move of an item made in the period.
function listDueDateChanges(context: ReportContext): ReportCell[][] {
  return context.items.flatMap((item) =>
    item.dueHist
      .filter((change) => isInPeriod(indiaDay(change.at), context))
      .map((change) => [
        item.title,
        findMemberName(item.owner, context),
        formatReportDay(change.from, context),
        formatReportDay(change.to, context),
        change.to < change.from ? "Earlier" : "Later",
        findMemberName(change.by, context, "someone"),
        change.reason,
      ]),
  );
}

// "Sales requests by salesperson" (legacy reportData requests): requests made in the period per salesperson (else the
// requester, else "Not set"), with how many went into work and how many are done.
function buildRequestsSection(context: ReportContext): ReportSection {
  const counts = new Map<string, [number, number, number]>();
  for (const request of context.requests.filter((request) => isInPeriod(indiaDay(request.createdAt), context))) {
    const salesperson = context.settings.salespeople.find((value) => value.id === request.salesperson);
    const key = (salesperson ? salesperson.name : request.requester || "Not set") || "Not set";
    const [requests, inWork, done] = counts.get(key) ?? [0, 0, 0];
    const isInWork = request.stage === "converted" || request.convertedTo !== null;
    counts.set(key, [requests + 1, inWork + (isInWork ? 1 : 0), done + (request.stage === "done" ? 1 : 0)]);
  }
  const rows = [...counts].map(([key, numbers]) => [key, ...numbers]);
  return toSection("requests", "Sales requests by salesperson", ["Salesperson", "Requests", "In work", "Done"], rows);
}

// "KPIs (company, brand, employee)" (legacy reportData kpis, monthly only): each KPI that is not archived or DEMO
// with its level, target, the month's value (typed or automatic) and status.
async function buildKpisSection(db: Db, context: ReportContext): Promise<ReportSection> {
  const month = context.from.slice(0, 7);
  const kpis = await listKpis(db);
  const values = await listValuesOfKpis(db, kpis, month, month);
  const rows = kpis
    .filter((kpi) => !kpi.archived && !kpi.demo)
    .map((kpi) => {
      const value = values.find((entry) => entry.kpiId === kpi.id)?.v ?? null;
      return [
        describeKpiLevel(kpi, context),
        kpi.name,
        formatKpiNumber(kpi.target, kpi.unit),
        formatKpiNumber(value, kpi.unit),
        kpiStatusNames[findKpiStatus(kpi, value)],
      ];
    });
  return toSection("kpis", "KPIs (company, brand, employee)", ["Level", "KPI", "Target", "Actual", "Status"], rows);
}

// A KPI's level as the report shows it: "Company", "Brand · <brand>" or "Employee · <name>".
function describeKpiLevel(kpi: Kpi, context: ReportContext): string {
  if (kpi.level === "brand") return `Brand · ${findListName(context.settings.brands, kpi.brand)}`;
  if (kpi.level === "employee") return `Employee · ${findMemberName(kpi.member, context)}`;
  return "Company";
}

// Shows a KPI number in its unit like legacy fmtN and the web's kpiNumbers.ts: "$1.2K", "45.0%", "2.5x", "3.1 d",
// "4.2", "12,345" or "12.3K"; no value is "—".
function formatKpiNumber(value: number | null, unit: Kpi["unit"]): string {
  if (value === null) return "—";
  if (unit === "$") {
    if (Math.abs(value) >= 1e6) return `$${(value / 1e6).toFixed(1)}M`;
    if (Math.abs(value) >= 1000) {
      return `$${(value / 1000).toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}K`;
    }
    return `$${value.toFixed(1)}`;
  }
  if (unit === "%") return `${value.toFixed(1)}%`;
  if (unit === "x") return `${value.toFixed(1)}x`;
  if (unit === "d") return `${value.toFixed(1)} d`;
  if (unit === "dec") return value.toFixed(1);
  return Math.abs(value) >= 10000 ? `${(value / 1000).toFixed(1)}K` : Math.round(value).toLocaleString("en-US");
}

// A value's status like legacy kStatus and the web's findKpiStatus (brief decision 3). Higher is better: ok at the
// target, risk from 80% of it, else off. Lower is better: ok at or under it, risk up to 120% of it, else off. No value
// or no target has no status.
function findKpiStatus(kpi: Kpi, value: number | null): keyof typeof kpiStatusNames {
  const target = kpi.target;
  if (value === null || target === null) return "none";
  if (kpi.dir === "down") return value <= target ? "ok" : value <= target * 1.2 ? "risk" : "off";
  return value >= target ? "ok" : value >= target * 0.8 ? "risk" : "off";
}
