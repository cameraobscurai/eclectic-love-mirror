import { createRoot } from "react-dom/client";
import { ProductTile } from "../../src/components/collection/ProductTile";
import type { CollectionProduct } from "../../src/lib/phase3-catalog";

const image = {
  url: "http://frame-fixture.test/raw.png",
  altText: "Fixture chair",
  position: 0,
  isHero: true,
  inferredFilename: null,
};
const product: CollectionProduct = {
  id: "fit-fixture",
  title: "Fixture chair",
  slug: "fixture-chair",
  sourceUrl: "",
  categorySlug: "seating",
  displayCategory: "Seating",
  description: null,
  dimensions: "24 W x 30 H",
  stockedQuantity: "1",
  isCustomOrder: false,
  confidence: 1,
  needsManualReview: false,
  images: [image],
  primaryImage: image,
  imageCount: 1,
  publicReady: true,
  scrapedOrder: 0,
  subcategory: "lounge-chairs",
  ownerSiteRank: null,
  coverFramedUrl: "https://fixture.supabase.co/storage/v1/object/public/frames/chair-1200.webp",
};
createRoot(document.getElementById("root")!).render(
  <ul style={{ width: 340 }}>
    <ProductTile
      product={product}
      index={0}
      onOpen={() => {
        document.body.dataset.opened = "true";
      }}
    />
  </ul>,
);
