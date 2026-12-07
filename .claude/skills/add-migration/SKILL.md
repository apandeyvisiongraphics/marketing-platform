---
name: add-migration
description: Add a database change as a new numbered SQL migration file. Use whenever a table or column must change.
---

# Add a migration

1. Look at `apps/server/migrations` and take the next number: `002_<what>.sql`, `003_<what>.sql`, and so on.
2. Write plain SQL in the new file, with a short comment at the top saying what it is for. Use constraints (`NOT NULL`, `UNIQUE`, `CHECK`, foreign keys) so the database protects the data.
3. Never edit or rename a migration that already exists. To fix a mistake, add a new migration.
4. Run `pnpm migrate`. It applies only new files and records them.
5. Run it a second time. It must print nothing and change nothing.
6. Update the seed data in `apps/server/src/seed.ts` if the new table needs test rows. Keep the seed safe to run twice.
7. Update the schemas in `packages/shared` if the API shape changed.
