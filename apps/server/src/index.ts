import { buildApp } from "./app";
import { refuseDevLoginInProduction } from "./auth";
import { createPool } from "./db";

// Starts the server: refuses dev login in production, connects to PostgreSQL,
// then listens on the configured port.
async function main() {
  refuseDevLoginInProduction(process.env);
  const db = createPool(process.env.DATABASE_URL ?? "postgres://app:app@localhost:5432/marketing");
  const app = buildApp({ db, devAuth: process.env.DEV_AUTH === "true" });
  await app.listen({ port: Number(process.env.PORT ?? 3001), host: "0.0.0.0" });
}

main();
