import type { DataExport } from "@platform/shared";
import { listAllCheckins } from "./checkins";
import { listAllComments } from "./comments";
import type { Db } from "./db";
import { listGoals } from "./goals";
import { listItems } from "./items";
import { listKpis } from "./kpis";
import { listMembers } from "./members";
import { listNotifications } from "./notifications";
import { listRequests } from "./requests";
import { readSettings } from "./settings";
import { listUpdates } from "./team-updates";
import { listTrash } from "./trash";
import { indiaDay } from "./weekly-sheet";

// The JSON download and the name it is saved under.
type DataExportFile = { fileName: string; data: DataExport };

// The fields every item, goal and request carries (legacy: createdAt, createdBy, updatedAt, updatedBy).
const auditFields = {
  createdAt: "ISO 8601 time",
  createdBy: "member id (null for imported or server-made records)",
  updatedAt: "ISO 8601 time",
  updatedBy: "member id",
};

// The data dictionary of the export (legacy DICT, L:3200-3212 with its later additions), written for our field
// names and shapes: maps are lists, times are ISO 8601 and "not set" is null. Only the exported collections.
const dictionary: DataExport["dictionary"] = {
  settings: {
    desc: "Settings: lists (brands, workTypes, requestTypes, contentTypes, channels, salespeople, activityTypes, each {id, name, color, domain, area, hidden}), templates, quarters, checkin, reminders, perms = {permission: {ops, member}}, jobs (server job run times, India time).",
    fields: {},
  },
  members: {
    desc: "Team members, removed ones too. First name is shown everywhere. userId links a person to their login account.",
    fields: {
      id: "member id",
      name: "first name",
      fullName: "full name",
      email: "work email used to sign in, null when not set",
      role: "admin | ops | member",
      color: "avatar colour",
      active: "false = removed from team",
      mgr: "true = manager: sees and manages all work, has no work of their own (left out of workload, team tabs and per-person counts)",
      order: "sort order",
      userId: "login account id, null when unlinked",
      linkedAt: "ISO 8601 time the login was linked",
      linkedBy: '"email" or "name": how the login was matched to the member',
    },
  },
  goals: {
    desc: "Marketing goals, one quarter each (Kanban columns).",
    fields: {
      id: "goal id",
      title: "goal",
      quarter: "YYYY-Qn",
      gstatus: "not | on | risk | off | done",
      owner: "member id",
      brand: "brand id",
      stratId: "strategy id",
      desc: "text with @{memberId} mentions",
      metric: "optional measure {name, unit: # | $ | % | dec, dir: up | down, base, target, current}; progress = base→target",
      kpiIds: "linked KPI ids",
      order: "sort",
      archived: "bool",
      demo: "bool, DEMO / placeholder",
      commentCount: "number of comments",
      ...auditFields,
    },
  },
  items: {
    desc: "All work. kind = routine (repeats), task (one-off) or project (one-time, with milestones). Every item should link to a goal.",
    fields: {
      id: "item id",
      kind: "routine | task | project",
      title: "",
      status: "todo (Assigned) | doing | waiting (Waiting / blocked) | review (Submitted) | revise | done (Approved & closed) | dropped",
      health: "on | risk | blocked | late (status light from daily check-in), null when not set",
      priority: "urgent | high | medium | low",
      owner: "member id",
      helpers: "member ids",
      type: "work type id",
      brand: "brand id",
      goalId: 'goal id, or "_adhoc" for ad hoc / business as usual (required)',
      initId: "initiative id",
      cadence: "daily | weekly | monthly | quarterly (routines)",
      when: "free text, when a routine is done",
      log: "list of {periodKey, s: todo|doing|done|skip, by, at}; periodKey = YYYY-MM-DD | WYYYY-MM-DD (Monday) | YYYY-MM | YYYY-Qn",
      active: "routine paused when false",
      start: "YYYY-MM-DD",
      due: "YYYY-MM-DD",
      dueOrig: "first due date",
      dueHist: "list of {id, field, from, to, by, approvedBy, at, reason}",
      dueReq: "{field, label, from, to, reason, by, at} pending date-change request",
      estHours: "number",
      desc: "text with @{memberId} mentions",
      deliverables: "text, one per line",
      contentType: "content type id (counts toward content KPIs when done)",
      channel: "channel id",
      publishDate: "YYYY-MM-DD",
      cstage: "planned | inprogress | submitted | revise | approved | published (content pieces)",
      publishedUrl: "live link",
      publishedOn: "YYYY-MM-DD actual publish date",
      milestones: "list of {id, name, date, off, done, doneAt, order}",
      subtasks: "list of {id, text, done, doneAt, owner, due, order}",
      requestId: "pipeline request id",
      template: "project template id",
      actType: "activity type id (settings.activityTypes; required) - counted on the Output dashboard",
      qty: "quantity, whole number >= 1 (batch work counts as this many; routines: per tick)",
      reviewAsk: "text",
      reviewNote: "text",
      reviewAt: "submitted, ISO 8601 time",
      reviewBy: "member id",
      approvedAt: "ISO 8601 time (approval = closure)",
      approvedBy: "member id",
      doneAt: "ISO 8601 time",
      blocked: "bool",
      blockedSince: "ISO 8601 time",
      blockNote: "text",
      blockWho: "member id who can clear it",
      blockDept: "department or outside party",
      blockEta: "YYYY-MM-DD expected fix",
      escalatedAt: "ISO 8601 time",
      dependsOn: "item ids",
      attachmentCount: "number of links and files",
      commentCount: "number of comments",
      lastCheck: "{date, h, note, blocker, by, at} latest check-in entry",
      streak: "work days in a row with a check-in",
      archived: "bool",
      demo: "bool, DEMO / placeholder",
      source: "manual | pipeline | starter | email | teams | vector",
      order: "sort",
      ...auditFields,
    },
  },
  requests: {
    desc: "Pipeline: marketing work requests from sales. Later created by the Vector sales app (source = vector, externalRef = Vector id).",
    fields: {
      id: "request id",
      num: "request number, shown as REQ-0001",
      title: "",
      reqType: "request type id",
      stage: "new | review | accepted | hold | converted | done (Delivered) | declined",
      brand: "brand id",
      priority: "urgent | high | medium | low",
      salesperson: "salesperson id",
      requester: "sales rep name (Vector: user id)",
      account: "customer",
      neededBy: "YYYY-MM-DD",
      assignee: "member id",
      goalId: 'goal id, or "_adhoc"',
      purpose: "text",
      details: "text",
      brief: "AI or team creative brief",
      convertedTo: "id of the item it was converted to",
      source: "manual | vector",
      externalRef: "id in Vector",
      deliverableUrl: "final file or live page",
      completedAt: "ISO 8601 time",
      completedOn: "YYYY-MM-DD",
      order: "sort",
      demo: "bool, DEMO / placeholder",
      attachmentCount: "number of links and files",
      commentCount: "number of comments",
      ...auditFields,
    },
  },
  comments: {
    desc: "Discussion on any record.",
    fields: {
      id: "comment id",
      ref: "{type: items | goals | requests, id}",
      by: "member id",
      text: "text with @{memberId}",
      mentions: "member ids",
      kind: "comment | checkin | ai",
      h: "check-in light on kind checkin, else null",
      at: "ISO 8601 time",
    },
  },
  notifs: {
    desc: "In-app notifications (inbox) of the person who exported. Other people's inboxes are private.",
    fields: {
      id: "notification id",
      to: "member id",
      from: "member id, null when a server job sent it",
      kind: "mention | assigned | comment | review | request",
      ref: "{type: items | goals | requests | updates, id}",
      text: "",
      read: "bool",
      at: "ISO 8601 time",
    },
  },
  checkins: {
    desc: "Daily check-in, one per person per day (India date).",
    fields: {
      date: "YYYY-MM-DD",
      member: "member id",
      by: "who submitted",
      at: "ISO 8601 time",
      entries: "list of {itemId, h: on|risk|blocked|late, note, blocker, kind: task|project, at}",
    },
  },
  updates: {
    desc: "Key updates on Home.",
    fields: { id: "update id", text: "text with @{memberId}", by: "member id", pinned: "bool", at: "ISO 8601 time" },
  },
  kpis: {
    desc: "KPI definitions (the KPIs page). Monthly values are in kpis.csv; automatic KPIs are calculated from Marketing Desk.",
    fields: {
      id: "KPI id",
      name: "",
      group: "Google Ads | Leads & pipeline | Website & SEO | Local & reviews | Social & video | Email | Team delivery (imported KPIs may have another group)",
      unit: "# (count) | $ (dollars) | % (percent) | dec (score, 1 decimal) | x (multiple) | d (days)",
      target: "monthly target, null when not set",
      dir: "up (higher is better) | down (lower is better)",
      source: "where the number comes from, e.g. Google Ads, GA4, Semrush",
      headline: "bool, shown as a tile at the top",
      level: "company | brand | employee",
      brand: "brand id (brand level)",
      member: "member id (employee level)",
      auto: "ontime | turnaround | checkin | routines | published | requests: calculated from Marketing Desk; null = values typed by hand",
      freq: "monthly",
      archived: "bool",
      demo: "bool, DEMO / placeholder",
      order: "sort",
    },
  },
  trash: {
    desc: "Records deleted in the last 30 days. They can be restored until then.",
    fields: { type: "collection of the record", id: "record id", title: "", at: "ISO 8601 time it was deleted", by: "member id" },
  },
};

// Builds the "Download everything (JSON)" file (F46, slice 8 brief decision 10) for a member: the settings, the data
// dictionary and every collection without deleted records, only the member's own notifications. The file is named by
// the India day of the export.
export async function buildDataExport(db: Db, memberId: number): Promise<DataExportFile> {
  const exportedAt = new Date().toISOString();
  const data: DataExport = {
    app: "Marketing Desk",
    schemaVersion: 1,
    exportedAt,
    exportedBy: memberId,
    timezone: "Asia/Kolkata",
    settings: await readSettings(db),
    dictionary,
    collections: {
      members: await listMembers(db, true),
      goals: await listGoals(db),
      items: await listItems(db, {}),
      requests: await listRequests(db),
      comments: await listAllComments(db),
      notifs: await listNotifications(db, memberId, {}),
      checkins: await listAllCheckins(db),
      updates: await listUpdates(db),
      kpis: await listKpis(db),
      trash: await listTrash(db),
    },
  };
  return { fileName: `marketing-desk-${indiaDay(exportedAt)}.json`, data };
}
