import { mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type pg from "pg";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app";
import { escalateBlockers } from "../src/blocker-escalation";
import { createPool, type Db, type DbWithTransactions } from "../src/db";
import { defaultAppSettings } from "../src/defaults";
import { createLocalFileStorage, type FileStorage } from "../src/file-storage";
import { hasRunTimeCome } from "../src/job-schedule";
import { createTestStorage } from "./test-storage";

// These tests need the local PostgreSQL with the migrations applied (`pnpm migrate`), like items.test.ts.
// Each test runs in a transaction that is rolled back, so the local data is not changed.
const pool = createPool(process.env.DATABASE_URL ?? "postgres://app:app@localhost:5432/marketing");
let client: pg.PoolClient;
let db: DbWithTransactions;

// The file storage of the app under test, in a new empty temporary folder.
const storage = createTestStorage();

// The team of every test, by role; filled with their new ids in beforeEach.
const team = { admin: { user: 0, member: 0 }, ops: { user: 0, member: 0 }, member: { user: 0, member: 0 } };
let otherMember = { user: 0, member: 0 };

// A valid create body: an Ad hoc one-off task with an activity type.
const taskBody = { kind: "task", title: "Write the case study", goalId: "_adhoc", actType: "c_case" };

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

// Adds a login and a team member with the same email and returns both ids.
async function addPerson(name: string, role: string, active = true) {
  const email = `${name.toLowerCase()}@files.test`;
  const user = await client.query("INSERT INTO users (name, email) VALUES ($1, $2) RETURNING id", [name, email]);
  const member = await client.query(
    "INSERT INTO team_members (name, email, role, active, user_id) VALUES ($1, $2, $3, $4, $5) RETURNING id",
    [name, email, role, active, user.rows[0].id],
  );
  return { user: Number(user.rows[0].id), member: Number(member.rows[0].id) };
}

// Sends one request as the given login to a fresh app on the test database.
function requestAs(userId: number, method: "GET" | "POST" | "PATCH", url: string, payload?: object) {
  return buildApp({ db, devAuth: true, storage }).inject({ method, url, payload, headers: { "x-dev-user-id": String(userId) } });
}

// One part of a multipart form: a field name, and for a file its file name, content type and bytes.
type FormPart = { field: string; filename?: string; type?: string; content: Buffer | string };

// Uploads a multipart form as the given login to POST /api/items/:id/files, on the given storage
// (the test storage by default). The body is built by hand, the way a browser sends it.
function uploadAs(userId: number, itemId: number | string, parts: FormPart[], fileStorage: FileStorage = storage) {
  const boundary = "----testboundary";
  const chunks = parts.flatMap((part) => {
    const fileName = part.filename === undefined ? "" : `; filename="${part.filename}"`;
    const type = part.type === undefined ? "" : `\r\nContent-Type: ${part.type}`;
    const head = `--${boundary}\r\nContent-Disposition: form-data; name="${part.field}"${fileName}${type}\r\n\r\n`;
    return [Buffer.from(head), Buffer.from(part.content), Buffer.from("\r\n")];
  });
  const payload = Buffer.concat([...chunks, Buffer.from(`--${boundary}--\r\n`)]);
  return buildApp({ db, devAuth: true, storage: fileStorage }).inject({
    method: "POST",
    url: `/api/items/${itemId}/files`,
    payload,
    headers: { "x-dev-user-id": String(userId), "content-type": `multipart/form-data; boundary=${boundary}` },
  });
}

// Counts the attachment rows of an item, removed ones included.
async function countAttachmentRows(itemId: number): Promise<number> {
  const result = await client.query("SELECT count(*)::int AS total FROM attachments WHERE record_type = 'items' AND record_id = $1", [itemId]);
  return result.rows[0].total;
}

// Creates an item as the given login and returns it as the API answered.
async function createItemAs(userId: number, body: object) {
  const response = await requestAs(userId, "POST", "/api/items", body);
  expect(response.statusCode).toBe(201);
  return response.json();
}

// Creates the member's own task and returns its id.
async function createOwnTask(title = taskBody.title): Promise<number> {
  return (await createItemAs(team.member.user, { ...taskBody, title, owner: team.member.member })).id;
}

// Reads the item as the API returns it.
async function readItem(id: number) {
  return (await requestAs(team.admin.user, "GET", `/api/items/${id}`)).json();
}

// The display text of the newest history lines of an item, newest first.
async function readNewestHistory(id: number, count: number): Promise<string[]> {
  return (await readItem(id)).history.slice(0, count).map((line: { t: string }) => line.t);
}

// Counts the history lines written about an item.
async function countHistory(itemId: number): Promise<number> {
  const result = await client.query("SELECT count(*)::int AS total FROM record_history WHERE record_type = 'items' AND record_id = $1", [
    itemId,
  ]);
  return result.rows[0].total;
}

// The notifications about an item sent to this test's team, ignoring the other people in the local database,
// sorted by recipient.
async function readNotificationsToTeam(itemId: number) {
  const teamIds = [team.admin.member, team.ops.member, team.member.member, otherMember.member];
  const result = await client.query(
    "SELECT to_member, from_member, kind, text FROM notifications WHERE ref_type = 'items' AND ref_id = $1 ORDER BY id",
    [itemId],
  );
  return result.rows.filter((row) => teamIds.includes(row.to_member)).sort((first, second) => first.to_member - second.to_member);
}

// Stores a file for an item the way the upload does, and returns the new attachment id.
async function storeFile(itemId: number, name: string, contentType: string, content: string): Promise<number> {
  const storageKey = `test-${itemId}-${Date.now()}`;
  await storage.save(storageKey, Buffer.from(content));
  const result = await client.query(
    `INSERT INTO attachments (record_type, record_id, kind, name, storage_key, size_bytes, content_type, created_by)
     VALUES ('items', $1, 'file', $2, $3, $4, $5, $6) RETURNING id`,
    [itemId, name, storageKey, Buffer.byteLength(content), contentType, team.member.member],
  );
  return Number(result.rows[0].id);
}

// Puts the member's own task in Waiting, then dates its blocked_since and fix date as given.
async function createBlockedTask(daysBlocked: number, blockEta: string | null = null, title = "Print the brochure"): Promise<number> {
  const id = await createOwnTask(title);
  expect((await requestAs(team.member.user, "PATCH", `/api/items/${id}`, { status: "waiting" })).statusCode).toBe(200);
  await client.query("UPDATE items SET blocked_since = now() - $2::float8 * interval '1 day', block_eta = $3 WHERE id = $1", [
    id,
    daysBlocked,
    blockEta,
  ]);
  return id;
}

// A day relative to today in India, the team's calendar, as "YYYY-MM-DD".
function indiaDay(daysFromToday: number): string {
  const moment = new Date(Date.now() + daysFromToday * 86400000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(moment);
}

// Opens the test transaction and adds the default settings, the list values used here, and the team.
beforeEach(async () => {
  client = await pool.connect();
  await client.query("BEGIN");
  db = wrapForTransactions(client);
  for (const key of ["perms", "reminders", "jobs"] as const) {
    await client.query(
      "INSERT INTO app_settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value",
      [key, JSON.stringify(defaultAppSettings[key])],
    );
  }
  await client.query(
    "INSERT INTO list_values (list, code, name) VALUES ('activityTypes', 'c_case', 'Case study') ON CONFLICT (list, code) DO NOTHING",
  );
  team.admin = await addPerson("Filesadmin", "admin");
  team.ops = await addPerson("Filesops", "ops");
  team.member = await addPerson("Filesmember", "member");
  otherMember = await addPerson("Filesother", "member");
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

describe("POST /api/items/:id/links", () => {
  // A link with a label is added, listed on the item, counted, and written to history with the artifact's text.
  it("adds a link with a label", async () => {
    const id = await createOwnTask();
    const response = await requestAs(team.member.user, "POST", `/api/items/${id}/links`, {
      url: " https://drive.example.com/brief ",
      label: " Brief ",
    });
    expect(response.statusCode).toBe(201);
    const link = response.json();
    expect(link).toMatchObject({
      kind: "link",
      url: "https://drive.example.com/brief",
      label: "Brief",
      name: null,
      size: null,
      type: null,
      by: team.member.member,
    });
    const item = await readItem(id);
    expect(item.attachmentCount).toBe(1);
    expect(item.attachments).toEqual([link]);
    expect(item.updatedBy).toBe(team.member.member);
    expect(item.history[0].t).toBe("Link added: Brief");
  });

  // Without a label (or with an empty one) the label is null and the history line shows the address.
  it("adds a link without a label", async () => {
    const id = await createOwnTask();
    const response = await requestAs(team.member.user, "POST", `/api/items/${id}/links`, { url: "http://example.com/a", label: "" });
    expect(response.json()).toMatchObject({ url: "http://example.com/a", label: null });
    expect((await readItem(id)).history[0].t).toBe("Link added: http://example.com/a");
  });

  // Only http and https links are accepted, so a link can never run script; other bad bodies are refused too.
  it.each([
    [{ url: "javascript:alert(1)" }, "url: Enter a link that starts with http:// or https://."],
    [{ url: "ftp://example.com/file" }, "url: Enter a link that starts with http:// or https://."],
    [{ url: "drive.example.com/brief" }, "url: Enter a link that starts with http:// or https://."],
    [{ url: "  " }, "url: Paste a link first."],
    [{}, "url: Paste a link first."],
    [{ url: `https://example.com/${"a".repeat(2000)}` }, "url: Keep it under 2000 characters."],
    [{ url: "https://example.com", label: "x".repeat(201) }, "label: Keep it under 200 characters."],
    [{ url: "https://example.com", by: 1 }, 'Unrecognized key: "by"'],
  ])("refuses %j with 400", async (payload, error) => {
    const id = await createOwnTask();
    const response = await requestAs(team.member.user, "POST", `/api/items/${id}/links`, payload);
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error });
    expect((await readItem(id)).attachmentCount).toBe(0);
  });

  // The owner rule applies; unknown and malformed item ids are refused.
  it("refuses someone else's work with 403, an unknown item with 404 and a malformed id with 400", async () => {
    const id = await createOwnTask();
    const forbidden = await requestAs(otherMember.user, "POST", `/api/items/${id}/links`, { url: "https://example.com" });
    expect(forbidden.statusCode).toBe(403);
    expect(forbidden.json()).toEqual({ error: "You can change your own work only. This belongs to Filesmember. Ask Priyanka or Amit." });
    const unknown = await requestAs(team.member.user, "POST", "/api/items/999999999/links", { url: "https://example.com" });
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json()).toEqual({ error: "Item not found." });
    expect((await requestAs(team.member.user, "POST", "/api/items/abc/links", { url: "https://example.com" })).statusCode).toBe(400);
    expect(await countHistory(id)).toBe(1);
  });

  // Someone with editOthers may add links to other people's work.
  it("lets ops add a link to someone else's work", async () => {
    const id = await createOwnTask();
    const response = await requestAs(team.ops.user, "POST", `/api/items/${id}/links`, { url: "https://example.com" });
    expect(response.statusCode).toBe(201);
  });
});

describe("POST /api/items/:id/files", () => {
  // The file is stored, listed and counted on the item, written to history, and downloads with the same bytes.
  it("uploads a file", async () => {
    const id = await createOwnTask();
    const response = await uploadAs(team.member.user, id, [{ field: "file", filename: "brief.pdf", type: "application/pdf", content: "pdf bytes" }]);
    expect(response.statusCode).toBe(201);
    const file = response.json();
    expect(file).toMatchObject({
      kind: "file",
      url: `/api/files/${file.id}`,
      label: null,
      name: "brief.pdf",
      size: 9,
      type: "application/pdf",
      by: team.member.member,
    });
    const item = await readItem(id);
    expect(item).toMatchObject({ attachmentCount: 1, attachments: [file] });
    expect(item.history[0].t).toBe("File added: brief.pdf");
    const download = await requestAs(otherMember.user, "GET", file.url);
    expect(download.statusCode).toBe(200);
    expect(download.body).toBe("pdf bytes");
  });

  // A content type that is not a plain "type/subtype" is stored as application/octet-stream.
  it("stores an odd content type as application/octet-stream", async () => {
    const id = await createOwnTask();
    const response = await uploadAs(team.member.user, id, [{ field: "file", filename: "a.bin", type: "nonsense", content: "x" }]);
    expect(response.json().type).toBe("application/octet-stream");
  });

  // A request without a file in the "file" field is refused, and nothing is stored. A text field is never read,
  // even before the file, so it cannot fill the server's memory.
  it.each([
    ["only a text field", [{ field: "note", content: "hello" }]],
    ["a file in another field", [{ field: "upload", filename: "a.txt", type: "text/plain", content: "a" }]],
    ["a file with no name", [{ field: "file", filename: "", type: "text/plain", content: "a" }]],
    ["a text field before the file", [{ field: "note", content: "hello" }, { field: "file", filename: "a.txt", type: "text/plain", content: "a" }]],
  ])("refuses %s with 400", async (_, parts) => {
    const id = await createOwnTask();
    const response = await uploadAs(team.member.user, id, parts);
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: "Choose a file to upload." });
    expect(await countAttachmentRows(id)).toBe(0);
  });

  // The file name is saved without spaces around it, and a name over 255 characters is refused.
  it("trims the file name and refuses one over 255 characters", async () => {
    const id = await createOwnTask();
    const trimmed = await uploadAs(team.member.user, id, [{ field: "file", filename: "  brief.pdf  ", type: "application/pdf", content: "a" }]);
    expect(trimmed.json().name).toBe("brief.pdf");
    const longest = `${"n".repeat(251)}.pdf`;
    const accepted = await uploadAs(team.member.user, id, [{ field: "file", filename: ` ${longest} `, type: "application/pdf", content: "a" }]);
    expect(accepted.json().name).toBe(longest);
    const tooLong = await uploadAs(team.member.user, id, [{ field: "file", filename: `n${longest}`, type: "application/pdf", content: "a" }]);
    expect(tooLong.statusCode).toBe(400);
    expect(tooLong.json()).toEqual({ error: "Shorten the file name to 255 characters or fewer." });
    expect(await countAttachmentRows(id)).toBe(2);
  });

  // A body that is not multipart form data is refused.
  it("refuses a JSON body with 400", async () => {
    const id = await createOwnTask();
    const response = await requestAs(team.member.user, "POST", `/api/items/${id}/files`, { name: "brief.pdf" });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: "Choose a file to upload." });
  });

  // A file over 20 MB is refused with the artifact's message and leaves nothing in the storage or the database;
  // exactly 20 MB is accepted.
  it("refuses a file over 20 MB without storing any of it", async () => {
    const id = await createOwnTask();
    const folder = mkdtempSync(join(tmpdir(), "marketing-files-"));
    const emptyStorage = createLocalFileStorage(folder);
    const tooBig = Buffer.alloc(20 * 1024 * 1024 + 1, 97);
    const response = await uploadAs(team.member.user, id, [{ field: "file", filename: "big.mov", type: "video/quicktime", content: tooBig }], emptyStorage);
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: "That file is over 20 MB. Upload it to Drive or OneDrive and add the link." });
    expect(readdirSync(folder)).toEqual([]);
    expect(await countAttachmentRows(id)).toBe(0);
    const justFits = Buffer.alloc(20 * 1024 * 1024, 97);
    const accepted = await uploadAs(team.member.user, id, [{ field: "file", filename: "fits.mov", type: "video/quicktime", content: justFits }], emptyStorage);
    expect(accepted.statusCode).toBe(201);
    expect(readdirSync(folder)).toHaveLength(1);
  });

  // The owner rule applies; unknown and malformed item ids are refused; nothing is stored for them.
  it("refuses someone else's work with 403, an unknown item with 404 and a malformed id with 400", async () => {
    const id = await createOwnTask();
    const folder = mkdtempSync(join(tmpdir(), "marketing-files-"));
    const emptyStorage = createLocalFileStorage(folder);
    const parts = [{ field: "file", filename: "a.txt", type: "text/plain", content: "a" }];
    const forbidden = await uploadAs(otherMember.user, id, parts, emptyStorage);
    expect(forbidden.statusCode).toBe(403);
    expect(forbidden.json()).toEqual({ error: "You can change your own work only. This belongs to Filesmember. Ask Priyanka or Amit." });
    const unknown = await uploadAs(team.member.user, 999999999, parts, emptyStorage);
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json()).toEqual({ error: "Item not found." });
    expect((await uploadAs(team.member.user, "abc", parts, emptyStorage)).statusCode).toBe(400);
    expect(readdirSync(folder)).toEqual([]);
    expect(await countAttachmentRows(id)).toBe(0);
  });

  // The item and the owner rule are checked before the file is read: a caller who will be refused gets 403 or 404,
  // not the over-20 MB message, so the server never reads their file.
  it("refuses someone else's work and an unknown item before reading the file", async () => {
    const id = await createOwnTask();
    const parts = [{ field: "file", filename: "big.mov", type: "video/quicktime", content: Buffer.alloc(20 * 1024 * 1024 + 1, 97) }];
    expect((await uploadAs(otherMember.user, id, parts)).statusCode).toBe(403);
    expect((await uploadAs(team.member.user, 999999999, parts)).statusCode).toBe(404);
  });
});

describe("attachments legacy_id", () => {
  // The artifact copies a request's link keys onto the item it becomes, so one old id may appear on an item and on
  // a request, but only once on the same record (migration 012).
  it("allows the same old id on two records and refuses it twice on one", async () => {
    const id = await createOwnTask();
    const insertLink = `INSERT INTO attachments (legacy_id, record_type, record_id, kind, url, created_by)
                        VALUES ('lk-1', $1, $2, 'link', 'https://example.com', $3)`;
    await client.query(insertLink, ["items", id, team.member.member]);
    await client.query(insertLink, ["requests", 1, team.member.member]);
    await expect(client.query(insertLink, ["items", id, team.member.member])).rejects.toMatchObject({
      constraint: "attachments_legacy_id_per_record_key",
    });
  });
});

describe("PATCH /api/attachments/:attachmentId", () => {
  // Removal only marks the link deleted: it leaves the list and the count, and can be restored, with the artifact's lines.
  it("removes and restores a link", async () => {
    const id = await createOwnTask();
    const link = (await requestAs(team.member.user, "POST", `/api/items/${id}/links`, { url: "https://example.com" })).json();
    const removed = await requestAs(team.member.user, "PATCH", `/api/attachments/${link.id}`, { deleted: true });
    expect(removed.statusCode).toBe(200);
    expect(removed.json()).toEqual(link);
    expect(await readItem(id)).toMatchObject({ attachmentCount: 0, attachments: [] });
    const rows = await client.query("SELECT deleted FROM attachments WHERE id = $1", [link.id]);
    expect(rows.rows).toEqual([{ deleted: true }]);
    expect((await requestAs(team.member.user, "PATCH", `/api/attachments/${link.id}`, { deleted: false })).statusCode).toBe(200);
    expect(await readItem(id)).toMatchObject({ attachmentCount: 1, attachments: [link] });
    expect(await readNewestHistory(id, 2)).toEqual(["Restored", "Link removed"]);
  });

  // A removed file says "File removed"; sending the stored state writes nothing.
  it("removes a file and writes nothing for an unchanged state", async () => {
    const id = await createOwnTask();
    const fileId = await storeFile(id, "brief.pdf", "application/pdf", "pdf bytes");
    const before = await countHistory(id);
    expect((await requestAs(team.member.user, "PATCH", `/api/attachments/${fileId}`, { deleted: false })).statusCode).toBe(200);
    expect(await countHistory(id)).toBe(before);
    expect((await requestAs(team.member.user, "PATCH", `/api/attachments/${fileId}`, { deleted: true })).statusCode).toBe(200);
    expect(await readNewestHistory(id, 1)).toEqual(["File removed"]);
  });

  // Bad bodies, malformed and unknown ids, and other people's work are refused.
  it("refuses bad input with 400, an unknown attachment with 404 and someone else's work with 403", async () => {
    const id = await createOwnTask();
    const link = (await requestAs(team.member.user, "POST", `/api/items/${id}/links`, { url: "https://example.com" })).json();
    const url = `/api/attachments/${link.id}`;
    expect((await requestAs(team.member.user, "PATCH", url, { deleted: "yes" })).json()).toEqual({
      error: "deleted: Invalid input: expected boolean, received string",
    });
    expect((await requestAs(team.member.user, "PATCH", url, {})).statusCode).toBe(400);
    expect((await requestAs(team.member.user, "PATCH", "/api/attachments/abc", { deleted: true })).statusCode).toBe(400);
    const unknown = await requestAs(team.member.user, "PATCH", "/api/attachments/999999999", { deleted: true });
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json()).toEqual({ error: "Attachment not found." });
    expect((await requestAs(otherMember.user, "PATCH", url, { deleted: true })).statusCode).toBe(403);
    expect((await readItem(id)).attachmentCount).toBe(1);
  });
});

describe("GET /api/files/:attachmentId", () => {
  // The file always downloads, under a safe name, with its stored content type, nosniff and a sandbox policy,
  // so an uploaded web page cannot run in the app's origin; it is never cached by others.
  it("sends the file as a download with safe headers", async () => {
    const id = await createOwnTask();
    const fileId = await storeFile(id, 'résumé "x".html', "text/html", "<script>alert(1)</script>");
    const response = await requestAs(otherMember.user, "GET", `/api/files/${fileId}`);
    expect(response.statusCode).toBe(200);
    expect(response.body).toBe("<script>alert(1)</script>");
    expect(response.headers["content-type"]).toBe("text/html");
    expect(response.headers["content-disposition"]).toBe(
      `attachment; filename="r_sum_ _x_.html"; filename*=UTF-8''r%C3%A9sum%C3%A9%20%22x%22.html`,
    );
    expect(response.headers["x-content-type-options"]).toBe("nosniff");
    expect(response.headers["content-security-policy"]).toBe("sandbox; default-src 'none'");
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect((await readItem(id)).attachments[0]).toMatchObject({
      id: fileId,
      kind: "file",
      url: `/api/files/${fileId}`,
      name: 'résumé "x".html',
      size: 25,
      type: "text/html",
    });
  });

  // Removed files, links, unknown and malformed ids are not downloadable.
  it("refuses a removed file, a link and an unknown id with 404 and a malformed id with 400", async () => {
    const id = await createOwnTask();
    const fileId = await storeFile(id, "brief.pdf", "application/pdf", "pdf bytes");
    await requestAs(team.member.user, "PATCH", `/api/attachments/${fileId}`, { deleted: true });
    const removed = await requestAs(team.member.user, "GET", `/api/files/${fileId}`);
    expect(removed.statusCode).toBe(404);
    expect(removed.json()).toEqual({ error: "File not found." });
    const link = (await requestAs(team.member.user, "POST", `/api/items/${id}/links`, { url: "https://example.com" })).json();
    expect((await requestAs(team.member.user, "GET", `/api/files/${link.id}`)).statusCode).toBe(404);
    expect((await requestAs(team.member.user, "GET", "/api/files/999999999")).statusCode).toBe(404);
    expect((await requestAs(team.member.user, "GET", "/api/files/abc")).statusCode).toBe(400);
  });

  // Only linked, active members may download: a removed member is refused even with a valid session.
  it("refuses a member removed from the team with 403", async () => {
    const id = await createOwnTask();
    const fileId = await storeFile(id, "brief.pdf", "application/pdf", "pdf bytes");
    const removedMember = await addPerson("Filesgone", "member", false);
    const response = await requestAs(removedMember.user, "GET", `/api/files/${fileId}`);
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ error: "Your access is turned off. Please contact an admin." });
  });
});

describe("PATCH /api/items/:id blocker fields", () => {
  // The blocker fields save, the blocker owner is told, and each change writes the artifact's history line.
  it("saves the blocker and tells the blocker owner", async () => {
    const id = await createBlockedTask(0);
    const response = await requestAs(team.member.user, "PATCH", `/api/items/${id}`, {
      blockNote: "Waiting for the printer quote",
      blockWho: otherMember.member,
      blockDept: "Printer",
      blockEta: "2026-12-20",
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      blocked: true,
      blockNote: "Waiting for the printer quote",
      blockWho: otherMember.member,
      blockDept: "Printer",
      blockEta: "2026-12-20",
    });
    expect(await readNotificationsToTeam(id)).toEqual([
      {
        to_member: otherMember.member,
        from_member: team.member.member,
        kind: "mention",
        text: "needs you to clear a blocker on: Print the brochure",
      },
    ]);
    expect(await readNewestHistory(id, 4)).toEqual(
      expect.arrayContaining([
        "Blocker edited",
        "Blocker owner: Not a team member → Filesother",
        "Blocker department: — → Printer",
        "Expected fix date: — → 2026-12-20",
      ]),
    );
  });

  // Clearing the blocker owner tells nobody; empty text clears the note.
  it("clears the blocker owner and note", async () => {
    const id = await createBlockedTask(0);
    await requestAs(team.member.user, "PATCH", `/api/items/${id}`, { blockWho: otherMember.member, blockNote: "Quote" });
    const response = await requestAs(team.member.user, "PATCH", `/api/items/${id}`, { blockWho: null, blockNote: "" });
    expect(response.json()).toMatchObject({ blockWho: null, blockNote: "" });
    expect(await readNotificationsToTeam(id)).toHaveLength(1);
  });

  // Bad blocker values are refused.
  it.each([
    [{ blockWho: 999999999 }, "blockWho: No active team member has this id."],
    [{ blockWho: "Asha" }, "blockWho: Invalid input: expected number, received string"],
    [{ blockWho: 2147483648 }, "blockWho: Too big: expected number to be <=2147483647"],
    [{ blockDept: "" }, "blockDept: Send null instead of an empty value."],
    [{ blockDept: "x".repeat(201) }, "blockDept: Keep it under 200 characters."],
    [{ blockEta: "2026-02-30" }, "blockEta: Invalid ISO date"],
    [{ blockNote: "x".repeat(20001) }, "blockNote: Keep it under 20000 characters."],
  ])("refuses %j with 400", async (payload, error) => {
    const id = await createBlockedTask(0);
    const response = await requestAs(team.member.user, "PATCH", `/api/items/${id}`, payload);
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error });
  });

  // A member removed from the team cannot be made the blocker owner.
  it("refuses an inactive blocker owner with 400", async () => {
    const id = await createBlockedTask(0);
    const removedMember = await addPerson("Filesgone", "member", false);
    const response = await requestAs(team.member.user, "PATCH", `/api/items/${id}`, { blockWho: removedMember.member });
    expect(response.statusCode).toBe(400);
  });

  // The owner rule applies.
  it("refuses someone else's work with 403", async () => {
    const id = await createBlockedTask(0);
    const response = await requestAs(otherMember.user, "PATCH", `/api/items/${id}`, { blockNote: "Mine now" });
    expect(response.statusCode).toBe(403);
  });
});

describe("blocker escalation job", () => {
  // A blocker older than escDays escalates once: escalatedAt, the artifact's history line and one notice per admin.
  it("escalates a long blocker once and tells the admins", async () => {
    const id = await createBlockedTask(4);
    expect(await escalateBlockers(db)).toContain(id);
    const item = await readItem(id);
    expect(item.escalatedAt).not.toBeNull();
    expect(item.updatedBy).toBeNull();
    expect(item.history[0]).toMatchObject({ by: null, action: "escalated", t: "Escalated to Amit: Blocked 4 days" });
    const notices = [{ to_member: team.admin.member, from_member: null, kind: "review", text: "blocker escalated (Blocked 4 days): Print the brochure" }];
    expect(await readNotificationsToTeam(id)).toEqual(notices);
    expect(await escalateBlockers(db)).not.toContain(id);
    expect(await readNotificationsToTeam(id)).toEqual(notices);
    expect((await readItem(id)).escalatedAt).toBe(item.escalatedAt);
  });

  // A passed fix date escalates at once, even for a blocker that started today.
  it("escalates a blocker whose fix date has passed", async () => {
    const yesterday = indiaDay(-1);
    const id = await createBlockedTask(0, yesterday);
    expect(await escalateBlockers(db)).toContain(id);
    expect(await readNewestHistory(id, 1)).toEqual([`Escalated to Amit: Fix date passed (${yesterday})`]);
  });

  // Young blockers, fix dates still to come, closed and archived work are left alone; escDays comes from settings.
  it("leaves alone what is not due and reads escDays from settings", async () => {
    const young = await createBlockedTask(2, indiaDay(0));
    const closed = await createBlockedTask(5);
    await client.query("UPDATE items SET status = 'done' WHERE id = $1", [closed]);
    const archived = await createBlockedTask(5);
    await client.query("UPDATE items SET archived = true WHERE id = $1", [archived]);
    const escalated = await escalateBlockers(db);
    expect(escalated).not.toContain(young);
    expect(escalated).not.toContain(closed);
    expect(escalated).not.toContain(archived);
    await client.query("UPDATE app_settings SET value = jsonb_set(value, '{escDays}', '1') WHERE key = 'reminders'");
    expect(await escalateBlockers(db)).toContain(young);
  });

  // Leaving Waiting clears escalatedAt, so a later blocker can escalate again.
  it("clears escalatedAt when the work leaves Waiting", async () => {
    const id = await createBlockedTask(4);
    await escalateBlockers(db);
    const response = await requestAs(team.member.user, "PATCH", `/api/items/${id}`, { status: "doing" });
    expect(response.json()).toMatchObject({ blocked: false, blockedSince: null, escalatedAt: null });
  });

  // The run time is read in India time: 18:30 on a Monday is 13:00 UTC, and 23:30 that Monday is 18:00 UTC.
  it("knows when the run time has come", () => {
    const schedule = defaultAppSettings.jobs.escalation;
    expect(hasRunTimeCome(schedule, new Date("2026-12-07T13:00:00Z"))).toBe(true);
    expect(hasRunTimeCome(schedule, new Date("2026-12-07T12:59:00Z"))).toBe(false);
    expect(hasRunTimeCome(schedule, new Date("2026-12-07T18:00:00Z"))).toBe(true);
    expect(hasRunTimeCome(schedule, new Date("2026-12-05T13:00:00Z"))).toBe(false);
  });
});

describe("PATCH /api/items/:id dependsOn", () => {
  // Adding and removing one item writes the artifact's lines; the list is returned on the item.
  it("adds and removes an item it waits on", async () => {
    const id = await createOwnTask();
    const other = await createOwnTask("Get the photos");
    const added = await requestAs(team.member.user, "PATCH", `/api/items/${id}`, { dependsOn: [other] });
    expect(added.statusCode).toBe(200);
    expect(added.json().dependsOn).toEqual([other]);
    const removed = await requestAs(team.member.user, "PATCH", `/api/items/${id}`, { dependsOn: [] });
    expect(removed.json().dependsOn).toEqual([]);
    expect(await readNewestHistory(id, 2)).toEqual(["No longer waits on: Get the photos", "Now waits on: Get the photos"]);
  });

  // Several at once write one line; repeats are saved once; sending the same list again writes nothing.
  it("saves several at once and writes nothing for the same list", async () => {
    const id = await createOwnTask();
    const first = await createOwnTask("Get the photos");
    const second = await createOwnTask("Get the logo");
    const response = await requestAs(team.member.user, "PATCH", `/api/items/${id}`, { dependsOn: [second, first, second] });
    expect(response.json().dependsOn).toEqual([first, second]);
    expect(await readNewestHistory(id, 1)).toEqual(["Waiting on: None → Get the photos, Get the logo"]);
    const before = await countHistory(id);
    await requestAs(team.member.user, "PATCH", `/api/items/${id}`, { dependsOn: [first, second] });
    expect(await countHistory(id)).toBe(before);
  });

  // An item it already waits on stays even after that work closes; two items may wait on each other, as in the artifact.
  it("keeps an item that closed since and allows waiting on each other", async () => {
    const id = await createOwnTask();
    const other = await createOwnTask("Get the photos");
    await requestAs(team.member.user, "PATCH", `/api/items/${id}`, { dependsOn: [other] });
    expect((await requestAs(team.member.user, "PATCH", `/api/items/${other}`, { dependsOn: [id] })).statusCode).toBe(200);
    await client.query("UPDATE items SET status = 'done' WHERE id = $1", [other]);
    const third = await createOwnTask("Get the logo");
    const response = await requestAs(team.member.user, "PATCH", `/api/items/${id}`, { dependsOn: [other, third] });
    expect(response.statusCode).toBe(200);
  });

  // Itself, unknown, closed, archived and routine items, and bad bodies are refused.
  it("refuses bad dependencies with 400", async () => {
    const id = await createOwnTask();
    const closed = await createOwnTask("Closed work");
    await client.query("UPDATE items SET status = 'done' WHERE id = $1", [closed]);
    const archived = await createOwnTask("Archived work");
    await client.query("UPDATE items SET archived = true WHERE id = $1", [archived]);
    const routine = (await createItemAs(team.member.user, { ...taskBody, kind: "routine", title: "Weekly post" })).id;
    const notOpen = "dependsOn: Each item it waits on must be open work that is not a routine or archived.";
    const cases: [object, string][] = [
      [{ dependsOn: [id] }, "dependsOn: An item cannot wait on itself."],
      [{ dependsOn: [999999999] }, notOpen],
      [{ dependsOn: [closed] }, notOpen],
      [{ dependsOn: [archived] }, notOpen],
      [{ dependsOn: [routine] }, notOpen],
      [{ dependsOn: ["1"] }, "dependsOn.0: Invalid input: expected number, received string"],
      [{ dependsOn: [2147483648] }, "dependsOn.0: Too big: expected number to be <=2147483647"],
      [{ dependsOn: Array.from({ length: 101 }, (_, index) => index + 1) }, "dependsOn: An item can wait on at most 100 items."],
    ];
    for (const [payload, error] of cases) {
      const response = await requestAs(team.member.user, "PATCH", `/api/items/${id}`, payload);
      expect(response.statusCode).toBe(400);
      expect(response.json()).toEqual({ error });
    }
    expect((await readItem(id)).dependsOn).toEqual([]);
  });

  // The owner rule applies, and an unknown item is not found.
  it("refuses someone else's work with 403 and an unknown item with 404", async () => {
    const id = await createOwnTask();
    const other = await createOwnTask("Get the photos");
    expect((await requestAs(otherMember.user, "PATCH", `/api/items/${id}`, { dependsOn: [other] })).statusCode).toBe(403);
    expect((await requestAs(team.member.user, "PATCH", "/api/items/999999999", { dependsOn: [other] })).statusCode).toBe(404);
  });
});
