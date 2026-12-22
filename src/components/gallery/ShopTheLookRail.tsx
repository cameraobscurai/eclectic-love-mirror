import { useEffect, useMemo, useState } from "react";

import { Check, Plus } from "lucide-react";
import { withCdnWidth } from "@/lib/image-url";
import catalog from "@/data/inventory/current_catalog.json";
import { usePublishQuickViewCatalog } from "@/components/collection/quick-view-context";
import { getCollectionCatalog, type CollectionProduct } from "@/lib/phase3-catalog";
import { useInquiry } from "@/hooks/use-inquiry";
import { useQuickView } from "@/hooks/use-quick-view";

interface CatalogProduct {
  id: number | string;
  slug: string;
  title?: string;
  primaryImage?: { url?: string } | null;
  categorySlug?: string;
}

const PRODUCTS = (catalog as unknown as { products: CatalogProduct[] }).products;
const BY_SLUG = new Map(PRODUCTS.map((p) => [p.slug, p]));

interface ShopTheLookRailProps {
  slugs: string[];
}

export function ShopTheLookRail({ slugs }: ShopTheLookRailProps) {
  const { has, toggle } = useInquiry();
  const { open: openQuickView } = useQuickView();
  // The baked import paints instantly; the published catalog then replaces it
  // so the rail shows the same photos and names as the collection.
  const [bySlug, setBySlug] = useState(BY_SLUG);
  useEffect(() => {
    let alive = true;
    getCollectionCatalog()
      .then(({ products }) => {
        if (alive) setBySlug(new Map(products.map((p) => [p.slug, p as CatalogProduct])));
      })
      .catch(() => {
        /* the baked rail is already on screen */
      });
    return () => {
      alive = false;
    };
  }, []);
  const items = useMemo(
    () => slugs.map((s) => bySlug.get(s)).filter(Boolean) as CatalogProduct[],
    [slugs, bySlug],
  );
  // Publish the rail so Quick View can resolve a tile's slug and walk the
  // rail with prev/next. A gallery tile peeks — it never leaves the story.
  usePublishQuickViewCatalog(
    items as unknown as CollectionProduct[],
    items as unknown as CollectionProduct[],
  );
  if (items.length === 0) return null;

  return (
    <div className="mt-8 -mx-8 lg:-mx-12 px-8 lg:px-12 pt-6 border-t border-cream/10">
      <p className="text-[10px] uppercase tracking-[0.32em] text-cream/45 mb-4">SHOP THE LOOK</p>
      <ul className="flex gap-3 overflow-x-auto -mx-1 px-1 pb-2 snap-x">
        {items.map((p) => {
          const selected = has(String(p.id));
          return (
            <li key={p.id} className="shrink-0 w-[112px] snap-start">
              <button
                type="button"
                onClick={() => openQuickView(p.slug)}
                aria-label={`Quick view ${p.title ?? p.slug}`}
                className="block w-full aspect-[3/4] bg-[color-mix(in_oklab,var(--cream)_6%,var(--charcoal))] overflow-hidden focus:outline-none focus-visible:ring-1 focus-visible:ring-cream/40"
              >
                {p.primaryImage?.url && (
                  <img
                    src={withCdnWidth(p.primaryImage.url, 240)}
                    width={240}
                    height={320}
                    decoding="async"
                    alt={p.title ?? p.slug}
                    loading="lazy"
                    className="h-full w-full object-cover"
                  />
                )}
              </button>
              <button
                type="button"
                onClick={() => toggle(String(p.id))}
                aria-pressed={selected}
                className="mt-2 w-full inline-flex items-center justify-center gap-1.5 text-[9px] uppercase tracking-[0.22em] text-cream/65 hover:text-cream focus:outline-none focus-visible:ring-1 focus-visible:ring-cream/40 transition-colors"
              >
                {selected ? (
                  <>
                    <Check className="h-3 w-3" /> ADDED
                  </>
                ) : (
                  <>
                    <Plus className="h-3 w-3" /> INQUIRE
                  </>
                )}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
