import type { CollectionProduct } from "@/lib/phase3-catalog";
import { imageKey } from "@/lib/family-cover";

export type CatalogMember = NonNullable<CollectionProduct["variants"]>[number];

/** TanStack's JSON search parser decodes an RMS ID such as ?v=2950 as a number. */
export function catalogMemberSearch(value: unknown): string | undefined {
  const key =
    typeof value === "string"
      ? value
      : typeof value === "number" && Number.isFinite(value)
        ? String(value)
        : "";
  return key ? key.slice(0, 80) : undefined;
}

/** Resolve an explicitly chosen member by RMS identity, never by array index. */
export function findCatalogMember(product: CollectionProduct, id: string | null | undefined) {
  return id ? ((product.variants ?? []).find((member) => member.id === id) ?? null) : null;
}

/** Gallery and member URLs can carry different cache versions or storage paths. */
export function findMemberImageIndex(product: CollectionProduct, member: CatalogMember): number {
  if (!member.imageUrl) return -1;
  const key = imageKey(member.imageUrl);
  return product.images.findIndex((image) => imageKey(image.url) === key);
}

/** Contact and Style Brief need the actual item, not the rolled-up family card. */
export function indexInquiryProducts(
  products: CollectionProduct[],
): Map<string, CollectionProduct> {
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
