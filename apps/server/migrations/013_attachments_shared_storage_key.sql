-- Lets several file rows share one stored file (spec F28): a duplicated item's files point at the same storage key
-- as the original's, and the trash purge removes a stored file only when no row uses its key any more.
-- The unique rule on storage_key becomes a plain index, so finding the rows of a key stays fast.
-- No existing data is changed, and every existing row stays valid.
ALTER TABLE attachments DROP CONSTRAINT attachments_storage_key_key;
CREATE INDEX attachments_storage_key_index ON attachments (storage_key);
