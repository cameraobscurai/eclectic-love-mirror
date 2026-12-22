import { describe, expect, it } from "vitest";
import { approvedCoverSource, isFramedCoverStale, usesFramedCover } from "@/lib/cover-framed";
import {
  imagesRemovedSince,
  promoteToCover,
  resolveLeadId,
  sortByFamilyPosition,
  type FamilyImage,
} from "@/lib/family-cover";
import { mergeSubsetOrder } from "@/lib/reorder-subset";

const S = "https://x.supabase.co/storage/v1/object/public";
const SET = `${S}/incoming-photos/tablewear/glassware/HONEY%20Set.png`;
const COUPE = `${S}/incoming-photos/tablewear/glassware/HONEY%20Coupe.png`;
const img = (url: string, i: number): FamilyImage => ({
  url,
  position: i,
  isHero: i === 0,
  inferredFilename: null,
  altText: null,
});

describe("framed covers follow the real photo", () => {
  const meta = { srcUrl: SET, srcOrigin: "live-family-lead" };

  it("is stale once its source photo leaves the row (Honey, 22 Dec)", () => {
    expect(isFramedCoverStale(meta, [COUPE])).toBe(true);
    expect(isFramedCoverStale(meta, [])).toBe(true);
  });
  it("is not stale while the photo is still there, cache-buster or not", () => {
    expect(isFramedCoverStale(meta, [COUPE, `${SET}?v=3`])).toBe(false);
  });
  it("never calls a baked group shot stale", () => {
    expect(isFramedCoverStale({ srcUrl: SET, srcOrigin: "baked-group" }, [COUPE])).toBe(false);
    expect(isFramedCoverStale(null, [COUPE])).toBe(false);
  });
  it("renders tableware live but keeps its approved set photo", () => {
    expect(usesFramedCover("tableware")).toBe(false);
    expect(usesFramedCover("serveware")).toBe(false);
    expect(usesFramedCover("rugs")).toBe(false);
    expect(usesFramedCover("seating")).toBe(true);
    expect(approvedCoverSource("tableware", meta, [COUPE, SET])).toBe(SET);
    expect(approvedCoverSource("tableware", meta, [COUPE])).toBeNull();
    expect(approvedCoverSource("seating", meta, [SET])).toBeNull();
  });
});

describe("family landing piece", () => {
  it("follows the staff choice only inside the family", () => {
    expect(resolveLeadId("1", ["1", "2"], "2")).toBe("2");
    expect(resolveLeadId("1", ["1", "2"], "9")).toBe("1");
    expect(resolveLeadId("1", ["1", "2"], null)).toBe("1");
  });
  it("promotes a photo without duplicating it", () => {
    const out = promoteToCover([img(COUPE, 0), img(SET, 1)], SET);
    expect(out.map((i) => i.url)).toEqual([SET, COUPE]);
    expect(out.map((i) => i.isHero)).toEqual([true, false]);
  });
  it("leaves baked order alone until positions are saved", () => {
    const v = [{ id: "a" }, { id: "b" }, { id: "c" }];
    expect(sortByFamilyPosition(v, () => null)).toBe(v);
    const pos: Record<string, number> = { a: 3, b: 1, c: 2 };
    expect(sortByFamilyPosition(v, (id) => pos[id] ?? null).map((x) => x.id)).toEqual([
      "b",
      "c",
      "a",
    ]);
  });
});

describe("photos deleted after the bake", () => {
  const baked = "2026-08-14T08:52:04.748Z";
  it("reports only removals newer than the bake", () => {
    const archive = [
      { at: "2026-08-01T00:00:00Z", images: [`${S}/old.png`, COUPE] },
      { at: "2026-12-22T16:07:53Z", images: [SET, COUPE] },
    ];
    expect(imagesRemovedSince(archive, [COUPE], baked)).toEqual([SET]);
  });
  it("tolerates missing or malformed archives", () => {
    expect(imagesRemovedSince(null, [COUPE], baked)).toEqual([]);
    expect(imagesRemovedSince([{ at: 1 }, {}], [COUPE], baked)).toEqual([]);
  });
});

describe("sorting inside a subcategory", () => {
  const list = (s: string) => s.split("").map((id) => ({ id }));
  const str = (l: { id: string }[]) => l.map((i) => i.id).join("");

  it("moves only the subset, in the slots it already held", () => {
    // Capitals are benches scattered through all of Seating.
    expect(str(mergeSubsetOrder(list("aBcDeF"), list("FBD")))).toBe("aFcBeD");
  });
  it("is a plain reorder when nothing is filtered", () => {
    expect(str(mergeSubsetOrder(list("abc"), list("cab")))).toBe("cab");
  });
  it("refuses a subset that would drop or duplicate pieces", () => {
    expect(str(mergeSubsetOrder(list("abc"), list("az")))).toBe("abc");
    expect(str(mergeSubsetOrder(list("abc"), list("aa")))).toBe("abc");
  });
});
