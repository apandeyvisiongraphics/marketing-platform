import { HomeDashboardSchema, type HomeDashboard, type Item, type Member } from "@platform/shared";
import type { Db } from "./db";
import { indiaTodaySql, isClosed, listItems } from "./items";
import { listMembers } from "./members";
import { addDays } from "./project-templates";
import { findPeriodKey } from "./routine-log";

// Builds the Home dashboard (F22, slice 9 brief decision 10) as of India today, from the items, requests and team
// that are not deleted. It copies the artifact's Home (legacy L:2088-2166): archived work is left out as there, and
// DEMO records are counted as there.
export async function buildHomeDashboard(db: Db): Promise<HomeDashboard> {
  const today = await readIndiaToday(db);
  const items = await listItems(db, {});
  const members = await listMembers(db, false);
  const newRequests = await countNewRequests(db);
  return HomeDashboardSchema.parse({
    stats: countStats(items, today, newRequests),
    needsAttention: listNeedsAttention(items, today),
    milestonesNext14Days: listMilestonesNext14Days(items, today),
    workload: countWorkload(items, members, today),
  });
}

// Reads India today as "YYYY-MM-DD" (Q32).
async function readIndiaToday(db: Db): Promise<string> {
  const result = await db.query(`SELECT ${indiaTodaySql}::text AS today`);
  return result.rows[0].today as string;
}

// Counts the requests that are not deleted and still in the New stage.
async function countNewRequests(db: Db): Promise<number> {
  const result = await db.query("SELECT count(*)::int AS count FROM requests WHERE deleted_at IS NULL AND stage = 'new'");
  return result.rows[0].count as number;
}

// Tells whether an item is open: not archived, not done and not dropped (legacy isOpen).
function isOpen(item: Item): boolean {
  return !item.archived && !isClosed(item.status);
}

// Tells whether an item is open work: an open project or task (legacy openWork).
function isOpenWork(item: Item): boolean {
  return item.kind !== "routine" && isOpen(item);
}

// Tells whether open work is past its due date (legacy overdue).
function isOverdue(item: Item, today: string): boolean {
  return isOpenWork(item) && item.due !== null && item.due < today;
}

// Tells whether an item needs a daily check-in (legacy needsDaily): open work, except a task that starts later.
function needsDailyCheckin(item: Item, today: string): boolean {
  if (!isOpenWork(item)) return false;
  return !(item.kind === "task" && item.start !== null && item.start > today);
}

// Tells whether a member owns or helps on an item (legacy involves).
function involves(item: Item, memberId: number): boolean {
  return item.owner === memberId || item.helpers.includes(memberId);
}

// Counts the Home header stats (legacy VIEWR.home.head).
function countStats(items: Item[], today: string, newRequests: number): HomeDashboard["stats"] {
  const openWork = items.filter(isOpenWork);
  const weekEnd = addDays(today, 7);
  return {
    activeProjects: openWork.filter((item) => item.kind === "project").length,
    openTasks: openWork.filter((item) => item.kind === "task").length,
    dueIn7Days: openWork.filter((item) => item.due !== null && item.due >= today && item.due <= weekEnd).length,
    overdue: openWork.filter((item) => isOverdue(item, today)).length,
    routinesDonePct: findRoutinesDonePercent(items, today),
    newRequests,
    needsReview: items.filter((item) => item.status === "review" && !item.archived).length,
    checkedInToday: items.filter((item) => needsDailyCheckin(item, today) && item.lastCheck?.date === today).length,
  };
}

// The share, rounded, of open routines (not archived, not paused) whose current period is done or skipped
// (legacy routinePct). Null when there is no open routine.
function findRoutinesDonePercent(items: Item[], today: string): number | null {
  const routines = items.filter((item) => item.kind === "routine" && !item.archived && item.active);
  if (routines.length === 0) return null;
  const finished = routines.filter((routine) => {
    const periodKey = findPeriodKey(routine.cadence ?? "daily", today);
    const state = routine.log.find((entry) => entry.periodKey === periodKey)?.s;
    return state === "done" || state === "skip";
  });
  return Math.round((finished.length / routines.length) * 100);
}

// Tells why an item needs attention (legacy attentionPanel), or null when it does not. Open work with a Blocked, Late
// or At risk light comes first by its light; then overdue work counts as late; then an open project with an undone
// milestone whose date has passed counts as at risk.
function findAttentionKind(item: Item, today: string): "blocked" | "late" | "risk" | null {
  if (isOpenWork(item) && (item.health === "blocked" || item.health === "late" || item.health === "risk")) return item.health;
  if (isOverdue(item, today)) return "late";
  const passedMilestone = item.milestones.some((milestone) => !milestone.done && milestone.date !== null && milestone.date < today);
  if (item.kind === "project" && isOpen(item) && passedMilestone) return "risk";
  return null;
}

// Lists the ids of the items that need attention in the artifact's order: the items' order, with the at-risk ones
// (an At risk light or a passed milestone) moved after the blocked and late ones.
function listNeedsAttention(items: Item[], today: string): number[] {
  const rows = items.map((item) => ({ id: item.id, kind: findAttentionKind(item, today) })).filter((row) => row.kind !== null);
  const first = rows.filter((row) => row.kind !== "risk");
  const atRisk = rows.filter((row) => row.kind === "risk");
  return [...first, ...atRisk].map((row) => row.id);
}

// Lists the undone milestones of open projects dated from today to 14 days from today, both included, soonest first
// (legacy milestonesPanel); milestones on the same day keep the items' and milestones' order.
function listMilestonesNext14Days(items: Item[], today: string): HomeDashboard["milestonesNext14Days"] {
  const end = addDays(today, 14);
  const rows = items
    .filter((item) => item.kind === "project" && isOpen(item))
    .flatMap((item) =>
      item.milestones
        .filter((milestone) => !milestone.done && milestone.date !== null && milestone.date >= today && milestone.date <= end)
        .map((milestone) => ({ itemId: item.id, milestoneId: milestone.id, date: milestone.date as string })),
    );
  rows.sort((first, second) => first.date.localeCompare(second.date));
  return rows.map((row) => ({ itemId: row.itemId, milestoneId: row.milestoneId }));
}

// Counts each active member's open work, owned or helped on, and how much of it is overdue (legacy workloadPanel), in
// team order. Managers are left out (spec F21).
function countWorkload(items: Item[], members: Member[], today: string): HomeDashboard["workload"] {
  const openWork = items.filter(isOpenWork);
  return members
    .filter((member) => !member.mgr)
    .map((member) => {
      const work = openWork.filter((item) => involves(item, member.id));
      return { member: member.id, open: work.length, overdue: work.filter((item) => isOverdue(item, today)).length };
    });
}
