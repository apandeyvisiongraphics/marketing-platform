import type pg from "pg";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app";
import { createTestStorage } from "./test-storage";
import { createPool, type Db, type DbWithTransactions } from "../src/db";
import { defaultAppSettings } from "../src/defaults";

// The file storage of the app under test: a new empty temporary folder. These tests upload no files.
const testStorage = createTestStorage();

// These tests need the local PostgreSQL with the migrations applied (`pnpm migrate`), like items.test.ts.
// Each test runs in a transaction that is rolled back, so the local data is not changed.
const pool = createPool(process.env.DATABASE_URL ?? "postgres://app:app@localhost:5432/marketing");
let client: pg.PoolClient;
let db: DbWithTransactions;

// The team of every test, by role; filled with their new ids in beforeEach.
const team = { admin: { user: 0, member: 0 }, ops: { user: 0, member: 0 }, member: { user: 0, member: 0 } };
let otherMember = { user: 0, member: 0 };

// A valid create body: an Ad hoc one-off task with an activity type and a due date.
const taskBody = { kind: "task", title: "Write the case study", goalId: "_adhoc", actType: "c_case", due: "2026-12-20" };

// The refusal toast for approving or sending back without `approve` (legacy `denied`).
const approveRefusal = "Only Priyanka or Amit can approve, close, reopen or send back work. Use Submit for review.";

// Runs the app's transactions as savepoints inside the test's own transaction,
// so BEGIN, COMMIT and ROLLBACK still work and the test can throw everything away at the end.
function wrapForTransactions(connection: pg.PoolClient): DbWithTransactions {
  const savepoints: Record<string, string> = {
    BEGIN: "SAVEPOINT app_transaction",
    COMMIT: "RELEASE SAVEPOINT app_transaction",
    ROLLBACK: "ROLLBACK TO SAVEPOINT app_transaction",
  };
  // Sends each statement to the test's connection, turning BEGIN, COMMIT and ROLLBACK into their savepoint form.
  const query: Db["query"] = (sql, values) => connection.query(savepoints[sql] ?? sql, values);
  return { query, connect: async () => ({ query, release: () => {} }) };
}

// Wraps the test database so every notification insert inside a transaction fails,
// as if the database broke part way through a write.
function failNotificationInserts(database: DbWithTransactions): DbWithTransactions {
  return {
    query: database.query,
    connect: async () => {
      const connection = await database.connect();
      // Refuses notification inserts and passes every other statement on.
      const query: Db["query"] = (sql, values) =>
        sql.startsWith("INSERT INTO notifications") ? Promise.reject(new Error("Notifications are down.")) : connection.query(sql, values);
      return { query, release: connection.release };
    },
  };
}

// Wraps the test database so writing a request's "delivered" history line inside a transaction fails,
// the last step of moving a linked request to Delivered.
function failDeliveredHistory(database: DbWithTransactions): DbWithTransactions {
  return {
    query: database.query,
    connect: async () => {
      const connection = await database.connect();
      // Refuses the "delivered" history insert and passes every other statement on.
      const query: Db["query"] = (sql, values) =>
        sql.startsWith("INSERT INTO record_history") && values?.includes("delivered")
          ? Promise.reject(new Error("History is down."))
          : connection.query(sql, values);
      return { query, release: connection.release };
    },
  };
}

// Adds a login and a team member with the same email and returns both ids.
async function addPerson(name: string, role: string, active = true) {
  const email = `${name.toLowerCase()}@review.test`;
  const user = await client.query("INSERT INTO users (name, email) VALUES ($1, $2) RETURNING id", [name, email]);
  const member = await client.query(
    "INSERT INTO team_members (name, email, role, active, user_id) VALUES ($1, $2, $3, $4, $5) RETURNING id",
    [name, email, role, active, user.rows[0].id],
  );
  return { user: Number(user.rows[0].id), member: Number(member.rows[0].id) };
}

// Sends one request as the given login to a fresh app on the given database (the test database by default).
function requestAs(userId: number, method: "GET" | "POST", url: string, payload?: object, database = db) {
  return buildApp({ db: database, devAuth: true, storage: testStorage }).inject({ method, url, payload, headers: { "x-dev-user-id": String(userId) } });
}

// Creates an item as the given login and returns its id.
async function createItemAs(userId: number, body: object = { ...taskBody, owner: team.member.member }): Promise<number> {
  const response = await requestAs(userId, "POST", "/api/items", body);
  expect(response.statusCode).toBe(201);
  return response.json().id;
}

// Creates the member's own task and submits it for review as the member; returns its id.
async function createSubmittedItem(body: object = { ...taskBody, owner: team.member.member }): Promise<number> {
  const id = await createItemAs(team.member.user, body);
  const response = await requestAs(team.member.user, "POST", `/api/items/${id}/submit-review`, { ask: "Check the figures" });
  expect(response.statusCode).toBe(200);
  return id;
}

// Adds a pipeline request, converts it into the member's own task and submits that for review as the member;
// returns the request and item ids.
async function createSubmittedRequestWork() {
  const created = await requestAs(team.member.user, "POST", "/api/requests", { title: "Brochure for Acme", priority: "medium" });
  const requestId: number = created.json().id;
  const convertBody = { kind: "task", goalId: "_adhoc", actType: "c_case", owner: team.member.member };
  const converted = await requestAs(team.member.user, "POST", `/api/requests/${requestId}/convert`, convertBody);
  expect(converted.statusCode).toBe(200);
  const itemId: number = converted.json().item.id;
  expect((await requestAs(team.member.user, "POST", `/api/items/${itemId}/submit-review`, {})).statusCode).toBe(200);
  return { requestId, itemId };
}

// Reads the "delivered" history lines of a request.
async function readDeliveredHistory(requestId: number) {
  const result = await client.query(
    `SELECT "by", field, old_value, new_value FROM record_history
     WHERE record_type = 'requests' AND record_id = $1 AND action = 'delivered'`,
    [requestId],
  );
  return result.rows;
}

// Reads the item as the API returns it.
async function readItem(id: number) {
  return (await requestAs(team.admin.user, "GET", `/api/items/${id}`)).json();
}

// The notifications about an item sent to this test's team, ignoring the other admins and ops in the local database,
// sorted by recipient.
async function readNotificationsToTeam(itemId: number) {
  const teamIds = [team.admin.member, team.ops.member, team.member.member, otherMember.member];
  const result = await client.query(
    "SELECT to_member, from_member, kind, text FROM notifications WHERE ref_type = 'items' AND ref_id = $1 ORDER BY id",
    [itemId],
  );
  return result.rows.filter((row) => teamIds.includes(row.to_member)).sort((first, second) => first.to_member - second.to_member);
}

// Counts the history lines written about an item.
async function countHistory(itemId: number): Promise<number> {
  const result = await client.query("SELECT count(*)::int AS total FROM record_history WHERE record_type = 'items' AND record_id = $1", [
    itemId,
  ]);
  return result.rows[0].total;
}

// Opens the test transaction and adds the default permissions, the list values used here and the team.
beforeEach(async () => {
  client = await pool.connect();
  await client.query("BEGIN");
  db = wrapForTransactions(client);
  await client.query(
    "INSERT INTO app_settings (key, value) VALUES ('perms', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value",
    [JSON.stringify(defaultAppSettings.perms)],
  );
  await client.query(
    `INSERT INTO list_values (list, code, name) VALUES ('activityTypes', 'c_case', 'Case study'), ('contentTypes', 'blog', 'Blog')
     ON CONFLICT (list, code) DO NOTHING`,
  );
  team.admin = await addPerson("Reviewadmin", "admin");
  team.ops = await addPerson("Reviewops", "ops");
  team.member = await addPerson("Reviewmember", "member");
  otherMember = await addPerson("Reviewother", "member");
});

// Throws away everything the test wrote.
afterEach(async () => {
  await client.query("ROLLBACK");
  client.release();
});

// Closes the connections when all tests are done.
afterAll(async () => {
  await pool.end();
});

describe("POST /api/items/:id/submit-review", () => {
  // Submitting records the ask, when and by whom, writes "Sent for review" and tells the reviewers.
  it("submits the owner's work and tells the reviewers", async () => {
    const id = await createItemAs(team.member.user);
    const response = await requestAs(team.member.user, "POST", `/api/items/${id}/submit-review`, { ask: " Check the figures " });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ status: "review", reviewAsk: "Check the figures", reviewBy: team.member.member, cstage: null });
    expect(response.json().reviewAt).not.toBeNull();
    expect(response.json().history[0]).toMatchObject({ action: "submitted", field: "reviewAsk", t: "Sent for review: Check the figures" });
    const text = "submitted for review: Write the case study · Check the figures";
    expect(await readNotificationsToTeam(id)).toEqual([
      { to_member: team.admin.member, from_member: team.member.member, kind: "review", text },
      { to_member: team.ops.member, from_member: team.member.member, kind: "review", text },
    ]);
  });

  // Without an ask the history and notification have no note; a content piece moves to Submitted.
  it("moves a content piece to Submitted", async () => {
    const id = await createItemAs(team.member.user, { ...taskBody, owner: team.member.member, contentType: "blog" });
    const response = await requestAs(team.member.user, "POST", `/api/items/${id}/submit-review`, {});
    expect(response.json()).toMatchObject({ status: "review", reviewAsk: "", cstage: "submitted" });
    expect(response.json().history[0].t).toBe("Sent for review");
  });

  // Work that was waiting is no longer blocked once it goes to review (F4).
  it("clears blocked when work leaves Waiting", async () => {
    const id = await createItemAs(team.member.user);
    await buildApp({ db, devAuth: true, storage: testStorage }).inject({
      method: "PATCH",
      url: `/api/items/${id}`,
      payload: { status: "waiting" },
      headers: { "x-dev-user-id": String(team.member.user) },
    });
    const response = await requestAs(team.member.user, "POST", `/api/items/${id}/submit-review`, {});
    expect(response.json()).toMatchObject({ status: "review", blocked: false, blockedSince: null });
  });

  // Bad bodies and ids are refused before anything is read.
  it.each([
    ["/api/items/abc/submit-review", {}, "The item id must be a whole number."],
    ["/api/items/1/submit-review", { ask: 5 }, "ask: Invalid input: expected string, received number"],
    ["/api/items/1/submit-review", { note: "x" }, 'Unrecognized key: "note"'],
  ])("refuses %s %j with 400", async (url, payload, error) => {
    const response = await requestAs(team.member.user, "POST", url, payload);
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error });
  });

  // The owner rule applies: a member may not submit someone else's work.
  it("refuses a member submitting someone else's work with 403", async () => {
    const id = await createItemAs(team.ops.user, { ...taskBody, owner: otherMember.member });
    const response = await requestAs(team.member.user, "POST", `/api/items/${id}/submit-review`, {});
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ error: "You can change your own work only. This belongs to Reviewother. Ask Priyanka or Amit." });
    expect((await readItem(id)).status).toBe("todo");
  });

  // An unknown item answers 404.
  it("answers 404 for an unknown item", async () => {
    const response = await requestAs(team.member.user, "POST", "/api/items/999999/submit-review", {});
    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ error: "Item not found." });
  });

  // Work already in review, or closed, cannot be submitted.
  it("refuses work already in review or closed with 409", async () => {
    const id = await createSubmittedItem();
    const again = await requestAs(team.member.user, "POST", `/api/items/${id}/submit-review`, {});
    expect(again.statusCode).toBe(409);
    expect(again.json()).toEqual({ error: "Already waiting for review." });
    await requestAs(team.ops.user, "POST", `/api/items/${id}/approve`, {});
    const closed = await requestAs(team.member.user, "POST", `/api/items/${id}/submit-review`, {});
    expect(closed.statusCode).toBe(409);
    expect(closed.json()).toEqual({ error: "This work is closed. Reopen it before submitting it for review." });
  });

  // An activity type is required before submitting (F5, F31).
  it("refuses work without an activity type with 400", async () => {
    const id = await createItemAs(team.member.user);
    await client.query("UPDATE items SET activity_type = NULL WHERE id = $1", [id]);
    const response = await requestAs(team.member.user, "POST", `/api/items/${id}/submit-review`, {});
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: "Set the activity type first (in the card, under Output). Every card needs one." });
    expect(await countHistory(id)).toBe(1);
  });
});

describe("POST /api/items/:id/approve", () => {
  // Approving closes the work with when and by whom, keeps the note, and tells the owner and the submitter.
  it("approves and closes work with a note", async () => {
    const id = await createSubmittedItem({ ...taskBody, owner: team.member.member, contentType: "blog" });
    const response = await requestAs(team.ops.user, "POST", `/api/items/${id}/approve`, { note: "Looks good" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ status: "done", approvedBy: team.ops.member, reviewNote: "Looks good", cstage: "approved" });
    expect(response.json().doneAt).not.toBeNull();
    expect(response.json().approvedAt).toBe(response.json().doneAt);
    expect(response.json().history[0]).toMatchObject({ action: "approved", by: team.ops.member, t: "Approved: Looks good" });
    expect((await readNotificationsToTeam(id)).filter((row) => row.from_member === team.ops.member)).toEqual([
      { to_member: team.member.member, from_member: team.ops.member, kind: "review", text: "approved: Write the case study · Looks good" },
    ]);
  });

  // The owner and the submitter are both told when they are different people.
  it("tells the owner and the person who submitted", async () => {
    await client.query(
      `UPDATE app_settings SET value = jsonb_set(value, '{editOthers,member}', '1') WHERE key = 'perms'`,
    );
    const id = await createItemAs(team.ops.user, { ...taskBody, owner: otherMember.member });
    await requestAs(team.member.user, "POST", `/api/items/${id}/submit-review`, {});
    await requestAs(team.admin.user, "POST", `/api/items/${id}/approve`, {});
    const fromAdmin = (await readNotificationsToTeam(id)).filter((row) => row.from_member === team.admin.member);
    expect(fromAdmin.map((row) => [row.to_member, row.text])).toEqual([
      [team.member.member, "approved: Write the case study"],
      [otherMember.member, "approved: Write the case study"],
    ]);
  });

  // Approving needs `approve`: a member is refused even on their own work, and nothing changes.
  it("refuses a member with 403", async () => {
    const id = await createSubmittedItem();
    const response = await requestAs(team.member.user, "POST", `/api/items/${id}/approve`, {});
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ error: approveRefusal });
    expect((await readItem(id)).status).toBe("review");
  });

  // Only work waiting for review can be approved; unknown items answer 404; bad bodies 400.
  it("answers 409 for work not in review, 404 for an unknown item and 400 for a bad body", async () => {
    const id = await createItemAs(team.member.user);
    const notInReview = await requestAs(team.ops.user, "POST", `/api/items/${id}/approve`, {});
    expect(notInReview.statusCode).toBe(409);
    expect(notInReview.json()).toEqual({ error: "This work is not waiting for review." });
    const unknown = await requestAs(team.ops.user, "POST", "/api/items/999999/approve", {});
    expect(unknown.statusCode).toBe(404);
    const badBody = await requestAs(team.ops.user, "POST", `/api/items/${id}/approve`, { note: 3 });
    expect(badBody.statusCode).toBe(400);
  });

  // A write that fails part way is rolled back whole: status, history and notifications.
  it("saves nothing when a write fails part way", async () => {
    const id = await createSubmittedItem();
    const historyBefore = await countHistory(id);
    const response = await requestAs(team.ops.user, "POST", `/api/items/${id}/approve`, { note: "Fine" }, failNotificationInserts(db));
    expect(response.statusCode).toBe(500);
    expect(await readItem(id)).toMatchObject({ status: "review", approvedBy: null, reviewNote: "" });
    expect(await countHistory(id)).toBe(historyBefore);
  });

  // Approving work made from a pipeline request moves the request to Delivered in the same transaction (F5):
  // completedAt set, completedOn today in India, and the history line "delivered" by the approver.
  it("moves the linked request to Delivered", async () => {
    const { requestId, itemId } = await createSubmittedRequestWork();
    expect((await requestAs(team.ops.user, "POST", `/api/items/${itemId}/approve`, {})).statusCode).toBe(200);
    const today = (await client.query("SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date::text AS day")).rows[0].day;
    const request = (await requestAs(team.admin.user, "GET", `/api/requests/${requestId}`)).json();
    expect(request).toMatchObject({ stage: "done", completedOn: today, updatedBy: team.ops.member });
    expect(request.completedAt).not.toBeNull();
    expect(request.history[0]).toMatchObject({ action: "delivered", by: team.ops.member, t: "Delivered: the linked work was approved" });
    expect(await readDeliveredHistory(requestId)).toEqual([{ by: team.ops.member, field: "stage", old_value: "converted", new_value: "done" }]);
  });

  // A request that is already Delivered is left as it is: its dates stay and no history line is written.
  it("leaves an already delivered request alone", async () => {
    const { requestId, itemId } = await createSubmittedRequestWork();
    await client.query(
      "UPDATE requests SET stage = 'done', completed_on = '2026-12-01', completed_at = '2026-12-01T10:00:00Z' WHERE id = $1",
      [requestId],
    );
    expect((await requestAs(team.ops.user, "POST", `/api/items/${itemId}/approve`, {})).statusCode).toBe(200);
    const request = (await requestAs(team.admin.user, "GET", `/api/requests/${requestId}`)).json();
    expect(request).toMatchObject({ stage: "done", completedOn: "2026-12-01", completedAt: "2026-12-01T10:00:00.000Z" });
    expect(await readDeliveredHistory(requestId)).toEqual([]);
  });

  // Work without a request is approved as before and writes no request history.
  it("changes no request when the work has none", async () => {
    const id = await createSubmittedItem();
    const response = await requestAs(team.ops.user, "POST", `/api/items/${id}/approve`, {});
    expect(response.json()).toMatchObject({ status: "done", requestId: null });
    const delivered = await client.query("SELECT count(*)::int AS total FROM record_history WHERE action = 'delivered' AND \"by\" = $1", [
      team.ops.member,
    ]);
    expect(delivered.rows[0].total).toBe(0);
  });

  // The request moves in the approve's transaction: when its history line fails, the item and the request stay as they were.
  it("saves neither the approve nor the request move when the request history fails", async () => {
    const { requestId, itemId } = await createSubmittedRequestWork();
    const response = await requestAs(team.ops.user, "POST", `/api/items/${itemId}/approve`, {}, failDeliveredHistory(db));
    expect(response.statusCode).toBe(500);
    expect((await readItem(itemId)).status).toBe("review");
    const request = (await requestAs(team.admin.user, "GET", `/api/requests/${requestId}`)).json();
    expect(request).toMatchObject({ stage: "converted", completedOn: null, completedAt: null });
  });
});

describe("POST /api/items/:id/send-back", () => {
  // Sending back sets Revision required with the note, writes the comment "Review: <note>",
  // tells the owner with a comment notification and a mentioned person with a mention.
  it("sends work back with a note and a comment", async () => {
    const id = await createSubmittedItem({ ...taskBody, owner: team.member.member, contentType: "blog" });
    const note = `Add the logo, ask @{${otherMember.member}}`;
    const response = await requestAs(team.ops.user, "POST", `/api/items/${id}/send-back`, { note });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ status: "revise", reviewNote: note, cstage: "revise", doneAt: null });
    expect(response.json().history[0]).toMatchObject({ action: "sent_back", t: `Revision required: ${note}` });
    const comments = await client.query(`SELECT "by", text, mentions, kind FROM comments WHERE record_type = 'items' AND record_id = $1`, [id]);
    expect(comments.rows).toEqual([{ by: team.ops.member, text: `Review: ${note}`, mentions: [otherMember.member], kind: "comment" }]);
    expect((await readNotificationsToTeam(id)).filter((row) => row.from_member === team.ops.member)).toEqual([
      { to_member: team.member.member, from_member: team.ops.member, kind: "comment", text: `Review: ${note}` },
      { to_member: otherMember.member, from_member: team.ops.member, kind: "mention", text: `Review: ${note}` },
    ]);
  });

  // The note is required (the artifact's toast).
  it.each([[{}], [{ note: "   " }]])("refuses %j with 400", async (payload) => {
    const id = await createSubmittedItem();
    const response = await requestAs(team.ops.user, "POST", `/api/items/${id}/send-back`, payload);
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: "note: Add a note so the owner knows what to change." });
  });

  // Sending back needs `approve`, and only work in review can be sent back.
  it("refuses a member with 403 and work not in review with 409", async () => {
    const id = await createSubmittedItem();
    const byMember = await requestAs(team.member.user, "POST", `/api/items/${id}/send-back`, { note: "Redo" });
    expect(byMember.statusCode).toBe(403);
    expect(byMember.json()).toEqual({ error: approveRefusal });
    await requestAs(team.ops.user, "POST", `/api/items/${id}/send-back`, { note: "Redo" });
    const again = await requestAs(team.ops.user, "POST", `/api/items/${id}/send-back`, { note: "Redo" });
    expect(again.statusCode).toBe(409);
    const comments = await client.query("SELECT count(*)::int AS total FROM comments WHERE record_id = $1", [id]);
    expect(comments.rows[0].total).toBe(1);
  });
});

describe("POST /api/items/:id/date-change with dates", () => {
  // With `dates` the due date moves at once: the original due is kept, the change goes in the due history,
  // and the owner is told. A second move keeps the first original date.
  it("moves the due date and records the change", async () => {
    const id = await createItemAs(team.member.user);
    const response = await requestAs(team.ops.user, "POST", `/api/items/${id}/date-change`, {
      field: "due",
      to: "2026-12-30",
      reason: "Client is late",
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().applied).toBe(true);
    expect(response.json().item).toMatchObject({ due: "2026-12-30", dueOrig: "2026-12-20", dueReq: null, updatedBy: team.ops.member });
    expect(response.json().item.dueHist).toMatchObject([
      { field: null, from: "2026-12-20", to: "2026-12-30", by: team.ops.member, approvedBy: null, reason: "Client is late" },
    ]);
    expect(response.json().item.history[0]).toMatchObject({ action: "date_changed", t: "Due moved 2026-12-20 → 2026-12-30: Client is late" });
    expect(await readNotificationsToTeam(id)).toEqual([
      {
        to_member: team.member.member,
        from_member: team.ops.member,
        kind: "assigned",
        text: "moved the due date of Write the case study to 2026-12-30: Client is late",
      },
    ]);
    const second = await requestAs(team.ops.user, "POST", `/api/items/${id}/date-change`, { field: "due", to: "2026-12-24", reason: "Earlier" });
    expect(second.json().item).toMatchObject({ due: "2026-12-24", dueOrig: "2026-12-20" });
    expect(second.json().item.dueHist).toHaveLength(2);
  });

  // The publish date moves the same way, labelled "Publish date"; the original due date is not touched.
  it("moves the publish date", async () => {
    const id = await createItemAs(team.member.user, { ...taskBody, owner: team.member.member, contentType: "blog", publishDate: "2026-12-22" });
    const response = await requestAs(team.admin.user, "POST", `/api/items/${id}/date-change`, {
      field: "publishDate",
      to: "2026-12-29",
      reason: "Holiday",
    });
    expect(response.json().item).toMatchObject({ publishDate: "2026-12-29", due: "2026-12-20", dueOrig: null });
    expect(response.json().item.dueHist).toMatchObject([{ field: "Publish date", from: "2026-12-22", to: "2026-12-29" }]);
    expect(response.json().item.history[0].t).toBe("Publish date moved 2026-12-22 → 2026-12-29: Holiday");
  });
});

describe("POST /api/items/:id/date-change without dates", () => {
  // Without `dates` the date stays and a request is stored; the reviewers are told.
  it("stores a request and tells the reviewers", async () => {
    const id = await createItemAs(team.member.user);
    const response = await requestAs(team.member.user, "POST", `/api/items/${id}/date-change`, {
      field: "due",
      to: "2026-12-31",
      reason: "Waiting for photos",
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().applied).toBe(false);
    expect(response.json().item).toMatchObject({ due: "2026-12-20", dueOrig: null, dueHist: [] });
    expect(response.json().item.dueReq).toMatchObject({
      field: "due",
      label: null,
      from: "2026-12-20",
      to: "2026-12-31",
      reason: "Waiting for photos",
      by: team.member.member,
    });
    expect(response.json().item.history[0].t).toBe("Due date change requested: 2026-12-20 → 2026-12-31: Waiting for photos");
    const text = "asks to move the due date of Write the case study to 2026-12-31: Waiting for photos";
    expect(await readNotificationsToTeam(id)).toEqual([
      { to_member: team.admin.member, from_member: team.member.member, kind: "review", text },
      { to_member: team.ops.member, from_member: team.member.member, kind: "review", text },
    ]);
  });

  // A new request replaces the pending one (one per item, as in the artifact).
  it("replaces an earlier request", async () => {
    const id = await createItemAs(team.member.user);
    await requestAs(team.member.user, "POST", `/api/items/${id}/date-change`, { field: "due", to: "2026-12-31", reason: "First" });
    const response = await requestAs(team.member.user, "POST", `/api/items/${id}/date-change`, { field: "due", to: "2027-01-05", reason: "Second" });
    expect(response.json().item.dueReq).toMatchObject({ to: "2027-01-05", reason: "Second" });
  });

  // Bad bodies are refused: reason required (the artifact's toast), a real day, a known field, no other keys.
  it.each([
    [{ field: "due", to: "2026-12-31" }, "reason: Add a reason for the new date."],
    [{ field: "due", to: "2026-12-31", reason: "  " }, "reason: Add a reason for the new date."],
    [{ field: "due", to: "2026-02-30", reason: "x" }, "to: Invalid ISO date"],
    [{ field: "milestone", to: "2026-12-31", reason: "x" }, "milestoneId: Invalid input: expected number, received undefined"],
    [{ field: "start", to: "2026-12-31", reason: "x" }, "field: Invalid discriminator value. Expected 'due' | 'publishDate' | 'milestone'"],
    [{ field: "due", to: "2026-12-31", reason: "x", milestoneId: 1 }, 'Unrecognized key: "milestoneId"'],
  ])("refuses %j with 400", async (payload, error) => {
    const id = await createItemAs(team.member.user);
    const response = await requestAs(team.member.user, "POST", `/api/items/${id}/date-change`, payload);
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error });
  });

  // The owner rule applies to requests too.
  it("refuses a member on someone else's work with 403", async () => {
    const id = await createItemAs(team.ops.user, { ...taskBody, owner: otherMember.member });
    const response = await requestAs(team.member.user, "POST", `/api/items/${id}/date-change`, { field: "due", to: "2026-12-31", reason: "x" });
    expect(response.statusCode).toBe(403);
    expect((await readItem(id)).dueReq).toBeNull();
  });

  // Only a date that is set can move, and only to another day; unknown items answer 404.
  it("answers 409 for an unset or unchanged date and 404 for an unknown item", async () => {
    const id = await createItemAs(team.member.user);
    const unset = await requestAs(team.member.user, "POST", `/api/items/${id}/date-change`, { field: "publishDate", to: "2026-12-31", reason: "x" });
    expect(unset.statusCode).toBe(409);
    expect(unset.json()).toEqual({ error: "This date is not set yet. Set it in the card instead." });
    const same = await requestAs(team.member.user, "POST", `/api/items/${id}/date-change`, { field: "due", to: "2026-12-20", reason: "x" });
    expect(same.statusCode).toBe(409);
    expect(same.json()).toEqual({ error: "The date is already set to this day." });
    const unknown = await requestAs(team.member.user, "POST", "/api/items/999999/date-change", { field: "due", to: "2026-12-31", reason: "x" });
    expect(unknown.statusCode).toBe(404);
    expect(await countHistory(id)).toBe(1);
  });
});

describe("POST /api/items/:id/date-request/approve and decline", () => {
  // Creates the member's own task with a pending due date request and returns its id.
  async function createItemWithRequest(body: object = { ...taskBody, owner: team.member.member }, field = "due"): Promise<number> {
    const id = await createItemAs(team.member.user, body);
    const response = await requestAs(team.member.user, "POST", `/api/items/${id}/date-change`, { field, to: "2026-12-31", reason: "Photos late" });
    expect(response.json().applied).toBe(false);
    return id;
  }

  // Approving moves the date, records who asked and who approved, clears the request and tells the person who asked.
  it("approves a due date request", async () => {
    const id = await createItemWithRequest();
    const response = await requestAs(team.ops.user, "POST", `/api/items/${id}/date-request/approve`, {});
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ due: "2026-12-31", dueOrig: "2026-12-20", dueReq: null });
    expect(response.json().dueHist).toMatchObject([
      { field: null, from: "2026-12-20", to: "2026-12-31", by: team.member.member, approvedBy: team.ops.member, reason: "Photos late" },
    ]);
    expect(response.json().history[0].t).toBe("Due moved 2026-12-20 → 2026-12-31 (request approved): Photos late");
    expect((await readNotificationsToTeam(id)).filter((row) => row.from_member === team.ops.member)).toEqual([
      {
        to_member: team.member.member,
        from_member: team.ops.member,
        kind: "review",
        text: "approved your new due date 2026-12-31 for Write the case study",
      },
    ]);
  });

  // A publish date request moves the publish date only.
  it("approves a publish date request", async () => {
    const id = await createItemWithRequest({ ...taskBody, owner: team.member.member, contentType: "blog", publishDate: "2026-12-22" }, "publishDate");
    expect((await readItem(id)).dueReq).toMatchObject({ field: "publishDate", label: "Publish date" });
    const response = await requestAs(team.admin.user, "POST", `/api/items/${id}/date-request/approve`, {});
    expect(response.json()).toMatchObject({ publishDate: "2026-12-31", due: "2026-12-20", dueOrig: null, dueReq: null });
    expect(response.json().dueHist).toMatchObject([{ field: "Publish date", from: "2026-12-22", to: "2026-12-31" }]);
  });

  // Declining keeps the date, clears the request and tells the person who asked, with the note.
  it("declines a request with a note", async () => {
    const id = await createItemWithRequest();
    const response = await requestAs(team.ops.user, "POST", `/api/items/${id}/date-request/decline`, { note: "Keep the date" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ due: "2026-12-20", dueReq: null, dueHist: [] });
    expect(response.json().history[0].t).toBe("Date change to 2026-12-31 declined: Keep the date");
    expect((await readNotificationsToTeam(id)).filter((row) => row.from_member === team.ops.member)).toEqual([
      { to_member: team.member.member, from_member: team.ops.member, kind: "review", text: "declined moving Write the case study to 2026-12-31: Keep the date" },
    ]);
  });

  // Members cannot approve or decline, even their own request (the artifact's toasts).
  it.each([
    ["approve", "Only Priyanka or Amit can approve a date change."],
    ["decline", "Only Priyanka or Amit can decline a date change."],
  ])("refuses a member's %s with 403", async (action, error) => {
    const id = await createItemWithRequest();
    const response = await requestAs(team.member.user, "POST", `/api/items/${id}/date-request/${action}`, {});
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ error });
    expect((await readItem(id)).dueReq).not.toBeNull();
  });

  // Without a pending request there is nothing to approve or decline; unknown items answer 404; bad bodies 400.
  it.each(["approve", "decline"])("answers 409, 404 and 400 on %s", async (action) => {
    const id = await createItemAs(team.member.user);
    const none = await requestAs(team.ops.user, "POST", `/api/items/${id}/date-request/${action}`, {});
    expect(none.statusCode).toBe(409);
    expect(none.json()).toEqual({ error: "There is no date change request on this item." });
    const unknown = await requestAs(team.ops.user, "POST", `/api/items/999999/date-request/${action}`, {});
    expect(unknown.statusCode).toBe(404);
    const badBody = await requestAs(team.ops.user, "POST", `/api/items/${id}/date-request/${action}`, { reason: "x" });
    expect(badBody.statusCode).toBe(400);
  });

  // A failed approval is rolled back whole: the date, the due history and the request stay as they were.
  it("saves nothing when an approval fails part way", async () => {
    const id = await createItemWithRequest();
    const response = await requestAs(team.ops.user, "POST", `/api/items/${id}/date-request/approve`, {}, failNotificationInserts(db));
    expect(response.statusCode).toBe(500);
    expect(await readItem(id)).toMatchObject({ due: "2026-12-20", dueOrig: null, dueHist: [] });
    expect((await readItem(id)).dueReq).toMatchObject({ to: "2026-12-31" });
  });
});

describe("GET /api/history", () => {
  // The review queue's "Reviewed in the last 14 days" finds approved and sent-back work (Q34).
  it("lists approved and sent-back lines with their item", async () => {
    const approvedId = await createSubmittedItem();
    await requestAs(team.ops.user, "POST", `/api/items/${approvedId}/approve`, { note: "Good" });
    const sentBackId = await createSubmittedItem();
    await requestAs(team.ops.user, "POST", `/api/items/${sentBackId}/send-back`, { note: "Redo the intro" });
    const since = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString();
    const response = await requestAs(team.member.user, "GET", `/api/history?since=${since}&memberId=${team.ops.member}`);
    expect(response.statusCode).toBe(200);
    const reviews = response.json().filter((entry: { action: string }) => ["approved", "sent_back"].includes(entry.action));
    expect(reviews).toMatchObject([
      { ref: { type: "items", id: sentBackId }, action: "sent_back", t: "Revision required: Redo the intro", by: team.ops.member },
      { ref: { type: "items", id: approvedId }, action: "approved", t: "Approved: Good", by: team.ops.member },
    ]);
  });

  // `since` is required; record types other than items and goals have no history feed.
  it.each(["/api/history", "/api/history?since=yesterday", "/api/history?since=2026-12-01T00:00:00Z&type=requests"])(
    "refuses %s with 400",
    async (url) => {
      const response = await requestAs(team.member.user, "GET", url);
      expect(response.statusCode).toBe(400);
    },
  );
});

describe("review and date routes and account states", () => {
  // Unlinked and removed members are refused on every new route, even with a valid login.
  it.each([
    ["POST", "/api/items/1/submit-review"],
    ["POST", "/api/items/1/approve"],
    ["POST", "/api/items/1/send-back"],
    ["POST", "/api/items/1/date-change"],
    ["POST", "/api/items/1/date-request/approve"],
    ["POST", "/api/items/1/date-request/decline"],
    ["GET", "/api/history?since=2026-12-01T00:00:00Z"],
  ] as const)("refuses unlinked and inactive accounts on %s %s", async (method, url) => {
    const unlinked = await client.query("INSERT INTO users (name, email) VALUES ('Nobody', 'nobody@review.test') RETURNING id");
    const inactive = await addPerson("Reviewgone", "admin", false);
    const payload = method === "POST" ? {} : undefined;
    const asUnlinked = await requestAs(Number(unlinked.rows[0].id), method, url, payload);
    expect(asUnlinked.statusCode).toBe(403);
    expect(asUnlinked.json()).toEqual({ error: "No team member is linked to this email." });
    const asInactive = await requestAs(inactive.user, method, url, payload);
    expect(asInactive.statusCode).toBe(403);
    expect(asInactive.json()).toEqual({ error: "Your access is turned off. Please contact an admin." });
  });
});
