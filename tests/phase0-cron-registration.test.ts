import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const vercel = JSON.parse(readFileSync(join(process.cwd(), "vercel.json"), "utf8")) as {
  crons?: Array<{ path: string; schedule: string }>;
};
const route = readFileSync(
  join(process.cwd(), "app", "api", "cron", "downgrade-expired", "route.ts"),
  "utf8",
);

describe("Phase 0 cron registration", () => {
  it("registers downgrade-expired as a daily cron", () => {
    expect(vercel.crons).toContainEqual({
      path: "/api/cron/downgrade-expired",
      schedule: "0 23 * * *",
    });
  });

  it("uses the shared fail-closed authorization guard", () => {
    expect(route).toContain("isAuthorizedCronRequest");
    expect(route).not.toContain("if (secret && auth !==");
  });
});
