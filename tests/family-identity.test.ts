import { describe, expect, it } from "vitest";
import catalog from "@/data/inventory/current_catalog.json";
import {
  mergeCollectionCatalog,
  type CatalogPayload,
  type CollectionProduct,
  type LiveOverlayRow,
} from "@/lib/phase3-catalog";
import {
  catalogMemberSearch,
  findCatalogMember,
  findMemberImageIndex,
  indexInquiryProducts,
} from "@/lib/catalog-selection";

const base = catalog as unknown as CatalogPayload;
const families = base.products.filter((p) => p.variants?.length);
const sage = families.find((p) => p.slug === "sage-glassware")!;
const row = (patch: Partial<LiveOverlayRow>): LiveOverlayRow => ({
  editorial_order: null,
  images: null,
  card_background_url: null,
  cover_focal_x: null,
  cover_focal_y: null,
  ...patch,
});
const familyRows = () =>
  new Map(
    sage.variants!.map((v, position) => [
      v.id,
      row({
        family_id: sage.familyId,
        family_title: "Sage Glassware",
        family_lead_rms_id: "2950",
        family_position: position,
        title: v.title,
        dimensions_raw: v.dimensions,
        images: v.imageUrl ? [v.imageUrl] : [],
        public_ready: true,
        quantity: v.id === "2951" ? 0 : 300,
      }),
    ]),
  );
const findSage = (overlay: Map<string, LiveOverlayRow>, deleted = new Set<string>()) =>
  mergeCollectionCatalog(base, overlay, deleted).products.find((p) => p.slug === sage.slug);

describe("family identity through publication", () => {
  it("preserves numeric RMS search IDs and legacy labels through URL validation", () => {
    expect(catalogMemberSearch(2950)).toBe("2950");
    expect(catalogMemberSearch("2951")).toBe("2951");
    expect(catalogMemberSearch("single-5")).toBe("single-5");
    expect(catalogMemberSearch({ id: "2950" })).toBeUndefined();
  });
  it("preserves every baked family title with legacy item-only overlays", () => {
    expect(families.length).toBeGreaterThan(0);
    const overlay = new Map<string, LiveOverlayRow>();
    for (const p of families) {
      for (const v of p.variants!) {
        overlay.set(v.id, row({ title: v.title, public_ready: true }));
      }
    }
    const merged = mergeCollectionCatalog(base, overlay, new Set());
    expect(merged.products).toHaveLength(base.products.length);
    for (const p of families) {
      const actual = merged.products.find((x) => x.slug === p.slug)!;
      expect(actual.title, p.slug).toBe(p.title);
      expect(
        actual.variants?.map((v) => v.id),
        p.slug,
      ).toEqual(p.variants?.map((v) => v.id));
    }
  });

  it("publishes a separate family name and changes its representative", () => {
    const result = findSage(familyRows())!;
    expect(result.title).toBe("Sage Glassware");
    expect(result.id).toBe("2950");
    expect(result.variants).toHaveLength(5);
    expect(result.variants?.filter((v) => v.isLead).map((v) => v.id)).toEqual(["2950"]);
  });

  it("keeps a family when its lead is hidden or deleted", () => {
    const overlay = familyRows();
    overlay.set("2950", { ...overlay.get("2950")!, public_ready: false });
    const hidden = findSage(overlay)!;
    const deleted = findSage(familyRows(), new Set(["2950"]))!;
    for (const actual of [hidden, deleted]) {
      expect(actual.title).toBe("Sage Glassware");
      expect(actual.id).not.toBe("2950");
      expect(actual.variants).toHaveLength(4);
      expect(actual.variants?.some((v) => v.id === "2950")).toBe(false);
    }
  });

  it("removes a family when no public members remain", () => {
    const overlay = familyRows();
    for (const [id, value] of overlay) {
      overlay.set(id, { ...value, public_ready: false });
    }
    expect(findSage(overlay)).toBeUndefined();
  });

  it("folds a newly assigned member into the family without a duplicate card", () => {
    const standalone = base.products.find((p) => !p.variants?.length)!;
    const overlay = familyRows();
    overlay.set(
      standalone.id,
      row({
        title: standalone.title,
        family_id: sage.familyId,
        family_title: "Sage Glassware",
        public_ready: true,
      }),
    );
    const result = mergeCollectionCatalog(base, overlay, new Set());
    expect(result.products.some((p) => p.slug === standalone.slug)).toBe(false);
    expect(
      result.products
        .find((p) => p.slug === sage.slug)
        ?.variants?.some((v) => v.id === standalone.id),
    ).toBe(true);
  });

  it("resolves every inquiry item separately, including a zero count", () => {
    const result = findSage(familyRows()) as CollectionProduct;
    const index = indexInquiryProducts([result]);
    expect(index.size).toBe(5);
    expect(index.get("2950")?.title).toMatch(/red wine/i);
    expect(index.get("2951")?.title).toMatch(/white wine/i);
    expect(index.get("2951")?.stockedQuantity).toBe("0 available");
    expect(index.get("2951")?.primaryImage?.url).toMatch(/white(?:%20|\+| )wine/i);
  });

  it("preserves every canonical family URL when the lead changes", () => {
    const result = findSage(familyRows())!;
    expect(result.slug).toBe(sage.slug);
    expect(result.sourceUrl).toBe(sage.sourceUrl);
  });

  it("keeps baked member photography when a sibling is the only live photo row", () => {
    const overlay = new Map([["2950", row({ images: ["https://example.com/opaque-new.jpg"] })]]);
    const result = findSage(overlay)!;
    const whiteWine = result.variants!.find((member) => member.id === "2951")!;
    expect(findMemberImageIndex(result, whiteWine)).toBeGreaterThanOrEqual(0);
  });

  it("advances a changed sibling's gallery photo version without editing the lead", () => {
    const overlay = familyRows();
    const lead = overlay.get("2950")!;
    const member = overlay.get("2951")!;
    const opaqueUrl = "https://example.supabase.co/storage/v1/object/public/photos/opaque.png?v=1";
    overlay.set("2950", { ...lead, images_version: 2_000_000_000 });
    overlay.set("2951", { ...member, images: [opaqueUrl], images_version: 2_000_000_010 });
    const result = findSage(overlay)!;
    const whiteWine = findCatalogMember(result, "2951")!;
    const galleryIndex = findMemberImageIndex(result, whiteWine);
    expect(galleryIndex).toBeGreaterThanOrEqual(0);
    expect(result.images[galleryIndex].url).toContain("v=2000000010");
    expect(whiteWine.imageUrl).toContain("v=2000000010");
    expect(new URL(whiteWine.imageUrl!).searchParams.getAll("v")).toHaveLength(1);
  });

  it("allows exact member selection when its image is unavailable", () => {
    const result = findSage(familyRows())!;
    const member = result.variants![1];
    member.imageUrl = null;
    expect(findCatalogMember(result, member.id)).toBe(member);
    expect(findMemberImageIndex(result, member)).toBe(-1);
    expect(indexInquiryProducts([result]).get(member.id)?.primaryImage).toBeNull();
  });

  it("does not erase standalone baked dimensions from a legacy null overlay", () => {
    const standalone = base.products.find((p) => !p.variants?.length && p.dimensions)!;
    const overlay = new Map([[standalone.id, row({ dimensions_raw: null })]]);
    const result = mergeCollectionCatalog(base, overlay, new Set());
    expect(result.products.find((p) => p.id === standalone.id)?.dimensions).toBe(
      standalone.dimensions,
    );
  });
});
