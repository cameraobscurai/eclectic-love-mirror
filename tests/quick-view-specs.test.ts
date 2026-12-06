import { describe, expect, it } from "vitest";
import { quickViewSpecs } from "../src/lib/quick-view-specs";

const lead = { dimensions: '4"Dia x 5.5"H', stockedQuantity: "300 available" };

describe("Quick View family specifications", () => {
  it("never presents the lead's measurements or stock while family members are loading", () => {
    const result = quickViewSpecs({ ...lead, familyId: "sage-glassware", variants: [] }, null);
    expect(result).toEqual({ isFamily: true, dimensions: null, stockedQuantity: null });
  });

  it("never presents the lead's measurements or stock for the full set", () => {
    const variants = [
      { id: "coupe", title: "Sage Coupe Glass", ...lead },
      {
        id: "woven",
        title: "Sage Woven Rocks Glass",
        dimensions: null,
        stockedQuantity: "250 available",
      },
    ];
    expect(quickViewSpecs({ ...lead, variants }, null)).toEqual({
      isFamily: true,
      dimensions: null,
      stockedQuantity: null,
    });
  });

  it("keeps a selected piece's own values, including missing dimensions", () => {
    expect(
      quickViewSpecs(
        { ...lead, familyId: "sage-glassware" },
        {
          dimensions: null,
          stockedQuantity: "250 available",
        },
      ),
    ).toEqual({ isFamily: true, dimensions: null, stockedQuantity: "250 available" });
  });

  it("preserves standalone measurements and availability", () => {
    expect(quickViewSpecs({ ...lead, variants: [] }, null)).toEqual({ isFamily: false, ...lead });
  });
});
