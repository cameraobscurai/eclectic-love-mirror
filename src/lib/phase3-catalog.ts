// Client-safe catalog accessor. Reads a pre-baked JSON snapshot generated
// from the live `inventory_items` table (Lovable Cloud / Supabase) by
// `scripts/bake-catalog.mjs`. The owner's Current RMS export is the source
// of truth; this snapshot is what the Collection page renders on first paint.
//
// To regenerate after a fresh inventory import:
//   bun scripts/bake-catalog.mjs
//
// (The legacy `phase3_catalog.json` snapshot is kept on disk for archival
// reference but is no longer imported anywhere.)

import { isTestArtifact } from "@/lib/test-artifact";
import { approvedCoverSource, isFramedCoverStale, usesFramedCover } from "@/lib/cover-framed";
import {
  coverFirst,
  imageKey,
  mergeFamilyImages,
  promoteToCover,
  resolveLeadId,
  sortByFamilyPosition,
} from "@/lib/family-cover";
import { pickVariantPhotos } from "@/lib/variant-photos";
import { applyTombstones } from "@/lib/tombstones";

// NOTE: catalog JSON is dynamically imported below so it doesn't land in any
// route's eager chunk. The first call to getCollectionCatalog() pays the
// fetch + parse cost once; subsequent calls hit a module-level cache.

export interface CollectionImage {
  url: string;
  position: number;
  isHero: boolean;
  inferredFilename: string | null;
  altText: string | null;
}

export interface CollectionProduct {
  id: string;
  sourceUrl: string;
  slug: string;
  categorySlug: string;
  displayCategory: string;
  title: string;
  description: string | null;
  dimensions: string | null;
  stockedQuantity: string | null;
  isCustomOrder: boolean;
  confidence: number;
  needsManualReview: boolean;
  images: CollectionImage[];
  primaryImage: CollectionImage | null;
  imageCount: number;
  /** Per-product image cache-buster. Compact unix seconds derived from the
   *  inventory row's `updated_at` at bake time. Appended as `?v=…` to every
   *  Supabase storage URL so newly uploaded images displace stale browser
   *  cache the instant the row is touched, without invalidating images on
   *  unchanged products. */
  imagesVersion?: number;
  publicReady: boolean;
  scrapedOrder: number;
  subcategory: string | null;
  /** Owner-selected subcategory slug from inventory_items.subcategory_slug.
   *  Overrides keyword classification when it matches the parent's sub list. */
  ownerSubcategory?: string | null;
  /**
   * Owner-curated rank within the live eclectichive.com category page.
   * Lower = higher up in her grid. Null when the product is not on her
   * live site (newer scrapes, retired items, or placeholder titles).
   * Captured by scripts/capture-owner-site-order.mjs and joined at build
   * time. Used as the primary in-category sort key.
   */
  ownerSiteRank: number | null;
  /** Live-site category slug (e.g. "cocktail-bar") when matched to the
   *  Squarespace snapshot. Overrides keyword-based parent routing. */
  liveCategory?: string | null;
  /** Live-site subcategory labels (e.g. ["Cocktail Tables"]). */
  liveSubcategories?: string[];
  /** Variant rows collapsed under this family tile (e.g. Thistle Red Wine,
   *  Thistle Coupe…). Empty for standalone products. Populated by
   *  scripts/family-rollup.mjs at bake time. */
  variants?: Array<{
    id: string;
    title: string;
    dimensions: string | null;
    stockedQuantity: string | null;
    imageUrl?: string | null;
    /** Configurator label ("Single 5'", "Square Bar"). Null = unlabelled. */
    label?: string | null;
    /** True when the photo came from an explicit pointer, not convention. */
    pinned?: boolean;
    /** Photos on this option's own record. */
    photos?: string[];
    /** True for the family's display lead. */
    isLead?: boolean;
  }>;
  /** Configurator axis name ("Size", "Base"). Null = configurator off. */
  optionName?: string | null;
  /** AI-tagged primary material color, hex (e.g. "#8b6f4a"). Null when untagged. */
  colorHex?: string | null;
  /** Secondary dominant hex for patterned/multi-color items. */
  colorHexSecondary?: string | null;
  /** CIELAB L* 0–100 (0=black, 100=white). */
  colorLightness?: number | null;
  /** Hue 0–360. Null for neutrals (chroma < 8). */
  colorHue?: number | null;
  /** Chroma 0–130. */
  colorChroma?: number | null;
  /** Family bucket: black|charcoal|brown|tan|cream|white|grey|red|orange|yellow|green|blue|purple|pink|metallic-warm|metallic-cool|multi */
  colorFamily?: string | null;
  /** warm | neutral | cool */
  colorTemperature?: string | null;
  /** Pre-computed sort key (lower = darker / earlier). Null when untagged. */
  tonalRank?: number | null;
  /** True when AI and pixel-extract disagree, or owner flagged for review. */
  colorNeedsReview?: boolean;
  /** Editorial-curated order (lower = earlier within subcategory). Null = unranked. */
  editorialOrder?: number | null;
  /** Editorial backdrop URL for the collection tile. Sourced live from
   *  inventory_items.card_background_url. Null when no backdrop is set. */
  cardBackgroundUrl?: string | null;
  /** Admin-set focal point on the cover image, 0–1 normalized. When both
   *  are set, NormalizedProductImage skips silhouette measurement and uses
   *  these as the center of attention. Null = auto-measure. */
  coverFocalX?: number | null;
  coverFocalY?: number | null;
  /** Frame Studio derivative (1200w) composed on the 1500x1200 tile canvas.
   *  When present the tile renders it plainly, with no fit rule or
   *  measurement. Null = legacy render path. */
  coverFramedUrl?: string | null;
  /** DECLARED taxonomy (owner's spreadsheet), stored in
   *  inventory_items.collection_slug / category_slug. This is truth — no
   *  scoring, no keywords. Null = unassigned, product stays out of nav.
   *  `declaredCategory` is renamed to `categorySlug` once the legacy alias
   *  map dies with the Frame Studio Phase 5 solver delete. */
  collectionSlug?: string | null;
  declaredCategory?: string | null;
}

export interface CategoryFacet {
  slug: string;
  display: string;
  count: number;
}

export interface CatalogPayload {
  products: CollectionProduct[];
  facets: CategoryFacet[];
  total: number;
}

interface RawCatalog extends CatalogPayload {
  meta: {
    generatedAt: string;
    totalRecords: number;
    publicReadyCount: number;
    excludedCount: number;
    categoryDisplayOrder: string[];
  };
}

let cached: CatalogPayload | null = null;
let loadPromise: Promise<CatalogPayload> | null = null;
let cachedAt = 0;

/**
 * How long a merged catalog (baked JSON + published overlay) may be reused.
 *
 * In the browser this is effectively "forever" for one page view. On the
 * server the module lives for the whole worker lifetime, so an unbounded
 * memo meant a published photo reorder never appeared on SSR'd pages until
 * the worker recycled — the exact "I reordered, it saved, the site didn't
 * change" report. A short TTL keeps SSR cheap and still self-heals.
 */
const CATALOG_TTL_MS = 30_000;
/** A load still pending after this long is abandoned and started again. */
const LOAD_STUCK_MS = 5_000;
let loadStartedAt = 0;
/** Last catalog that really had the published snapshot in it. A slow moment
 *  should fall back to this, not to the bake. */
let lastPublished: CatalogPayload | null = null;
let baseCached: CatalogPayload | null = null;
let baseLoadPromise: Promise<CatalogPayload> | null = null;
let categoryDisplayOrder: string[] = [];

/**
 * Append `?v={imagesVersion}` to Supabase storage URLs only. Untouched URLs
 * (eclectichive.com sourceUrls, anything off-platform) pass through unchanged.
 * Idempotent: never double-appends if a `v=` param is already present.
 */
function bustUrl(url: string, version: number): string {
  if (!url || !version) return url;
  if (!url.includes("/storage/v1/")) return url;
  if (/[?&]v=/.test(url)) return url;
  return `${url}${url.includes("?") ? "&" : "?"}v=${version}`;
}

function bustImages(imgs: CollectionImage[], version: number): CollectionImage[] {
  if (!version) return imgs;
  return imgs.map((img) => ({ ...img, url: bustUrl(img.url, version) }));
}

/**
 * Baked-only catalog — zero network. Input to the published merge below and
 * the fallback when the snapshot can't be reached. Never paint from it
 * directly: it is as old as the last bake.
 */
export async function getCollectionCatalogBase(): Promise<CatalogPayload> {
  if (baseCached) return baseCached;
  if (baseLoadPromise) return baseLoadPromise;
  baseLoadPromise = import("@/data/inventory/current_catalog.json").then((mod) => {
    const raw = ((mod as { default?: RawCatalog }).default ?? mod) as RawCatalog;
    categoryDisplayOrder = raw.meta.categoryDisplayOrder;
    const products = raw.products
      .filter((p) => p.publicReady !== false)
      .map((p) => {
        const v = p.imagesVersion ?? 0;
        const images = v ? bustImages(p.images, v) : p.images;
        return { ...p, images, primaryImage: images[0] ?? null };
      });
    baseCached = { products, facets: raw.facets, total: products.length };
    return baseCached;
  });
  return baseLoadPromise;
}

/**
 * Longest the first paint may wait for the published snapshot. This is an
 * outage guard, not a speed budget: a freshly started worker needs a second or
 * two, and giving up on it paints August's photos and then swaps them.
 */
const FIRST_PAINT_WAIT_MS = 4_000;

/**
 * First-paint projection of the PUBLISHED catalog.
 *
 * This used to project the baked snapshot and let the client swap the live data
 * in afterwards. That made every fresh load open on the bake: replaced photos,
 * old names, old order, missing new pieces, then a visible jump to the truth.
 * The product page always read the published catalog, so the two disagreed.
 * Now both read the same thing. The bake is only the fallback when the
 * snapshot is slow or unreachable, so the page can never hang on it.
 *
 * The /collection loader's return value is serialized into the HTML document
 * for hydration, so every byte here is downloaded twice — once as HTML, once
 * as the JS chunk the client loads anyway. `images[]`, `variants[]`,
 * `sourceUrl` and `description` are ~40% of the catalog and none of them are
 * read during the grid's first render; they arrive with the full catalog
 * post-mount.
 *
 * Anything the grid paints on first render MUST stay in this projection, or
 * SSR and the first client render disagree and React discards the tree.
 */
export async function getCollectionCatalogFirstPaint(): Promise<CatalogPayload> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const published = await Promise.race([
    getCollectionCatalog().catch(() => null),
    new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), FIRST_PAINT_WAIT_MS);
    }),
  ]);
  clearTimeout(timer);
  const base = published ?? lastPublished ?? (await getCollectionCatalogBase());
  const products = base.products.map((p) => {
    const { images: _images, variants: _variants, sourceUrl: _src, description: _d, ...rest } = p;
    return {
      ...rest,
      sourceUrl: "",
      description: null,
      images: [],
      variants: [],
    } as CollectionProduct;
  });
  return { products, facets: base.facets, total: base.total };
}

export async function getCollectionCatalog(): Promise<CatalogPayload> {
  if (cached && Date.now() - cachedAt < CATALOG_TTL_MS) return cached;
  if (cached) {
    cached = null;
    loadPromise = null;
  }
  // A worker can be torn away from the request that started this load, leaving
  // a promise that never settles. Don't let later visitors wait on it.
  if (loadPromise && Date.now() - loadStartedAt < LOAD_STUCK_MS) return loadPromise;
  loadStartedAt = Date.now();
  loadPromise = (async () => {
    // Side by side: on a cold worker each of these is a good part of a second.
    const [base, snapshot] = await Promise.all([getCollectionCatalogBase(), fetchLiveOverlay()]);

    // LIVE overlay — admin edits (reorder, image uploads/reorder, cover
    // swaps, card backgrounds) write to DB and show up on the next site load
    // without re-baking the JSON snapshot. Keyed by rms_id since baked
    // products may use the RMS id as their primary id.
    const { map: overlay, deleted } = snapshot;

    // Filename-level identity so the same photo under a different signed /
    // versioned URL is not duplicated inside a family tile.
    //
    // Re-uploads through the admin land in squarespace-mirror with a hex
    // prefix and underscore separators ("593a2c94135d-FLORENCE_Lantern_2.png")
    // while the baked copy keeps the original name ("FLORENCE Lantern 2.png").
    // Without normalising both, a family tile shows the same photo twice —
    // which is exactly what /collection/florence-weathered-zinc-lantern did.
    // Filename identity, detail-shot demotion and family cover precedence all
    // live in @/lib/family-cover so they are fixture-testable.

    const products = base.products
      .map((p) => {
        const live = overlay.get(p.id);
        const members = p.variants ?? [];
        const hasFamily = members.length > 0;
        if (!live && !hasFamily) return p;
        const eo =
          live?.editorial_order !== undefined && live?.editorial_order !== null
            ? live.editorial_order
            : (p.editorialOrder ?? null);

        // Live images win when the row has a non-empty array. Empty/null
        // falls back to baked so legacy rows with `images = '{}'` don't
        // blank their tiles.
        const liveImages = live?.images;
        let baseImages: CollectionImage[] =
          Array.isArray(liveImages) && liveImages.length > 0
            ? liveImages.map((url, i) => ({
                url,
                position: i,
                isHero: i === 0,
                inferredFilename: null,
                altText: null,
              }))
            : p.images;

        // FAMILY TILES (tableware collections like EDEN): the baked tile merges
        // photos from every variant row, but the overlay is keyed per RMS row.
        // Without this, a family tile would collapse to just the lead row's
        // single photo — which is exactly why only one image showed publicly.
        // Rebuild the merged set: group/"Set" shots from the bake (never owned
        // by a variant row) first, then each member's live images in order.
        let variantsOut = members;
        let leadRow = live;
        if (hasFamily) {
          const memberIds = [p.id, ...members.map((v) => v.id)];
          const removed = new Set<string>();
          const liveMemberUrls: string[] = [];
          let anyLive = false;
          for (const id of memberIds) {
            const row = overlay.get(id);
            for (const u of row?.removed_images ?? []) removed.add(imageKey(u));
            if (!row || !Array.isArray(row.images) || row.images.length === 0) continue;
            anyLive = true;
            for (const u of row.images) liveMemberUrls.push(u);
          }
          if (anyLive) {
            // "Landing piece" from the family board. The tile keeps its baked
            // id and slug; only the photo it leads with follows the choice.
            leadRow = overlay.get(resolveLeadId(p.id, memberIds, live?.family_lead_rms_id)) ?? live;
            baseImages = mergeFamilyImages(
              {
                leadImages: Array.isArray(leadRow?.images) ? leadRow.images : [],
                // A photo staff deleted after the bake must not come back
                // from the baked copy of the group shot.
                bakedImages: p.images.filter((img) => !removed.has(imageKey(img.url))),
                memberImages: liveMemberUrls,
                variantCoverUrls: members.map((v) => v.imageUrl ?? ""),
              },
              { leadCoverWins: true },
            );

            const picks = pickVariantPhotos(
              members.map((v) => {
                const row = overlay.get(v.id);
                return {
                  id: v.id,
                  title: row?.title ?? v.title,
                  photos: Array.isArray(row?.images) ? row.images : [],
                  pinned: row?.variant_cover_url,
                };
              }),
            );
            variantsOut = members.map((v) => {
              const row = overlay.get(v.id);
              const rowImages = Array.isArray(row?.images) ? row.images : [];
              // PINNED beats convention. The pointer is only honoured while the
              // photo is still on that row — a removed photo falls back to AUTO
              // rather than rendering a dead URL.
              const pinnedKey = row?.variant_cover_url ? imageKey(row.variant_cover_url) : null;
              const pinned = pinnedKey
                ? rowImages.find((u) => imageKey(u) === pinnedKey)
                : undefined;
              return {
                ...v,
                title: row?.title ?? v.title,
                dimensions: row?.dimensions_raw ?? v.dimensions,
                stockedQuantity: stockText(row, v.stockedQuantity),
                imageUrl: rowImages.length > 0 ? (picks.get(v.id) ?? null) : (v.imageUrl ?? null),
                photos: rowImages,
                label: row?.variant_label ?? v.label ?? null,
                pinned: !!pinned,
              };
            });
            variantsOut = sortByFamilyPosition(
              variantsOut,
              (id) => overlay.get(id)?.family_position ?? null,
            );
          }
        }

        // Owner-approved family cover: the Luna joint two-chair cutout lives on
        // the lead RMS row as `LUNA 0.png`. It is also the Taupe row's first
        // image, so the generic family merge classifies it as variant-owned.
        // Promote that exact original after merging so neither a detail shot nor
        // a single-chair variant can replace the joint family cover.
        if (p.slug === "luna-arcing-dining-chairs") {
          const isJointCover = (url: string) =>
            /(?:^|\/)LUNA(?:%20|\+|\s)0\.png(?:\?|$)/i.test(url);
          const jointCover =
            baseImages.find((img) => isJointCover(img.url)) ??
            (overlay.get(p.id)?.images ?? []).find(isJointCover);
          if (jointCover) {
            const promoted =
              typeof jointCover === "string"
                ? {
                    url: jointCover,
                    position: 0,
                    isHero: true,
                    inferredFilename: null,
                    altText: p.title,
                  }
                : jointCover;
            baseImages = [promoted, ...baseImages.filter((img) => !isJointCover(img.url))].map(
              (img, index) => ({ ...img, position: index, isHero: index === 0 }),
            );
          }
        }

        // NOTE: AI-upscaled covers are intentionally NOT used as the hero image.
        // The upscaler baked in opaque backdrops and invented cast shadows, which
        // read as grey boxes next to the transparent cutouts everywhere else.
        // The original product photo is the source of truth for slot 0.

        baseImages = coverFirst(baseImages);
        baseImages = promoteToCover(baseImages, leadRow?.cover_source_url);
        // Live edit time beats bake time. Frozen busters were how a re-uploaded
        // photo at the same URL kept serving the old bytes.
        const v = Math.max(live?.images_version ?? 0, p.imagesVersion ?? 0);
        const images = v ? bustImages(baseImages, v) : baseImages;
        return {
          ...p,
          editorialOrder: eo,
          cardBackgroundUrl: live?.card_background_url ?? p.cardBackgroundUrl ?? null,
          coverFocalX: live?.cover_focal_x ?? p.coverFocalX ?? null,
          coverFocalY: live?.cover_focal_y ?? p.coverFocalY ?? null,
          coverFramedUrl: usesFramedCover(p.categorySlug)
            ? leadRow
              ? (leadRow.cover_framed_url ?? null)
              : (p.coverFramedUrl ?? null)
            : null,
          collectionSlug: live?.collection_slug ?? p.collectionSlug ?? null,
          declaredCategory: live?.category_slug ?? p.declaredCategory ?? null,
          // TEXT FIELDS — these used to be applied only to products that were
          // created after the last bake, so an admin edit to an EXISTING
          // product's name, notes, dimensions or stock never reached the live
          // site until someone re-ran scripts/bake-catalog.mjs. That is the
          // "I saved it and the site didn't change" report. Overlay wins when
          // the row has a value; baked stays the fallback.
          // Family tile: p.id is one MEMBER row, so live.title is that member's
          // name. The tile carries the family name; variants keep member titles.
          title: hasFamily ? (live?.family_title ?? p.title) : (live?.title ?? p.title),
          description: live?.description ?? p.description ?? null,
          dimensions: live?.dimensions_raw ?? p.dimensions ?? null,
          stockedQuantity: stockText(live, p.stockedQuantity ?? null),
          // Hiding a piece has to reach the public site too; the baked filter
          // runs before this merge, so without an override an unpublish only
          // took effect at the next bake. Filtered immediately below.
          publicReady: live?.public_ready ?? p.publicReady,
          images,
          primaryImage: images[0] ?? null,
          imageCount: images.length,
          variants: variantsOut,
          // Axis override: turning a family on in /admin/variants must reach the
          // site at Publish, not only at the next bake.
          optionName: live?.family_option_name ?? p.optionName ?? null,
          ownerSubcategory: live?.subcategory_slug ?? p.ownerSubcategory ?? null,
        };
      })
      .filter((p) => p.publicReady !== false && !isTestArtifact({ title: p.title, id: p.id }));

    // Products added since the last bake exist only in the overlay. Append
    // them so /admin → New product → Publish is enough to go live.
    //
    // "known" must also cover variant rows folded into family tiles at bake
    // time — they are public-ready with images, so without this they would
    // reappear as duplicate standalone tiles.
    const known = new Set<string>();
    for (const p of base.products) {
      known.add(p.id);
      for (const v of p.variants ?? []) known.add(v.id);
    }

    const additions: CollectionProduct[] = [];
    for (const [rmsId, live] of overlay) {
      if (known.has(rmsId)) continue;
      if (isTestArtifact({ title: live.title, rms_id: rmsId })) continue;
      if (live.public_ready !== true) continue;
      if (!live.title || !live.category) continue;
      const urls = Array.isArray(live.images) ? live.images : [];
      const imgs: CollectionImage[] = urls.map((url, i) => ({
        url,
        position: i,
        isHero: i === 0,
        inferredFilename: null,
        altText: null,
      }));
      if (imgs.length === 0) continue;
      additions.push({
        id: rmsId,
        sourceUrl: "",
        slug: live.slug ?? rmsId,
        categorySlug: live.category,
        displayCategory:
          base.facets.find((f) => f.slug === live.category)?.display ?? live.category,
        title: live.title,
        description: live.description ?? null,
        dimensions: live.dimensions_raw ?? null,
        stockedQuantity: stockText(live),
        isCustomOrder: false,
        confidence: 1,
        needsManualReview: false,
        images: imgs,
        primaryImage: imgs[0],
        imageCount: imgs.length,
        publicReady: true,
        scrapedOrder: Number.MAX_SAFE_INTEGER,
        subcategory: null,
        ownerSubcategory: live.subcategory_slug ?? null,
        ownerSiteRank: null,
        editorialOrder: live.editorial_order ?? null,
        cardBackgroundUrl: live.card_background_url ?? null,
        coverFocalX: live.cover_focal_x ?? null,
        coverFocalY: live.cover_focal_y ?? null,
        coverFramedUrl: usesFramedCover(live.category) ? (live.cover_framed_url ?? null) : null,
        collectionSlug: live.collection_slug ?? null,
        declaredCategory: live.category_slug ?? null,
      });
    }

    const all = additions.length > 0 ? [...products, ...additions] : products;
    const facets =
      additions.length > 0
        ? base.facets.map((f) => ({
            ...f,
            count: f.count + additions.filter((a) => a.categorySlug === f.slug).length,
          }))
        : base.facets;

    // Tombstones last: suppression must see the merged tile AND its merged
    // variants[], and a tombstoned lead promotes its next surviving sibling.
    const live = applyTombstones(all, deleted);

    cached = { products: live, facets, total: live.length };
    cachedAt = Date.now();
    if (overlay.size > 0) lastPublished = cached;
    return cached;
  })();
  return loadPromise;
}

/** Stock text for a tile/PDP. The owner types a plain number in the admin;
 *  only `quantity_label` was ever read, so her count never appeared. Label
 *  wins when set, the number is the fallback. */
export function stockText(
  row: { quantity_label?: string | null; quantity?: number | null } | null | undefined,
  fallback: string | null = null,
): string | null {
  if (!row) return fallback;
  // A bare number in the label ("1") reads as a mystery on the product page.
  // Any real sentence ("Made to order", "2 in stock") passes through as-is.
  if (row.quantity_label) {
    const bare = row.quantity_label.trim();
    return /^\d+$/.test(bare) ? `${Number(bare)} available` : bare;
  }
  if (typeof row.quantity === "number" && row.quantity > 0) {
    return `${row.quantity} available`;
  }
  return fallback;
}

type LiveOverlayRow = {
  editorial_order: number | null;
  images: string[] | null;
  card_background_url: string | null;
  cover_focal_x: number | null;
  cover_focal_y: number | null;
  /** Owner-selected subcategory (inventory_items.subcategory_slug). */
  subcategory_slug?: string | null;
  /** Identity fields — present only in overlays published after 2026-08-06.
   *  Used to render products added since the last catalog bake. */
  title?: string | null;
  slug?: string | null;
  category?: string | null;
  description?: string | null;
  dimensions_raw?: string | null;
  quantity?: number | null;
  quantity_label?: string | null;
  public_ready?: boolean | null;
  /** Frame Studio derivative (1200w). */
  cover_framed_url?: string | null;
  /** Declared taxonomy — owner truth, carried through publish. */
  collection_slug?: string | null;
  category_slug?: string | null;
  /** Pinned variant photo + configurator label. Absent/null = AUTO. */
  variant_cover_url?: string | null;
  variant_label?: string | null;
  /** Configurator axis for the family this row belongs to. Carried on the
   *  overlay so /admin/variants goes live at Publish instead of waiting for
   *  the next bake — option_name lives on product_families, which the baked
   *  catalog only reads at bake time. */
  family_option_name?: string | null;
  /** product_families.title, so a family rename reaches the tile at Publish. */
  family_title?: string | null;
  /** product_families.lead_rms_id: the member whose first photo leads the tile. */
  family_lead_rms_id?: string | null;
  /** Order of this piece inside its family. Null = baked order. */
  family_position?: number | null;
  /** Approved tile photo for categories that render live, not framed. */
  cover_source_url?: string | null;
  /** Photos taken off this row since the last bake. */
  removed_images?: string[] | null;
  /** Epoch seconds of the row's last edit, carried by overlays published
   *  after 2026-08-12. Wins over the bake-time `imagesVersion` so a photo
   *  re-uploaded at the SAME storage URL busts CDN cache immediately. */
  images_version?: number | null;
};

async function fetchLiveOverlay(): Promise<{
  map: Map<string, LiveOverlayRow>;
  /** rms_ids / row ids deleted since the last bake, carried by the published
   *  snapshot. See src/lib/tombstones.ts. */
  deleted: Set<string>;
}> {
  const map = new Map<string, LiveOverlayRow>();
  const deleted = new Set<string>();

  // Fast path: single request for the published overlay snapshot written
  // by /admin/photos → Publish. One JSON fetch, CDN-cacheable, no pagination.
  // Cache "snapshot missing" in sessionStorage so we don't spam 400s on
  // every route change until an admin clicks Publish for the first time.
  const MISSING_KEY = "eh:overlay-missing";
  const missing =
    typeof sessionStorage !== "undefined" && sessionStorage.getItem(MISSING_KEY) === "1";
  if (!missing) {
    try {
      const base = (import.meta as unknown as { env?: Record<string, string | undefined> }).env
        ?.VITE_SUPABASE_URL;
      if (base) {
        // Resolve manifest pointer first, then fetch the immutable overlay blob.
        // Manifest is tiny + short-TTL; blob is immutable + long-TTL.
        const manRes = await fetch(
          `${base}/storage/v1/object/public/squarespace-mirror/catalog/manifest.json?t=${Math.floor(Date.now() / 60000)}`,
          { cache: "no-cache" },
        );
        if (manRes.ok) {
          const manifest = (await manRes.json()) as { overlayKey?: string };
          if (manifest.overlayKey) {
            const res = await fetch(
              // No `cache` option here. Cloudflare throws on "force-cache", which
              // sent every SERVER read past the snapshot to the raw database,
              // so product pages and the grid showed different photos. The blob
              // is immutable with a one-year max-age, so browsers cache it anyway.
              `${base}/storage/v1/object/public/squarespace-mirror/${manifest.overlayKey}`,
            );
            if (res.ok) {
              const payload = (await res.json()) as {
                overlay: Record<string, LiveOverlayRow>;
                deleted?: string[];
              };
              if (payload && payload.overlay) {
                for (const [rmsId, row] of Object.entries(payload.overlay)) {
                  map.set(rmsId, row);
                }
                for (const id of payload.deleted ?? []) deleted.add(id);
                return { map, deleted };
              }
            }
          }
        } else if (typeof sessionStorage !== "undefined") {
          sessionStorage.setItem(MISSING_KEY, "1");
        }
      }
    } catch {
      /* fall through to paginated live query */
    }
  }

  // Fallback: paginated live query. Used until the first Publish runs, or
  // if the snapshot fetch fails.
  try {
    const { supabase } = await import("@/integrations/supabase/client");
    const PAGE = 1000;
    let from = 0;

    // Family axes (85 rows). product_families is public-readable for exactly
    // this: option_name is display metadata, and without it the fallback path
    // would leave every configurator dark until the next Publish.
    const famAxis = new Map<string, string | null>();
    const famTitle = new Map<string, string | null>();
    try {
      const { data: fams } = await supabase
        .from("product_families")
        .select("id, option_name, title");
      for (const f of (fams ?? []) as Array<{
        id: string;
        option_name: string | null;
        title: string | null;
      }>) {
        famAxis.set(f.id, f.option_name ?? null);
        famTitle.set(f.id, f.title ?? null);
      }
    } catch {
      /* non-fatal: baked optionName stays the fallback */
    }

    for (;;) {
      const { data, error } = await supabase
        .from("inventory_items")
        .select(
          "rms_id, editorial_order, images, card_background_url, cover_focal_x, cover_focal_y, title, slug, category, description, dimensions_raw, quantity, quantity_label, public_ready, subcategory_slug, cover_framed_url, collection_slug, category_slug, variant_cover_url, variant_label, family_id, family_position, cover_framed_meta, updated_at",
        )
        // Without an order, a second page can repeat or skip rows.
        .order("id")
        .range(from, from + PAGE - 1);
      if (error) throw error;
      if (!data || data.length === 0) break;
      for (const row of data as Array<
        {
          rms_id: string;
          family_id?: string | null;
          updated_at?: string | null;
          cover_framed_meta?: unknown;
        } & LiveOverlayRow
      >) {
        if (row.rms_id) {
          map.set(row.rms_id, {
            editorial_order: row.editorial_order,
            images: row.images,
            card_background_url: row.card_background_url,
            cover_focal_x: row.cover_focal_x,
            cover_focal_y: row.cover_focal_y,
            title: row.title,
            slug: row.slug,
            category: row.category,
            description: row.description,
            dimensions_raw: row.dimensions_raw,
            quantity: row.quantity ?? null,
            quantity_label: row.quantity_label,
            public_ready: row.public_ready,
            subcategory_slug: row.subcategory_slug ?? null,
            cover_framed_url: isFramedCoverStale(row.cover_framed_meta, row.images)
              ? null
              : (row.cover_framed_url ?? null),
            collection_slug: row.collection_slug ?? null,
            category_slug: row.category_slug ?? null,
            variant_cover_url: row.variant_cover_url ?? null,
            variant_label: row.variant_label ?? null,
            family_option_name: row.family_id ? (famAxis.get(row.family_id) ?? null) : null,
            family_title: row.family_id ? (famTitle.get(row.family_id) ?? null) : null,
            family_position: row.family_position ?? null,
            cover_source_url: approvedCoverSource(row.category, row.cover_framed_meta, row.images),
            images_version: row.updated_at
              ? Math.floor(new Date(row.updated_at).getTime() / 1000)
              : null,
          });
        }
      }

      if (data.length < PAGE) break;
      from += PAGE;
    }
  } catch (e) {
    // Non-fatal: fall back to baked values.
    console.warn("[catalog] live overlay failed:", e);
  }
  // Fallback path (pre-first-publish): `deleted_items` is staff-only, so the
  // public client cannot read it. Harmless — this path already queries live
  // rows, so a deleted row is absent from the overlay, and the next bake
  // removes it from the snapshot.
  return { map, deleted };
}

/** Drop the in-memory cache so the next getCollectionCatalog() call re-fetches
 *  the editorial_order overlay. Used by /admin/photos after a reorder save. */
export function invalidateCollectionCatalog(): void {
  cached = null;
  cachedAt = 0;
  loadPromise = null;
}

/**
 * Async accessor for the categoryDisplayOrder list. The catalog must be
 * loaded first; await getCollectionCatalog() before calling.
 */
export async function getCategoryDisplayOrder(): Promise<string[]> {
  await getCollectionCatalog();
  return categoryDisplayOrder;
}
