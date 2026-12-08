-- Makes an attachment's old artifact id unique per record instead of across the whole table (spec section 4.2, F25).
-- The artifact copies a request's link and file keys onto the item it becomes, so the same old id appears on both.
-- No existing data is changed, and every existing row stays valid.
ALTER TABLE attachments DROP CONSTRAINT attachments_legacy_id_key;
ALTER TABLE attachments ADD CONSTRAINT attachments_legacy_id_per_record_key UNIQUE (record_type, record_id, legacy_id);
