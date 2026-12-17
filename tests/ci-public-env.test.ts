import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";

describe("CI public catalog environment", () => {
  it("removes empty optional secrets without dropping explicit overrides", () => {
    const result = execFileSync(
      "bash",
      [
        "scripts/audit/with-public-env.sh",
        process.execPath,
        "-e",
        "console.log(JSON.stringify([process.env.VITE_SUPABASE_URL, process.env.VITE_SUPABASE_PUBLISHABLE_KEY, process.env.VITE_SUPABASE_PROJECT_ID, process.env.KEEP_ME]))",
      ],
      {
        env: {
          ...process.env,
          VITE_SUPABASE_URL: "",
          VITE_SUPABASE_PUBLISHABLE_KEY: "explicit-test-override",
          VITE_SUPABASE_PROJECT_ID: "",
          KEEP_ME: "yes",
        },
        encoding: "utf8",
      },
    );
    expect(JSON.parse(result)).toEqual([null, "explicit-test-override", null, "yes"]);
  });
});
