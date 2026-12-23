import { describe, expect, it } from "vitest";
import { createSaveQueue } from "../src/lib/save-queue";

const later = () => new Promise((resolve) => setTimeout(resolve, 5));

describe("photo save queue", () => {
  it("sends changes one at a time, in order", async () => {
    const log: string[] = [];
    const push = createSaveQueue<string>(
      async (v) => {
        log.push(`start ${v}`);
        await later();
        log.push(`end ${v}`);
      },
      async () => {},
    );
    await Promise.all([push("a"), push("b")]);
    expect(log).toEqual(["start a", "end a", "start b", "end b"]);
  });

  it("drops changes built on a refused save, then accepts new ones", async () => {
    const sent: string[] = [];
    let during: Promise<boolean> | undefined;
    const push = createSaveQueue<string>(
      async (v) => {
        sent.push(v);
        if (v === "bad") throw new Error("STALE: refused");
      },
      async () => {
        during = push("made while reloading");
        await later();
      },
    );
    const refused = push("bad");
    const waiting = push("waiting");
    await expect(refused).rejects.toThrow("refused");
    await expect(waiting).resolves.toBe(false);
    await expect(during).resolves.toBe(false);
    await expect(push("after")).resolves.toBe(true);
    expect(sent).toEqual(["bad", "after"]);
  });

  it("does not lock up when recovery itself fails", async () => {
    const push = createSaveQueue<string>(
      async (v) => {
        if (v === "bad") throw new Error("refused");
      },
      async () => {
        throw new Error("offline");
      },
    );
    await expect(push("bad")).rejects.toThrow("offline");
    await expect(push("next")).resolves.toBe(true);
  });
});
