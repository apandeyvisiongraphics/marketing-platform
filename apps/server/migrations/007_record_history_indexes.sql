-- Indexes on record_history: find imported rows by their artifact id, which is not unique
-- (history keys repeat across records), and read one record's history quickly (slice 2).
CREATE INDEX record_history_legacy_id_index ON record_history (legacy_id);
CREATE INDEX record_history_record_index ON record_history (record_type, record_id);
