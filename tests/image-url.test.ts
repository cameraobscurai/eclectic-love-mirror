import { describe, expect, it } from "vitest";
import { buildCdnSrcSet, withCdnWidth } from "../src/lib/image-url";

describe("public image sizing", () => {
  it("adds a width to Squarespace images that lack a format parameter", () => {
    const url = new URL(withCdnWidth("https://images.squarespace-cdn.com/content/glass.png", 480));
    expect(url.searchParams.get("format")).toBe("480w");
  });

  it("transforms public storage objects without losing their version", () => {
    const url = new URL(
      withCdnWidth(
        "https://example.supabase.co/storage/v1/object/public/photos/glass.png?v=7",
        600,
      ),
    );
    expect(url.pathname).toBe("/storage/v1/render/image/public/photos/glass.png");
    expect(url.searchParams.get("width")).toBe("600");
    expect(url.searchParams.get("quality")).toBe("80");
    expect(url.searchParams.get("resize")).toBe("contain");
    expect(url.searchParams.get("v")).toBe("7");
  });

  it("resizes existing render URLs once and preserves their quality", () => {
    const url = new URL(
      withCdnWidth(
        "https://example.supabase.co/storage/v1/render/image/public/photos/glass.png?width=1200&quality=72&format=origin",
        400,
      ),
    );
    expect(url.searchParams.getAll("width")).toEqual(["400"]);
    expect(url.searchParams.get("quality")).toBe("72");
    expect(url.searchParams.has("format")).toBe(false);
  });

  it("builds correctly labelled responsive widths for existing render URLs", () => {
    const set = buildCdnSrcSet(
      "https://example.supabase.co/storage/v1/render/image/public/photos/glass.png?width=1200",
      [240, 400, 600],
    );
    const entries = set.split(", ");
    expect(entries).toHaveLength(3);
    expect(entries.map((entry) => entry.split(" ")[1])).toEqual(["240w", "400w", "600w"]);
    expect(
      entries.map((entry) => new URL(entry.split(" ")[0] ?? "").searchParams.get("width")),
    ).toEqual(["240", "400", "600"]);
  });

  it("leaves local and unrelated image URLs untouched", () => {
    expect(withCdnWidth("/media/home/01-poster.jpg", 600)).toBe("/media/home/01-poster.jpg");
    expect(withCdnWidth("https://example.com/glass.png", 600)).toBe(
      "https://example.com/glass.png",
    );
    expect(buildCdnSrcSet("/media/home/01-poster.jpg", [400, 600])).toBe("");
  });
});
