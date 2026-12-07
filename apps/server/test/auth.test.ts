import { describe, expect, it } from "vitest";
import { refuseDevLoginInProduction } from "../src/auth";

describe("refuseDevLoginInProduction", () => {
  // Dev login in production would let anyone sign in as anyone, so start-up must stop.
  it("refuses dev login when NODE_ENV is production", () => {
    expect(() => refuseDevLoginInProduction({ NODE_ENV: "production", DEV_AUTH: "true" })).toThrow(
      "DEV_AUTH=true is not allowed when NODE_ENV=production",
    );
  });

  // Production without dev login, and dev login outside production, must both start.
  it("allows production without dev login and dev login outside production", () => {
    expect(() => refuseDevLoginInProduction({ NODE_ENV: "production", DEV_AUTH: "false" })).not.toThrow();
    expect(() => refuseDevLoginInProduction({ NODE_ENV: "development", DEV_AUTH: "true" })).not.toThrow();
  });
});
