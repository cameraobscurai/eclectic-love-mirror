import { describe, expect, it } from "vitest";
import {
  isPublishPending,
  subscribePublishPending,
  syncPublishPending,
} from "@/lib/publish-pending";
import { publishNow } from "@/lib/publish-queue";

// 22 Dec: the header button stayed lit after a successful publish. The server's
// "unpublished changes" count was kept in the button, where a publish could not
// switch it off.
describe("header Publish button", () => {
  it("goes dark after publishing changes the server reported", async () => {
    let lit = false;
    const stop = subscribePublishPending((p) => (lit = p));
    expect(await syncPublishPending(async () => 12)).toBe(12);
    expect(lit).toBe(true);
    await publishNow(async () => {});
    expect(lit).toBe(false);
    stop();
  });

  it("ignores a count that was asked for before a publish finished", async () => {
    let answer!: (n: number) => void;
    const slow = syncPublishPending(() => new Promise<number>((r) => (answer = r)));
    await publishNow(async () => {});
    answer(12);
    expect(await slow).toBeNull();
    expect(isPublishPending()).toBe(false);
  });
});
