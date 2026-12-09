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
import { lockRequestById, markRequestChanged, requestRefusals, writeRequestHistory } from "./requests";

// The records that have links and files (F25): items and pipeline requests.
export type AttachmentRecordType = "items" | "requests";

// The history actions of a link or file change, written on its record.
type AttachmentAction = "link_added" | "file_added" | "attachment_removed" | "attachment_restored";

// The refusal of the attachment routes for an unknown link or file. The artifact has no such message, so it is ours.
const attachmentNotFound = { statusCode: 404, error: "Attachment not found." } satisfies ItemRefusal;

// An uploaded file as the route read it: its name, its content type as the browser sent it, and its bytes.
type UploadedFile = { name: string; type: string; content: Buffer };

// A stored file ready to send back: its name, content type and key in the storage.
type DownloadableFile = { name: string; type: string; storageKey: string };

// Adds a link to an item or request (F25, legacy linkadd), with its history line on the record, in one transaction.
// An item needs the owner rule, a request `pipeline`.
export async function addLink(
  db: DbWithTransactions,
  recordType: AttachmentRecordType,
  recordId: number,
  link: LinkCreate,
  actor: Actor,
): Promise<Attachment | ItemRefusal> {
  return runInTransaction(db, async (transaction) => {
    const refusal = await lockRecordForAttachments(transaction, recordType, recordId, actor);
    if (refusal) return refusal;
    const result = await transaction.query(
      `INSERT INTO attachments (record_type, record_id, kind, url, label, created_by)
       VALUES ($1, $2, 'link', $3, $4, $5) RETURNING ${attachmentJson} AS attachment`,
      [recordType, recordId, link.url, link.label || null, actor.memberId],
    );
    const added = toAttachment(result.rows[0].attachment);
    const details = { id: added.id, url: added.url, label: added.label };
    await recordAttachmentChange(transaction, recordType, recordId, actor.memberId, "link_added", details);
    return added;
  });
}

// Checks that an item or request exists and the caller may add a file to it, before the upload's bytes are read,
// so a refused caller never makes the server read up to 20 MB. addFile checks again under the row lock.
// Returns the refusal, or null when the upload may go on.
export async function checkFileUploadAllowed(
  db: DbWithTransactions,
  recordType: AttachmentRecordType,
  recordId: number,
  actor: Actor,
): Promise<ItemRefusal | null> {
  return runInTransaction(db, (transaction) => lockRecordForAttachments(transaction, recordType, recordId, actor));
}

// Adds an uploaded file to an item or request (F25, legacy upload): the bytes go to the storage under a new random
// key, then the row and its history line on the record are saved in one transaction. A content type that is not
// a plain "type/subtype" is stored as application/octet-stream.
export async function addFile(
  db: DbWithTransactions,
  storage: FileStorage,
  recordType: AttachmentRecordType,
  recordId: number,
  file: UploadedFile,
  actor: Actor,
): Promise<Attachment | ItemRefusal> {
  return runInTransaction(db, async (transaction) => {
    const refusal = await lockRecordForAttachments(transaction, recordType, recordId, actor);
    if (refusal) return refusal;
    const storageKey = randomUUID();
    await storage.save(storageKey, file.content);
    const contentType = /^[\w.+-]+\/[\w.+-]+$/.test(file.type) ? file.type.toLowerCase() : "application/octet-stream";
    const result = await transaction.query(
      `INSERT INTO attachments (record_type, record_id, kind, name, storage_key, size_bytes, content_type, created_by)
       VALUES ($1, $2, 'file', $3, $4, $5, $6, $7) RETURNING ${attachmentJson} AS attachment`,
      [recordType, recordId, file.name, storageKey, file.content.length, contentType, actor.memberId],
    );
    const added = toAttachment(result.rows[0].attachment);
    await recordAttachmentChange(transaction, recordType, recordId, actor.memberId, "file_added", { id: added.id, name: added.name });
    return added;
  });
}

// Removes or restores a link or file (F25, legacy filedel and its undo), with the rule of its record: the owner rule
// for an item, `pipeline` for a request. Removal only marks it deleted, so the stored file stays for the other rows
// that share it and for a restore. Sending the stored state is not a change and writes nothing.
export async function updateAttachment(
  db: DbWithTransactions,
  attachmentId: number,
  deleted: boolean,
  actor: Actor,
): Promise<Attachment | ItemRefusal> {
  return runInTransaction(db, async (transaction) => {
    const found = await transaction.query("SELECT record_type, record_id FROM attachments WHERE id = $1", [attachmentId]);
    if (found.rows.length === 0) return attachmentNotFound;
    const recordType = found.rows[0].record_type as AttachmentRecordType;
    const recordId = Number(found.rows[0].record_id);
    const refusal = await lockRecordForAttachments(transaction, recordType, recordId, actor);
    if (refusal) return refusal.statusCode === 404 ? attachmentNotFound : refusal;
    const before = await transaction.query(
      `SELECT ${attachmentJson} AS attachment, deleted FROM attachments WHERE id = $1 FOR UPDATE`,
      [attachmentId],
    );
    const attachment = toAttachment(before.rows[0].attachment);
    if (before.rows[0].deleted === deleted) return attachment;
    await transaction.query("UPDATE attachments SET deleted = $2, updated_at = now() WHERE id = $1", [attachmentId, deleted]);
    const action = deleted ? "attachment_removed" : "attachment_restored";
    await recordAttachmentChange(transaction, recordType, recordId, actor.memberId, action, { id: attachmentId, kind: attachment.kind });
    return attachment;
  });
}

// Finds a file that can be downloaded: not removed, on an item or request that is not deleted (Q14: every signed-in
// member sees every record). Returns null when there is none.
export async function findDownloadableFile(db: Db, attachmentId: number): Promise<DownloadableFile | null> {
  const result = await db.query(
    `SELECT name, content_type, storage_key FROM attachments
     WHERE id = $1 AND kind = 'file' AND NOT deleted AND storage_key IS NOT NULL
       AND ((record_type = 'items' AND EXISTS (SELECT 1 FROM items WHERE items.id = record_id AND items.deleted_at IS NULL))
         OR (record_type = 'requests'
           AND EXISTS (SELECT 1 FROM requests WHERE requests.id = record_id AND requests.deleted_at IS NULL)))`,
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

// Locks the item or request whose links and files change until the transaction ends, and checks the caller may
// change them: the owner rule for an item; for a request it must not be deleted, and the caller needs `pipeline`
// (SPEC:506). Returns the refusal, or null.
async function lockRecordForAttachments(
  db: Db,
  recordType: AttachmentRecordType,
  recordId: number,
  actor: Actor,
): Promise<ItemRefusal | null> {
  if (recordType === "items") {
    const item = await lockOwnItem(db, recordId, actor);
    return "statusCode" in item ? item : null;
  }
  if (!(await lockRequestById(db, recordId))) return requestRefusals.notFound;
  return actor.can.pipeline ? null : requestRefusals.change;
}

// Writes the history line of a link or file change on its item or request and marks the record changed by the caller.
async function recordAttachmentChange(
  db: Db,
  recordType: AttachmentRecordType,
  recordId: number,
  by: number,
  action: AttachmentAction,
  details: object,
) {
  if (recordType === "items") {
    await writeHistory(db, recordId, by, action, "attachments", null, details);
    await markItemChanged(db, recordId, by);
    return;
  }
  await writeRequestHistory(db, recordId, by, action, "attachments", null, details);
  await markRequestChanged(db, recordId, by);
}
