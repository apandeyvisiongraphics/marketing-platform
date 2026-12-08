import { randomUUID } from "node:crypto";
import type { Attachment, LinkCreate } from "@platform/shared";
import { runInTransaction, type Db, type DbWithTransactions } from "./db";
import type { FileStorage } from "./file-storage";
import {
  attachmentJson,
  lockOwnItem,
  markItemChanged,
  toAttachment,
  writeHistory,
  type Actor,
  type ItemRefusal,
} from "./items";

// The refusal of the attachment routes for an unknown link or file. The artifact has no such message, so it is ours.
const attachmentNotFound = { statusCode: 404, error: "Attachment not found." } satisfies ItemRefusal;

// An uploaded file as the route read it: its name, its content type as the browser sent it, and its bytes.
type UploadedFile = { name: string; type: string; content: Buffer };

// A stored file ready to send back: its name, content type and key in the storage.
type DownloadableFile = { name: string; type: string; storageKey: string };

// Adds a link to an item (F25, legacy linkadd), under the owner rule, with its history line, in one transaction.
export async function addLink(
  db: DbWithTransactions,
  itemId: number,
  link: LinkCreate,
  actor: Actor,
): Promise<Attachment | ItemRefusal> {
  return runInTransaction(db, async (transaction) => {
    const item = await lockOwnItem(transaction, itemId, actor);
    if ("statusCode" in item) return item;
    const result = await transaction.query(
      `INSERT INTO attachments (record_type, record_id, kind, url, label, created_by)
       VALUES ('items', $1, 'link', $2, $3, $4) RETURNING ${attachmentJson} AS attachment`,
      [itemId, link.url, link.label || null, actor.memberId],
    );
    const added = toAttachment(result.rows[0].attachment);
    await writeHistory(transaction, itemId, actor.memberId, "link_added", "attachments", null, {
      id: added.id,
      url: added.url,
      label: added.label,
    });
    await markItemChanged(transaction, itemId, actor.memberId);
    return added;
  });
}

// Checks that an item exists and the owner rule lets the caller add a file to it, before the upload's bytes are
// read, so a refused caller never makes the server read up to 20 MB. addFile checks again under the row lock.
// Returns the refusal, or null when the upload may go on.
export async function checkFileUploadAllowed(db: DbWithTransactions, itemId: number, actor: Actor): Promise<ItemRefusal | null> {
  return runInTransaction(db, async (transaction) => {
    const item = await lockOwnItem(transaction, itemId, actor);
    return "statusCode" in item ? item : null;
  });
}

// Adds an uploaded file to an item (F25, legacy upload), under the owner rule: the bytes go to the storage under
// a new random key, then the row and its history line are saved in one transaction. A content type that is not
// a plain "type/subtype" is stored as application/octet-stream.
export async function addFile(
  db: DbWithTransactions,
  storage: FileStorage,
  itemId: number,
  file: UploadedFile,
  actor: Actor,
): Promise<Attachment | ItemRefusal> {
  return runInTransaction(db, async (transaction) => {
    const item = await lockOwnItem(transaction, itemId, actor);
    if ("statusCode" in item) return item;
    const storageKey = randomUUID();
    await storage.save(storageKey, file.content);
    const contentType = /^[\w.+-]+\/[\w.+-]+$/.test(file.type) ? file.type.toLowerCase() : "application/octet-stream";
    const result = await transaction.query(
      `INSERT INTO attachments (record_type, record_id, kind, name, storage_key, size_bytes, content_type, created_by)
       VALUES ('items', $1, 'file', $2, $3, $4, $5, $6) RETURNING ${attachmentJson} AS attachment`,
      [itemId, file.name, storageKey, file.content.length, contentType, actor.memberId],
    );
    const added = toAttachment(result.rows[0].attachment);
    await writeHistory(transaction, itemId, actor.memberId, "file_added", "attachments", null, { id: added.id, name: added.name });
    await markItemChanged(transaction, itemId, actor.memberId);
    return added;
  });
}

// Removes or restores a link or file (F25, legacy filedel and its undo), under the owner rule of its item.
// Removal only marks it deleted. Sending the stored state is not a change and writes nothing.
// Only items have attachments until requests come in slice 5.
export async function updateAttachment(
  db: DbWithTransactions,
  attachmentId: number,
  deleted: boolean,
  actor: Actor,
): Promise<Attachment | ItemRefusal> {
  return runInTransaction(db, async (transaction) => {
    const found = await transaction.query("SELECT record_id FROM attachments WHERE id = $1 AND record_type = 'items'", [attachmentId]);
    if (found.rows.length === 0) return attachmentNotFound;
    const itemId = Number(found.rows[0].record_id);
    const item = await lockOwnItem(transaction, itemId, actor);
    if ("statusCode" in item) return item.statusCode === 404 ? attachmentNotFound : item;
    const before = await transaction.query(
      `SELECT ${attachmentJson} AS attachment, deleted FROM attachments WHERE id = $1 FOR UPDATE`,
      [attachmentId],
    );
    const attachment = toAttachment(before.rows[0].attachment);
    if (before.rows[0].deleted === deleted) return attachment;
    await transaction.query("UPDATE attachments SET deleted = $2, updated_at = now() WHERE id = $1", [attachmentId, deleted]);
    const action = deleted ? "attachment_removed" : "attachment_restored";
    await writeHistory(transaction, itemId, actor.memberId, action, "attachments", null, { id: attachmentId, kind: attachment.kind });
    await markItemChanged(transaction, itemId, actor.memberId);
    return attachment;
  });
}

// Finds a file that can be downloaded: not removed, on an item that is not deleted (Q14: every signed-in
// member sees every item). Returns null when there is none.
export async function findDownloadableFile(db: Db, attachmentId: number): Promise<DownloadableFile | null> {
  const result = await db.query(
    `SELECT attachments.name, attachments.content_type, attachments.storage_key FROM attachments
     JOIN items ON items.id = attachments.record_id AND items.deleted_at IS NULL
     WHERE attachments.id = $1 AND attachments.record_type = 'items' AND attachments.kind = 'file'
       AND NOT attachments.deleted AND attachments.storage_key IS NOT NULL`,
    [attachmentId],
  );
  if (result.rows.length === 0) return null;
  const row = result.rows[0];
  return {
    name: String(row.name),
    type: row.content_type === null ? "application/octet-stream" : String(row.content_type),
    storageKey: String(row.storage_key),
  };
}
