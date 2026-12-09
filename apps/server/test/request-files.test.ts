import { mkdtempSync, readdirSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type pg from "pg";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app";
import { createPool, type Db, type DbWithTransactions } from "../src/db";
import { defaultAppSettings } from "../src/defaults";
import { createLocalFileStorage, type FileStorage } from "../src/file-storage";
import { createTestStorage } from "./test-storage";

// These tests need the local PostgreSQL with the migrations applied (`pnpm migrate`), like requests.test.ts.
// Each test runs in a transaction that is rolled back, so the local data is not changed.
const pool = createPool(process.env.DATABASE_URL ?? "postgres://app:app@localhost:5432/marketing");
let client: pg.PoolClient;
let db: DbWithTransactions;

// The file storage of the app under test, in a new empty temporary folder.
const storage = createTestStorage();

// A second empty temporary folder, for the test that checks a refused upload stores nothing.
const emptyStorageFolder = mkdtempSync(join(tmpdir(), "marketing-request-files-"));

// The team of every test, by role; filled with their new ids in beforeEach.
const team = { admin: { user: 0, member: 0 }, member: { user: 0, member: 0 } };

// The refusal toast for request writes without `pipeline` (legacy denied).
const pipelineRefusal = "Your role cannot change pipeline requests. Ask Priyanka or Amit.";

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
async function addPerson(name: string, role: string) {
  const email = `${name.toLowerCase()}@request-files.test`;
  const user = await client.query("INSERT INTO users (name, email) VALUES ($1, $2) RETURNING id", [name, email]);
  const member = await client.query(
    "INSERT INTO team_members (name, email, role, active, user_id) VALUES ($1, $2, $3, true, $4) RETURNING id",
    [name, email, role, user.rows[0].id],
  );
  return { user: Number(user.rows[0].id), member: Number(member.rows[0].id) };
}

// Sends one request as the given login to a fresh app on the test database.
function requestAs(userId: number, method: "GET" | "POST" | "PATCH" | "DELETE", url: string, payload?: object) {
  return buildApp({ db, devAuth: true, storage }).inject({ method, url, payload, headers: { "x-dev-user-id": String(userId) } });
}

// Uploads one file as the given login to POST /api/requests/:id/files in the multipart field "file", on the given
// storage (the test storage by default). The body is built by hand, the way a browser sends it.
function uploadAs(userId: number, requestId: number | string, file: { name: string; content: Buffer | string }, fileStorage: FileStorage = storage) {
  const boundary = "----testboundary";
  const head = `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${file.name}"\r\nContent-Type: text/plain\r\n\r\n`;
  const payload = Buffer.concat([Buffer.from(head), Buffer.from(file.content), Buffer.from(`\r\n--${boundary}--\r\n`)]);
  return buildApp({ db, devAuth: true, storage: fileStorage }).inject({
    method: "POST",
    url: `/api/requests/${requestId}/files`,
    payload,
    headers: { "x-dev-user-id": String(userId), "content-type": `multipart/form-data; boundary=${boundary}` },
  });
}

// Adds a request as the admin and returns its id.
async function createRequest(): Promise<number> {
  const response = await requestAs(team.admin.user, "POST", "/api/requests", { title: "Brochure for Acme", priority: "medium" });
  expect(response.statusCode).toBe(201);
  return response.json().id;
}

// Reads a request with its attachments and history as the API returns it.
async function readRequest(requestId: number) {
  return (await requestAs(team.admin.user, "GET", `/api/requests/${requestId}`)).json();
}

// Counts the attachment rows of a request, removed ones included.
async function countAttachmentRows(requestId: number): Promise<number> {
  const result = await client.query("SELECT count(*)::int AS total FROM attachments WHERE record_type = 'requests' AND record_id = $1", [
    requestId,
  ]);
  return result.rows[0].total;
}

// Takes `pipeline` away from members, as an admin would in Team & permissions.
async function denyMembersPipeline() {
  await client.query(`UPDATE app_settings SET value = jsonb_set(value, '{pipeline,member}', '0') WHERE key = 'perms'`);
}

// Opens the test transaction and adds the default permissions, the activity type used to convert, and the team.
beforeEach(async () => {
  client = await pool.connect();
  await client.query("BEGIN");
  db = wrapForTransactions(client);
  await client.query(
    "INSERT INTO app_settings (key, value) VALUES ('perms', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value",
    [JSON.stringify(defaultAppSettings.perms)],
  );
  await client.query("INSERT INTO list_values (list, code, name) VALUES ('activityTypes', 'c_post', 'Post') ON CONFLICT (list, code) DO NOTHING");
  team.admin = await addPerson("Reqfileadmin", "admin");
  team.member = await addPerson("Reqfilemember", "member");
});

// Throws away everything the test wrote.
afterEach(async () => {
  await client.query("ROLLBACK");
  client.release();
});

// Closes the connections and removes the second temporary folder when all tests are done.
afterAll(async () => {
  await pool.end();
  await rm(emptyStorageFolder, { recursive: true, force: true });
});

describe("POST /api/requests/:id/links", () => {
  // A member with `pipeline` adds a link: the request counts it, gets the history line and is marked changed.
  it("adds an http or https link with its history line", async () => {
    const requestId = await createRequest();
    const response = await requestAs(team.member.user, "POST", `/api/requests/${requestId}/links`, {
      url: "https://example.com/brief",
      label: "Brief",
    });
    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({ kind: "link", url: "https://example.com/brief", label: "Brief", by: team.member.member });
    const request = await readRequest(requestId);
    expect(request).toMatchObject({ attachmentCount: 1, updatedBy: team.member.member });
    expect(request.attachments).toHaveLength(1);
    expect(request.history[0]).toMatchObject({ action: "link_added", by: team.member.member, t: "Link added: Brief" });
  });

  // Only http and https links are accepted, with the item message; nothing is stored.
  it("refuses a link that is not http or https", async () => {
    const requestId = await createRequest();
    const response = await requestAs(team.member.user, "POST", `/api/requests/${requestId}/links`, { url: "javascript:alert(1)" });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: "url: Enter a link that starts with http:// or https://." });
    expect(await countAttachmentRows(requestId)).toBe(0);
  });
});

describe("POST /api/requests/:id/files", () => {
  // A member with `pipeline` uploads a file; anyone signed in downloads it with the safe download headers.
  it("uploads a file that downloads with the safe headers", async () => {
    const requestId = await createRequest();
    const response = await uploadAs(team.member.user, requestId, { name: "specs.txt", content: "Size A4" });
    expect(response.statusCode).toBe(201);
    const file = response.json();
    expect(file).toMatchObject({ kind: "file", name: "specs.txt", size: 7, type: "text/plain", url: `/api/files/${file.id}` });
    expect((await readRequest(requestId)).history[0]).toMatchObject({ action: "file_added", t: "File added: specs.txt" });
    const download = await requestAs(team.admin.user, "GET", file.url);
    expect(download.statusCode).toBe(200);
    expect(download.body).toBe("Size A4");
    expect(download.headers).toMatchObject({
      "content-type": "text/plain",
      "x-content-type-options": "nosniff",
      "content-security-policy": "sandbox; default-src 'none'",
      "cache-control": "private, no-store",
    });
    expect(download.headers["content-disposition"]).toMatch(/^attachment; filename="specs.txt"/);
  });

  // An empty file name and a file over 20 MB are refused with the item messages, and nothing is stored.
  it("refuses an upload without a file name or over 20 MB without storing anything", async () => {
    const requestId = await createRequest();
    const emptyStorage = createLocalFileStorage(emptyStorageFolder);
    const noName = await uploadAs(team.member.user, requestId, { name: "", content: "x" }, emptyStorage);
    expect(noName.statusCode).toBe(400);
    expect(noName.json()).toEqual({ error: "Choose a file to upload." });
    const tooLarge = await uploadAs(team.member.user, requestId, { name: "big.bin", content: Buffer.alloc(20 * 1024 * 1024 + 1) }, emptyStorage);
    expect(tooLarge.statusCode).toBe(400);
    expect(tooLarge.json()).toEqual({ error: "That file is over 20 MB. Upload it to Drive or OneDrive and add the link." });
    expect(readdirSync(emptyStorageFolder)).toEqual([]);
    expect(await countAttachmentRows(requestId)).toBe(0);
  });
});

describe("PATCH /api/attachments/:attachmentId for a request", () => {
  // Removing and restoring a request's file writes "File removed" and "Restored" on the request.
  it("removes and restores a request's file with history", async () => {
    const requestId = await createRequest();
    const file = (await uploadAs(team.member.user, requestId, { name: "plan.txt", content: "plan" })).json();
    const removed = await requestAs(team.member.user, "PATCH", `/api/attachments/${file.id}`, { deleted: true });
    expect(removed.statusCode).toBe(200);
    expect(await readRequest(requestId)).toMatchObject({ attachmentCount: 0, attachments: [] });
    expect((await requestAs(team.admin.user, "GET", file.url)).statusCode).toBe(404);
    await requestAs(team.member.user, "PATCH", `/api/attachments/${file.id}`, { deleted: false });
    const request = await readRequest(requestId);
    expect(request.attachmentCount).toBe(1);
    expect(request.history.slice(0, 2).map((line: { t: string }) => line.t)).toEqual(["Restored", "File removed"]);
  });
});

describe("request attachments: permissions and missing records", () => {
  // Without `pipeline` every write is refused with the artifact's toast, an upload before its bytes are read.
  it("refuses a caller without pipeline with 403", async () => {
    const requestId = await createRequest();
    const file = (await uploadAs(team.admin.user, requestId, { name: "plan.txt", content: "plan" })).json();
    await denyMembersPipeline();
    const link = await requestAs(team.member.user, "POST", `/api/requests/${requestId}/links`, { url: "https://example.com" });
    expect(link.statusCode).toBe(403);
    expect(link.json()).toEqual({ error: pipelineRefusal });
    const upload = await uploadAs(team.member.user, requestId, { name: "big.bin", content: Buffer.alloc(20 * 1024 * 1024 + 1) });
    expect(upload.statusCode).toBe(403);
    expect(upload.json()).toEqual({ error: pipelineRefusal });
    const remove = await requestAs(team.member.user, "PATCH", `/api/attachments/${file.id}`, { deleted: true });
    expect(remove.statusCode).toBe(403);
    expect(remove.json()).toEqual({ error: pipelineRefusal });
    expect(await countAttachmentRows(requestId)).toBe(1);
  });

  // A deleted request answers 404 for adding, its files no longer download or change, and bad ids answer 400.
  it("answers 404 for a deleted request and 400 for a bad id", async () => {
    const requestId = await createRequest();
    const file = (await uploadAs(team.member.user, requestId, { name: "plan.txt", content: "plan" })).json();
    await requestAs(team.admin.user, "DELETE", `/api/requests/${requestId}`);
    const link = await requestAs(team.member.user, "POST", `/api/requests/${requestId}/links`, { url: "https://example.com" });
    expect(link.statusCode).toBe(404);
    expect(link.json()).toEqual({ error: "Request not found." });
    const upload = await uploadAs(team.member.user, requestId, { name: "more.txt", content: "more" });
    expect(upload.json()).toEqual({ error: "Request not found." });
    const remove = await requestAs(team.member.user, "PATCH", `/api/attachments/${file.id}`, { deleted: true });
    expect(remove.statusCode).toBe(404);
    expect(remove.json()).toEqual({ error: "Attachment not found." });
    expect((await requestAs(team.admin.user, "GET", file.url)).statusCode).toBe(404);
    const badId = await requestAs(team.member.user, "POST", "/api/requests/99999999999/links", { url: "https://example.com" });
    expect(badId.statusCode).toBe(400);
    expect(badId.json()).toEqual({ error: "The request id must be a whole number." });
  });

  // A converted item's copy shares the stored file: removing the request's file leaves the copy downloadable.
  it("keeps the converted item's copy downloadable after the request's file is removed", async () => {
    const requestId = await createRequest();
    const file = (await uploadAs(team.member.user, requestId, { name: "logo.txt", content: "logo" })).json();
    const converted = await requestAs(team.member.user, "POST", `/api/requests/${requestId}/convert`, {
      kind: "task",
      goalId: "_adhoc",
      actType: "c_post",
    });
    const copy = converted.json().item.attachments[0];
    await requestAs(team.member.user, "PATCH", `/api/attachments/${file.id}`, { deleted: true });
    expect((await requestAs(team.admin.user, "GET", file.url)).statusCode).toBe(404);
    const download = await requestAs(team.admin.user, "GET", copy.url);
    expect(download.statusCode).toBe(200);
    expect(download.body).toBe("logo");
  });
});
