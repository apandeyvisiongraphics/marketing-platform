import pg from "pg";

// The only database ability the app needs: run one SQL query.
// Tests pass a small fake with the same shape instead of a real database.
export type Db = {
  query: (sql: string, values?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
};

// Opens a pool of connections to PostgreSQL using the given connection string.
export function createPool(connectionString: string): pg.Pool {
  return new pg.Pool({ connectionString });
}
