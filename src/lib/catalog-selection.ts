import type { CollectionProduct } from "@/lib/phase3-catalog";

export type CatalogMember = NonNullable<CollectionProduct["variants"]>[number];

/** Resolve an explicitly chosen member by RMS identity, never by array index. */
export function findCatalogMember(product: CollectionProduct, id: string | null | undefined) {
  return id ? (product.variants ?? []).find((member) => member.id === id) ?? null : null;
}

/** Contact and Style Brief need the actual item, not the rolled-up family card. */
export function indexInquiryProducts(products: CollectionProduct[]): Map<string, CollectionProduct> {
  const index = new Map<string, CollectionProduct>();
  for (const product of products) {
    if (!product.variants?.length) {
      index.set(String(product.id), product);
      continue;
    }
    for (const member of product.variants) {
      const primaryImage = member.imageUrl
        ? {
            url: member.imageUrl,
            position: 0,
            isHero: true,
            inferredFilename: null,
            altText: member.title,
          }
        : null;
      index.set(String(member.id), {
        ...product,
        id: member.id,
        title: member.title,
        description: member.description ?? null,
        dimensions: member.dimensions,
        stockedQuantity: member.stockedQuantity,
        images: primaryImage ? [primaryImage] : [],
        primaryImage,
        imageCount: primaryImage ? 1 : 0,
        variants: [],
      });
    }
  }
  return index;
}
