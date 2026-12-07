import { createPool } from "./db";

// Fills the local database with three test users, one for each role.
// Safe to run again: users that already exist are left alone.
async function seedUsers() {
  const pool = createPool(process.env.DATABASE_URL ?? "postgres://app:app@localhost:5432/marketing");
  await pool.query(`
    INSERT INTO users (name, email, role) VALUES
      ('Asha Admin', 'asha@example.com', 'admin'),
      ('Manu Manager', 'manu@example.com', 'manager'),
      ('Mira Member', 'mira@example.com', 'member')
    ON CONFLICT (email) DO NOTHING
  `);
  await pool.end();
  console.log("seeded users");
}

await seedUsers();
