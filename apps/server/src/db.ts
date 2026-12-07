import pg from "pg";

// The only database ability the app needs: run one SQL query.
// Tests pass a small fake with the same shape instead of a real database.
export type Db = {
  query: (sql: string, values?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
};

// A database that can also hand out one connection, which a transaction needs.
// pg.Pool has this shape; tests pass a fake with the same shape.
// release(true) closes a broken connection instead of returning it to the pool.
export type DbWithTransactions = Db & {
  connect: () => Promise<Db & { release: (closeConnection?: boolean) => void }>;
};

// Runs the work on one connection inside a transaction, so its statements are saved
// all together or not at all (spec section 5: a write and its history in one transaction).
// When the work fails, its error is the one thrown, even if the ROLLBACK fails too;
// a connection whose ROLLBACK failed is closed, so no later request gets a half-open transaction.
export async function runInTransaction<Result>(
  db: DbWithTransactions,
  work: (transaction: Db) => Promise<Result>,
): Promise<Result> {
  const connection = await db.connect();
  let rollbackFailed = false;
  try {
    await connection.query("BEGIN");
    const result = await work(connection);
    await connection.query("COMMIT");
    return result;
  } catch (error) {
    await connection.query("ROLLBACK").catch(() => {
      rollbackFailed = true;
    });
    throw error;
  } finally {
    connection.release(rollbackFailed);
  }
}

// Opens a pool of connections to PostgreSQL using the given connection string.
export function createPool(connectionString: string): pg.Pool {
  return new pg.Pool({ connectionString });
}
