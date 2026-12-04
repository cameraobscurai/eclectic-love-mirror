import { describe, expect, it } from "vitest";
import catalog from "@/data/inventory/current_catalog.json";
import {
  mergeCollectionCatalog,
  type CatalogPayload,
  type CollectionProduct,
  type LiveOverlayRow,
} from "@/lib/phase3-catalog";
import { indexInquiryProducts } from "@/lib/catalog-selection";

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
      expect(actual.variants?.map((v) => v.id), p.slug).toEqual(p.variants?.map((v) => v.id));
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
    overlay.set(standalone.id, row({
      title: standalone.title,
      family_id: sage.familyId,
      family_title: "Sage Glassware",
      public_ready: true,
    }));
    const result = mergeCollectionCatalog(base, overlay, new Set());
    expect(result.products.some((p) => p.slug === standalone.slug)).toBe(false);
    expect(result.products.find((p) => p.slug === sage.slug)?.variants?.some(
      (v) => v.id === standalone.id,
    )).toBe(true);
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
});
