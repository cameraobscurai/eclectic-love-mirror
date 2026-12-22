import { describe, expect, it, vi } from "vitest";
import { ADMIN_CATEGORIES, CATEGORY_SUBCATEGORIES } from "@/lib/admin-categories";
import { PARENT_SUBS } from "@/lib/collection-parents";
import { splitPlacement } from "@/lib/placement-patch";
import { publishNow, publishSoon } from "@/lib/publish-queue";
import { isPublishPending } from "@/lib/publish-pending";
import { legacyCategoryFor } from "@/lib/taxonomy-legacy";

describe("one answer for where a piece lives", () => {
  const pairs = Object.entries(PARENT_SUBS).flatMap(([p, subs]) =>
    subs.map((s) => [p, s.id] as const),
  );
  it.each(pairs)("%s / %s fills in a real old category", (parent, sub) => {
    const old = legacyCategoryFor(parent, sub);
    expect(ADMIN_CATEGORIES.map((c) => c.slug)).toContain(old?.category);
    if (old?.subcategory) {
      expect(CATEGORY_SUBCATEGORIES[old.category].map((s) => s.id)).toContain(old.subcategory);
    }
  });
  it("says nothing about a pair it does not know", () => {
    expect(legacyCategoryFor("nope", "nope")).toBeNull();
  });
});

describe("publish queue", () => {
  it("never lets a slow older publish land after a newer one", async () => {
    const landed: string[] = [];
    const slow = publishNow(async () => {
      await new Promise((r) => setTimeout(r, 40));
      landed.push("old");
    });
    const fast = publishNow(async () => void landed.push("new"));
    await Promise.all([slow, fast]);
    expect(landed).toEqual(["old", "new"]);
  });
  it("keeps going after a failure", async () => {
    await expect(publishNow(async () => Promise.reject(new Error("x")))).rejects.toThrow("x");
    await expect(publishNow(async () => "ok")).resolves.toBe("ok");
  });
  it("folds a burst of edits into one publish", async () => {
    vi.useFakeTimers();
    const publish = vi.fn(async () => {});
    publishSoon(publish);
    publishSoon(publish);
    publishSoon(publish);
    expect(isPublishPending()).toBe(true);
    await vi.advanceTimersByTimeAsync(2_000);
    vi.useRealTimers();
    await publishNow(async () => {});
    expect(publish).toHaveBeenCalledTimes(1);
    expect(isPublishPending()).toBe(false);
  });
});

describe("moving a piece", () => {
  const row = { collection_slug: "cocktail-bar", category_slug: "bars" };
  it("saves when only the category changed (Bar Carts, 22 Dec)", () => {
    expect(splitPlacement({ category_slug: "storage", title: "x" }, row)).toEqual({
      placement: { collection_slug: "cocktail-bar", category_slug: "storage" },
      rest: { title: "x" },
    });
  });
  it("leaves the place alone when it was not touched", () => {
    expect(splitPlacement({ title: "x" }, row)).toEqual({ placement: null, rest: { title: "x" } });
  });
  it("refuses half a pair out loud", () => {
    expect(() => splitPlacement({ collection_slug: "rugs", category_slug: "" }, row)).toThrow();
  });
});
