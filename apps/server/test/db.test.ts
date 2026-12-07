import { describe, expect, it } from "vitest";
import { runInTransaction, type Db, type DbWithTransactions } from "../src/db";

describe("runInTransaction", () => {
  // When the work fails and the ROLLBACK fails too, the work's error is still the one thrown,
  // and the broken connection is closed rather than returned to the pool.
  it("throws the work's error when the rollback also fails", async () => {
    const releases: (boolean | undefined)[] = [];
    // A connection that answers every statement except ROLLBACK, which fails as if the connection were lost.
    const query: Db["query"] = async (sql) => {
      if (sql === "ROLLBACK") throw new Error("connection lost");
      return { rows: [] };
    };
    const db: DbWithTransactions = {
      query,
      connect: async () => ({ query, release: (closeConnection) => releases.push(closeConnection) }),
    };
    // Work that fails, so the transaction has to roll back.
    const failingWork = async () => {
      throw new Error("the work failed");
    };
    await expect(runInTransaction(db, failingWork)).rejects.toThrow("the work failed");
    expect(releases).toEqual([true]);
  });
});
