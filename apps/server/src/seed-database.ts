import type { Role } from "@platform/shared";
import type { Db } from "./db";
import { defaultAppSettings, defaultLists, defaultTemplates } from "./defaults";

// The dev login users and the team role each one gets (the dev seed, spec Q50).
// They are created only when the dev login is switched on (DEV_AUTH=true).
const devUsers: { name: string; email: string; role: Role }[] = [
  { name: "Asha Admin", email: "asha@example.com", role: "admin" },
  { name: "Manu Manager", email: "manu@example.com", role: "ops" },
  { name: "Mira Member", email: "mira@example.com", role: "member" },
];

// The colours the artifact gives new team members in turn.
const memberColors = ["#3f6b00", "#2f6f9f", "#8f5600", "#7b3fa0", "#b42318", "#0f766e", "#c2185b", "#475569"];

// Fills the database with the default lists, templates, quarters and settings,
// the first admin from the environment and, with DEV_AUTH=true, a team member for each dev user.
// Safe to run again: rows that already exist are left as they are.
export async function seedDatabase(db: Db, environment: Record<string, string | undefined>) {
  const firstAdmin = readFirstAdmin(environment);
  await seedLists(db);
  await seedTemplates(db);
  await seedQuarters(db);
  await seedAppSettings(db);
  await addUserIfMissing(db, firstAdmin.name, firstAdmin.email);
  await addTeamMemberIfMissing(db, firstAdmin.name, firstAdmin.email, "admin");
  if (environment.DEV_AUTH !== "true") return;
  for (const devUser of devUsers) {
    await addUserIfMissing(db, devUser.name, devUser.email);
    await addTeamMemberIfMissing(db, devUser.name, devUser.email, devUser.role);
  }
}

// Reads the first admin's name and email from the environment.
// Fails before anything is written when either one is missing (spec Q4).
function readFirstAdmin(environment: Record<string, string | undefined>) {
  const name = environment.FIRST_ADMIN_NAME?.trim();
  const email = environment.FIRST_ADMIN_EMAIL?.trim();
  if (!name || !email) {
    throw new Error("Set FIRST_ADMIN_NAME and FIRST_ADMIN_EMAIL in .env before running the seed.");
  }
  return { name, email };
}

// Adds the default value of every settings list, keeping the artifact's order.
async function seedLists(db: Db) {
  for (const [list, values] of Object.entries(defaultLists)) {
    for (const [position, value] of values.entries()) {
      await db.query(
        `INSERT INTO list_values (list, code, name, color, domain, area, sort_order)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (list, code) DO NOTHING`,
        [list, value.id, value.name, value.color ?? null, value.domain ?? null, value.area ?? null, position],
      );
    }
  }
}

// Adds each default project template, and its milestones only when the template is new,
// so an admin's later changes to the milestones are never undone.
async function seedTemplates(db: Db) {
  for (const [position, template] of defaultTemplates.entries()) {
    const inserted = await db.query(
      `INSERT INTO project_templates (code, name, kind, work_type, sort_order)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (code) DO NOTHING
       RETURNING code`,
      [template.id, template.name, template.kind, template.type, position],
    );
    if (inserted.rows.length === 0) continue;
    for (const [milestonePosition, [name, daysAfterStart]] of template.ms.entries()) {
      await db.query(
        `INSERT INTO project_template_milestones (template_code, position, name, days_after_start)
         VALUES ($1, $2, $3, $4)`,
        [template.id, milestonePosition, name, daysAfterStart],
      );
    }
  }
}

// Adds the current quarter and the next three, as the artifact shows when no quarters are saved yet.
async function seedQuarters(db: Db) {
  const existing = await db.query("SELECT 1 FROM quarters LIMIT 1");
  if (existing.rows.length > 0) return;
  let quarter = currentQuarterInIndia();
  for (let position = 0; position < 4; position++) {
    await db.query("INSERT INTO quarters (id, sort_order) VALUES ($1, $2)", [quarter, position]);
    quarter = nextQuarter(quarter);
  }
}

// Returns the quarter code (YYYY-Qn) of today's date in India time, the team's calendar.
function currentQuarterInIndia(): string {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
  const quarterNumber = Math.floor((Number(today.slice(5, 7)) - 1) / 3) + 1;
  return `${today.slice(0, 4)}-Q${quarterNumber}`;
}

// Returns the quarter after the given one, for example 2026-Q4 gives 2027-Q1.
function nextQuarter(quarter: string): string {
  const year = Number(quarter.slice(0, 4));
  const quarterNumber = Number(quarter.slice(6));
  return quarterNumber === 4 ? `${year + 1}-Q1` : `${year}-Q${quarterNumber + 1}`;
}

// Adds the default value of each app_settings key. A key that already has a value keeps it.
async function seedAppSettings(db: Db) {
  for (const [key, value] of Object.entries(defaultAppSettings)) {
    await db.query("INSERT INTO app_settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING", [
      key,
      JSON.stringify(value),
    ]);
  }
}

// Adds a login user with this email (trimmed) unless one already exists, ignoring capital letters,
// so the dev login can pick them.
async function addUserIfMissing(db: Db, name: string, email: string) {
  await db.query("INSERT INTO users (name, email) VALUES ($1, $2) ON CONFLICT ((lower(email))) DO NOTHING", [
    name,
    email.trim(),
  ]);
}

// Adds a team member with this email (trimmed) unless one already exists, ignoring capital letters.
// As in the artifact, the short name is the first word of the full name,
// and colour and order follow the team size.
async function addTeamMemberIfMissing(db: Db, fullName: string, email: string, role: Role) {
  const count = await db.query("SELECT count(*) AS total FROM team_members");
  const teamSize = Number(count.rows[0].total);
  await db.query(
    `INSERT INTO team_members (name, full_name, email, role, color, sort_order)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT ((lower(email))) DO NOTHING`,
    [fullName.split(/\s+/)[0], fullName, email.trim(), role, memberColors[teamSize % memberColors.length], teamSize + 1],
  );
}
