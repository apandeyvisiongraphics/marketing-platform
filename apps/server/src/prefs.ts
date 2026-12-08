import { PrefsSchema, type Prefs } from "@platform/shared";
import type { Db } from "./db";

// Reads the saved view preferences of a login, or an empty object when it has saved none yet.
export async function readPrefs(db: Db, userId: number): Promise<Prefs> {
  const result = await db.query("SELECT prefs FROM user_prefs WHERE user_id = $1", [userId]);
  return PrefsSchema.parse({ prefs: result.rows[0]?.prefs ?? {} });
}

// Replaces the whole preferences object of a login, as legacy does, and returns what was saved.
export async function savePrefs(db: Db, userId: number, prefs: Prefs["prefs"]): Promise<Prefs> {
  await db.query(
    "INSERT INTO user_prefs (user_id, prefs) VALUES ($1, $2) ON CONFLICT (user_id) DO UPDATE SET prefs = EXCLUDED.prefs",
    [userId, JSON.stringify(prefs)],
  );
  return { prefs };
}
