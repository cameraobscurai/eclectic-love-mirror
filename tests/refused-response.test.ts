import { describe, expect, it } from "vitest";
import { throwIfRefused } from "../src/lib/refused-response";

describe("refused saves", () => {
  it("become errors carrying the server's reason", async () => {
    await expect(
      throwIfRefused(new Response("Every piece needs a name.", { status: 400 })),
    ).rejects.toThrow("Every piece needs a name.");
  });

  it("leave successful results alone", async () => {
    await expect(throwIfRefused({ ok: true })).resolves.toBeUndefined();
    await expect(throwIfRefused(new Response("fine"))).resolves.toBeUndefined();
  });
});
