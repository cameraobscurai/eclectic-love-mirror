import type { CollectionProduct } from "./phase3-catalog";

type PieceSpecs = Pick<CollectionProduct, "dimensions" | "stockedQuantity">;
type QuickViewProduct = PieceSpecs &
  Pick<CollectionProduct, "variants"> & {
    familyId?: string | null;
  };

/** Family identity survives the first-paint projection even before members load. */
export function quickViewSpecs(product: QuickViewProduct, selected: PieceSpecs | null) {
  const isFamily = Boolean(product.familyId) || (product.variants?.length ?? 0) > 1;
  return {
    isFamily,
    dimensions: isFamily
      ? (selected?.dimensions ?? null)
      : (selected?.dimensions ?? product.dimensions),
    stockedQuantity: isFamily
      ? (selected?.stockedQuantity ?? null)
      : (selected?.stockedQuantity ?? product.stockedQuantity),
  };
}
