import { buildApp } from "./app";
import { createPool } from "./db";

// Starts the server: connects to PostgreSQL, then listens on the configured port.
async function main() {
  const db = createPool(process.env.DATABASE_URL ?? "postgres://app:app@localhost:5432/marketing");
  const app = buildApp({ db, devAuth: process.env.DEV_AUTH === "true" });
  await app.listen({ port: Number(process.env.PORT ?? 3001), host: "0.0.0.0" });
}

main();
