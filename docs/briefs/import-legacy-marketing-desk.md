# Brief: import the real Marketing Desk data (Q18)

Branch `feat/legacy-import`. Agent: data-migrator. The PR waits for the person (package.json changes).

## Source
- Export: `legacy/data/marketing-desk-full-<date>.json` (git-ignored, real data, never commit, never copy into tests).
  Shape: `{ app, schemaVersion, exportedAt, exportedBy, timezone, collections: { <name>: [{ id, data }] } }`.
  Collections: members, goals, items, requests, comments, notifs, checkins, updates, kpis, kpivals, seo, webhealth,
  chmetrics, config, trash. Today's file: members 7, goals 7, items 179, requests 0, comments 329, notifs 811,
  checkins 42, updates 1, kpis 31, kpivals 8, seo 5, webhealth 0, chmetrics 0, config 5, trash 0 (1,425).
  Not exported by design: `backups` and per-user prefs (the artifact database counts 1,489 with them).
- Emails: `legacy/data/member-emails.csv` with header `legacy_id,name,email` (git-ignored).
- No item or goal attachments exist in today's export; files are out of scope unless the export has some
  (then list them in the report as "not imported").

## Rules (SPEC Q18 L713, import rules L353–364, sections 4.1/4.2, DECISIONS)
- `''` → NULL; epoch ms → TIMESTAMPTZ; `goalId: "_adhoc"` → `is_ad_hoc`; health `off` → `blocked`, `done` → `on`.
- Every reference and `@{legacy-id}` mention is rewritten through `legacy_id`.
- Nested maps go to child tables (milestones, sub-tasks, routine log, history → `record_history` with `legacy_text`
  and parsed/unparsed status (Q23, Q42), check-in entries, `kpivals` → `kpi_values`).
- An imported member whose email matches the seeded first admin merges into that admin (Q47).
- Duplicate request numbers kept and logged (Q29). "Printology" → "Printnology".
- `trash` → `deleted_at` / `deleted_by`. Skip `backups`, `config/aibrief`, `config/aikpi`, `ckx/*`.
- Comments and updates always get an author.
- Never guess a column: if an old field has no home, list it in the report as "not imported" and in the PR.
  No new migration unless the person agrees.

## Script
- `apps/server/src/import-marketing-desk.ts`, script `"import:legacy"` in `apps/server/package.json`.
- Args: `<export.json> <emails.csv> [--apply]`. Uses `DATABASE_URL`.
- Refuses to run when the database name is `marketing` or `marketing_e2e`.
- Dry run by default (inside a transaction that is rolled back). `--apply` commits one transaction.
- Safe to run twice: `ON CONFLICT (legacy_id)`.
- Report: per collection, export count vs rows written; unparsed history lines; references to missing records;
  members without an email; skipped and not-imported data.

## Tests
- `apps/server/test/import-marketing-desk.test.ts` with a small made-up fixture (fake names and emails only).
- Covers: field mapping, run twice gives the same counts, refusal of `marketing`/`marketing_e2e`, `@{id}` mention
  rewrite, `_adhoc`, trash mapping, first-admin merge.
