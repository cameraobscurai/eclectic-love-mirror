// /admin/photos — admin photo manager that MIRRORS the public Collection.
//
// Data source: src/data/inventory/current_catalog.json (same baked catalog
// /collection consumes). That guarantees identical taxonomy, family rollup,
// and order. Reorder writes manual_order to inventory_items by rms_id; the
// public site reflects the change on the next bake.
//
// Taxonomy: PARENT_ORDER + PARENT_SUBS from src/lib/collection-parents.ts —
// the single source of truth shared with /collection.
//
// Tile sizing mirrors /collection: one fixed frame and one image-fit rule.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type React from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { InventoryEditDrawer } from "@/components/admin/InventoryEditDrawer";
import { useServerFn } from "@tanstack/react-start";
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { restrictToParentElement } from "@dnd-kit/modifiers";
import {
  SortableContext,
  arrayMove,
  rectSortingStrategy,
  sortableKeyboardCoordinates,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  Loader2,
  AlertCircle,
  ImageOff,
  LayoutGrid,
  LayoutList,
  Grid2x2,
  Layers,
  EyeOff,
} from "lucide-react";

import { requireStaffOrRedirect } from "@/lib/admin-guard";
import { glassNamePlate, webkitGlassBlur } from "@/lib/glass";
import { supabase } from "@/integrations/supabase/client";
import { NormalizedProductImage } from "@/components/collection/NormalizedProductImage";
import { resolveProductFit } from "@/components/collection/productFit";

import { getProductBrowseGroup } from "@/lib/collection-browse-groups";
import { sortProductsForCollection } from "@/lib/collection-sort-intelligence";
import { reorderItems, publishCatalogOverlay } from "@/lib/photos-admin.functions";
import {
  PARENT_ORDER,
  PARENT_LABELS,
  PARENT_SUBS,
  productParent,
  productMatchesSub,
  type ParentId,
} from "@/lib/collection-parents";
import { clearPublishPending, markPublishPending } from "@/lib/publish-pending";
import { mergeSubsetOrder } from "@/lib/reorder-subset";
import { applyTombstones } from "@/lib/tombstones";
import {
  getCollectionCatalog,
  invalidateCollectionCatalog,
  type CollectionProduct,
} from "@/lib/phase3-catalog";
import {
  PRODUCT_TILE_ASPECT,
  PRODUCT_TILE_FRAME_ASPECT,
  PRODUCT_TILE_IMAGE_CLASS,
  PRODUCT_TILE_OVERRIDES,
} from "@/lib/collection-tile-presets";

/** Grid = rows of 3 · Wall = fit-to-screen · Icons = smallest, for auditing
 *  a whole category at a glance. The choice is remembered per browser. */
type ViewMode = "grid" | "wall" | "icons";
const VIEW_KEY = "eh.admin.photos.view";
const PARENT_KEY = "eh.admin.photos.parent";

/** Reopen on the last category worked in. Falls back to the first category —
 *  never ALL, which is a deliberate, heavier cross-check mode. */
function readStoredParent(): ParentSel {
  try {
    const v = window.localStorage.getItem(PARENT_KEY);
    if (v && (PARENT_ORDER as string[]).includes(v)) return v as ParentSel;
  } catch {
    /* SSR or private mode */
  }
  return PARENT_ORDER[0];
}
function readStoredView(): ViewMode {
  try {
    const v = window.localStorage.getItem(VIEW_KEY);
    if (v === "grid" || v === "wall" || v === "icons") return v;
  } catch {
    /* no storage */
  }
  return "icons";
}

type SortMode = "editorial" | "type" | "az" | "tonal";

/** Category selection. "all" = every piece in one grid, grouped by category,
 *  read-only (drag order is per-category, so it can't be persisted here). */
// "hidden" is a shelf, not a taxonomy node: most hidden pieces have no
// collection_slug yet, so filing them by category would leave them invisible
// on every screen except Unassigned. This gives them one guaranteed home.
type ParentSel = ParentId | "all" | "hidden";
function selLabel(p: ParentSel): string {
  return p === "all" ? "All" : p === "hidden" ? "Hidden" : PARENT_LABELS[p];
}

const SORT_MODES: { id: SortMode; label: string }[] = [
  { id: "editorial", label: "Editorial" },
  { id: "type", label: "By Type" },
  { id: "az", label: "A–Z" },
  { id: "tonal", label: "Tonal" },
];

export const Route = createFileRoute("/admin/photos")({
  beforeLoad: ({ location }) => requireStaffOrRedirect(location.href),
  // BOH deep-links:
  //   ?filter=missing → hide fully-imaged rows (see visibleItems filter)
  //   ?product=<rms>  → reserved for future auto-open of the editor
  //   ?page=<pg>      → reserved for page-scoped subsets
  //   ?cat / ?sub / ?sort → the working view, so a reload or a shared link
  //                         lands on the same shelf in the same order
  //   ?id=<uuid>      → the open editor. In the URL on purpose: Back closes
  //                     the drawer instead of leaving the page.
  validateSearch: (s: Record<string, unknown>) => ({
    filter: s.filter === "missing" ? ("missing" as const) : undefined,
    product: typeof s.product === "string" ? s.product : undefined,
    page: typeof s.page === "string" ? s.page : undefined,
    cat: typeof s.cat === "string" ? s.cat : undefined,
    sub: typeof s.sub === "string" ? s.sub : undefined,
    sort: SORT_MODES.some((m) => m.id === s.sort) ? (s.sort as SortMode) : undefined,
    id: typeof s.id === "string" ? s.id : undefined,
  }),
  head: () => ({
    meta: [{ title: "Photos · Admin" }, { name: "robots", content: "noindex, nofollow" }],
  }),
  component: AdminPhotosPage,
});

// ─── Admin item shape — adapter over CollectionProduct ──────────────────────
type Item = {
  id: string;
  rms_id: string;
  title: string;
  images: string[];
  card_background_url: string | null;
  variantCount: number;
  useWideFrame: boolean;
  categorySlug: string | null;
  dimensions: string | null;
  hidden: boolean;
};

function adapt(p: CollectionProduct): Item {
  const browseGroup = getProductBrowseGroup(p);
  return {
    id: p.id,
    rms_id: p.id,
    title: p.title,
    images: p.images.map((i) => i.url),
    card_background_url: null,
    variantCount: p.variants?.length ?? 0,
    categorySlug: p.categorySlug ?? null,
    dimensions: p.dimensions ?? null,
    hidden: p.publicReady === false,
    useWideFrame:
      browseGroup === "bar" || browseGroup === "cocktail-tables" || browseGroup === "storage",
  };
}

function AdminPhotosPage() {
  return <PhotosManager />;
}

function PhotosManager() {
  // Default is ONE category, never ALL. Painting 670 tiles on open is the
  // fastest way to make a slower laptop feel broken; ALL is opt-in and
  // renders section-by-section as you scroll (see LazySection).
  // Category / sub / sort live in the URL so a reload, a Back press, or a
  // link pasted to someone else lands on the same shelf. localStorage is only
  // the fallback for a bare /admin/photos.
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const setSearch = useCallback(
    (patch: Record<string, string | undefined>) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      void navigate({ search: ((prev: any) => ({ ...prev, ...patch })) as any, replace: true });
    },
    [navigate],
  );

  const parent: ParentSel =
    search.cat === "all"
      ? "all"
      : search.cat === "hidden"
        ? "hidden"
        : search.cat && (PARENT_ORDER as string[]).includes(search.cat)
          ? (search.cat as ParentId)
          : readStoredParent();
  const setParent = useCallback(
    (p: ParentSel) => setSearch({ cat: p, sub: undefined }),
    [setSearch],
  );
  useEffect(() => {
    try {
      window.localStorage.setItem(PARENT_KEY, parent);
    } catch {
      /* private mode — the choice just won't persist */
    }
  }, [parent]);

  const sub = search.sub ?? "all";
  const setSub = useCallback(
    (v: string) => setSearch({ sub: v === "all" ? undefined : v }),
    [setSearch],
  );
  const sortMode: SortMode = search.sort ?? "editorial";
  const setSortMode = useCallback(
    (m: SortMode) => setSearch({ sort: m === "editorial" ? undefined : m }),
    [setSearch],
  );
  const [view, setView] = useState<ViewMode>(readStoredView);
  useEffect(() => {
    try {
      window.localStorage.setItem(VIEW_KEY, view);
    } catch {
      /* private mode — the choice just won't persist */
    }
  }, [view]);

  // Load baked catalog once.
  const [allProducts, setAllProducts] = useState<CollectionProduct[] | null>(null);
  const [catalogErr, setCatalogErr] = useState<string | null>(null);
  // Bumped after a drawer save so the grid repaints the new title/photos
  // without a manual refresh.
  const [reloadKey, setReloadKey] = useState(0);
  useEffect(() => {
    let alive = true;
    // The public catalog drops hidden pieces before it returns. On an audit
    // screen that is the wrong default — a hidden piece looked deleted. Pull
    // them separately and paint them faded so "why isn't this on the site?"
    // answers itself.
    Promise.all([
      getCollectionCatalog(),
      supabase
        .from("inventory_items")
        .select("rms_id, title, images, collection_slug, category_slug, editorial_order")
        .eq("public_ready", false),
      // The grid renders from the baked catalog, so a piece deleted since the
      // last bake would keep its tile here and 404 on click. Suppress.
      supabase.from("deleted_items").select("rms_id, item_id"),
    ])
      .then(([c, hiddenRes, tombRes]) => {
        if (!alive) return;
        const hidden = (hiddenRes.data ?? [])
          .filter((r) => r.rms_id)
          .map(
            (r) =>
              ({
                id: r.rms_id as string,
                title: r.title ?? "Untitled",
                images: (Array.isArray(r.images) ? r.images : []).map((url, i) => ({
                  url: url as string,
                  position: i,
                  isHero: i === 0,
                  inferredFilename: null,
                  altText: null,
                })),
                collectionSlug: r.collection_slug ?? null,
                declaredCategory: r.category_slug ?? null,
                editorialOrder: r.editorial_order ?? null,
                publicReady: false,
                variants: [],
                categorySlug: null,
                dimensions: null,
              }) as unknown as CollectionProduct,
          );
        const gone = new Set<string>();
        for (const t of tombRes.data ?? []) {
          if (t.rms_id) gone.add(t.rms_id as string);
          if (t.item_id) gone.add(t.item_id as string);
        }
        setAllProducts(applyTombstones([...c.products, ...hidden] as CollectionProduct[], gone));
      })
      .catch((e) => alive && setCatalogErr((e as Error).message));
    return () => {
      alive = false;
    };
  }, [reloadKey]);

  return (
    <div className="min-h-[calc(100vh-3rem)] bg-cream text-charcoal flex">
      {/* Sidebar — parents in canonical PARENT_ORDER */}
      <aside className="hidden lg:block w-56 shrink-0 border-r border-charcoal/10 py-6 sticky top-12 self-start h-[calc(100vh-3rem)] overflow-y-auto">
        <p className="px-5 text-[10px] uppercase tracking-[0.26em] text-charcoal/45 mb-3">
          Categories
        </p>
        <nav className="flex flex-col">
          {(["all", ...PARENT_ORDER, "hidden"] as ParentSel[]).map((pid) => {
            const count = allProducts
              ? pid === "all"
                ? allProducts.length
                : pid === "hidden"
                  ? allProducts.filter((p) => p.publicReady === false).length
                  : allProducts.filter((p) => productParent(p) === pid).length
              : null;
            return (
              <button
                key={pid}
                onClick={() => setParent(pid)}
                className={`text-left px-5 py-2 text-[11px] uppercase tracking-[0.18em] border-l-2 transition-all ${
                  parent === pid
                    ? "border-charcoal bg-charcoal/5 text-charcoal"
                    : "border-transparent text-charcoal/55 hover:text-charcoal hover:bg-charcoal/3"
                }`}
              >
                <span>{selLabel(pid)}</span>

                {count !== null && (
                  <span className="ml-2 text-charcoal/35 tabular-nums">{count}</span>
                )}
              </button>
            );
          })}
        </nav>
        <div className="mt-6 px-5">
          <PublishButton />
        </div>
      </aside>

      <main className="flex-1 min-w-0">
        {/* Mobile category switcher — shown when sidebar is hidden */}
        <div className="lg:hidden px-6 pt-4 pb-2 border-b border-charcoal/10 bg-cream sticky top-12 z-20">
          <label className="block text-[10px] uppercase tracking-[0.26em] text-charcoal/45 mb-1.5">
            Category
          </label>
          <select
            value={parent}
            onChange={(e) => setParent(e.target.value as ParentSel)}
            className="w-full border border-charcoal/20 bg-white px-3 py-2 text-[12px] uppercase tracking-[0.14em]"
          >
            {(["all", ...PARENT_ORDER, "hidden"] as ParentSel[]).map((pid) => (
              <option key={pid} value={pid}>
                {selLabel(pid)}
              </option>
            ))}
          </select>
        </div>

        {catalogErr ? (
          <div className="m-6 border border-red-300 bg-red-50 px-4 py-3 text-xs uppercase tracking-widest text-red-700">
            Catalog load failed: {catalogErr}
          </div>
        ) : (
          <CategoryGrid
            parent={parent}
            sub={sub}
            onSub={setSub}
            sortMode={sortMode}
            onSortMode={setSortMode}
            view={view}
            onView={setView}
            allProducts={allProducts}
            onCatalogChanged={() => setReloadKey((k) => k + 1)}
          />
        )}
      </main>
    </div>
  );
}

function CategoryGrid({
  parent,
  sub,
  onSub,
  sortMode,
  onSortMode,
  view,
  onView,
  allProducts,
  onCatalogChanged,
}: {
  parent: ParentSel;
  sub: string;
  onSub: (s: string) => void;
  sortMode: SortMode;
  onSortMode: (m: SortMode) => void;
  view: ViewMode;
  onView: (v: ViewMode) => void;
  /** Called after a drawer save so the grid re-pulls titles/photos. */
  onCatalogChanged: () => void;
  allProducts: CollectionProduct[] | null;
}) {
  const reorderFn = useServerFn(reorderItems);
  const allMode = parent === "all";

  // Source items for this parent. Mirrors /collection so the admin shows
  // exactly what visitors see in each sort mode.
  //   - editorial → editorialOrder (drag-reorder writes this back)
  //   - type/az/tonal → same sortProductsForCollection() the public grid uses
  // In ALL mode the list is every piece, ordered category-by-category in
  // PARENT_ORDER so the whole collection can be cross-checked in one pass.
  const baseItems = useMemo<Item[]>(() => {
    if (!allProducts) return [];
    const inParent = allMode
      ? [...allProducts]
      : parent === "hidden"
        ? allProducts.filter((p) => p.publicReady === false)
        : allProducts.filter((p) => productParent(p) === parent);
    const editorialCmp = (a: CollectionProduct, b: CollectionProduct) => {
      const ar = a.editorialOrder ?? 9e8 + (a.ownerSiteRank ?? 9e7);
      const br = b.editorialOrder ?? 9e8 + (b.ownerSiteRank ?? 9e7);
      if (ar !== br) return ar - br;
      return a.title.localeCompare(b.title);
    };
    if (allMode) {
      const rank = (p: CollectionProduct) => {
        const pid = productParent(p);
        const i = pid ? PARENT_ORDER.indexOf(pid) : -1;
        return i === -1 ? 999 : i;
      };
      inParent.sort((a, b) => {
        const ra = rank(a);
        const rb = rank(b);
        if (ra !== rb) return ra - rb;
        return sortMode === "az" ? a.title.localeCompare(b.title) : editorialCmp(a, b);
      });
      return inParent.map(adapt);
    }
    if (sortMode === "editorial" || parent === "hidden") {
      inParent.sort(editorialCmp);
      return inParent.map(adapt);
    }
    const sorted = sortProductsForCollection(inParent, {
      mode: sortMode === "az" ? "az" : sortMode === "tonal" ? "tonal" : "by-type",
      activeGroup: parent as never,
    });
    return sorted.map(adapt);
  }, [allProducts, parent, sortMode, allMode]);

  // Local items state so drag-reorder feels instant. Holds the FULL parent
  // list — the sub filter is purely a display filter (see `visibleItems`).
  const [items, setItems] = useState<Item[]>([]);
  useEffect(() => {
    setItems(baseItems);
  }, [baseItems]);

  // Sub filter is a display filter. Dragging inside it works: the filtered
  // pieces trade places among their own slots and the FULL parent list is what
  // gets saved (see mergeSubsetOrder). Reorder stays off in a non-editorial
  // sort mode — Type/A–Z/Tonal are mirrors of the public sort.
  const subActive = !allMode && parent !== "hidden" && sub !== "all";
  const { filter: filterParam } = Route.useSearch();
  const missingOnly = filterParam === "missing";
  // ALL is read-only: drag order is persisted per category, so a cross-category
  // list has nowhere to write to.
  const reorderDisabled = allMode || parent === "hidden" || sortMode !== "editorial" || missingOnly;
  const visibleItems = useMemo(() => {
    let base = subActive
      ? items.filter((i) => {
          const p = (allProducts ?? []).find((pp) => pp.id === i.id);
          return p ? productMatchesSub(p, parent as ParentId, sub) : false;
        })
      : items;

    if (missingOnly) base = base.filter((i) => i.images.length === 0);
    // Guard: dnd-kit's SortableContext throws on null/undefined ids
    // ("Cannot use 'in' operator to search for 'id' in null").
    return base.filter((i) => i.id != null && i.id !== "");
  }, [items, subActive, allProducts, parent, sub, missingOnly]);

  const [activeId, setActiveId] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  // Clicking a photo opens the FULL inventory editor IN PLACE — name,
  // quantity, dimensions, description, taxonomy, variants and photos, the
  // same drawer /admin/products uses. COLLECTION is a first-class editing
  // surface, not a viewer that bounces you to another route.
  // The open editor is a URL state, not component state — Back closes the
  // drawer, and a specific piece can be linked to directly.
  const editId = Route.useSearch().id ?? null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [seed, setSeed] = useState<any>(null);
  const editNavigate = useNavigate({ from: Route.fullPath });
  const setEditId = useCallback(
    (id: string | null) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      void editNavigate({ search: ((prev: any) => ({ ...prev, id: id ?? undefined })) as any });
    },
    [editNavigate],
  );
  const openEditor = useCallback(async (item: Item) => {
    setErr(null);
    try {
      const { data, error } = await supabase
        .from("inventory_items")
        .select("id")
        .eq("rms_id", item.rms_id)
        .maybeSingle();
      if (error) throw error;
      if (!data?.id) throw new Error(`No inventory row for RMS ${item.rms_id}`);
      // Hand the drawer what the grid already knows so it paints instantly
      // instead of showing "Loading…" through a round trip.
      setSeed({
        id: data.id,
        rms_id: item.rms_id,
        title: item.title,
        images: item.images,
        card_background_url: item.card_background_url ?? null,
        category_slug: item.categorySlug ?? null,
      });
      setEditId(data.id);
    } catch (e) {
      setErr((e as Error).message);
    }
  }, []);

  const [saveState, setSaveState] = useState<"idle" | "pending" | "syncing" | "synced" | "error">(
    "idle",
  );
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSaved = useRef<string>("");
  // Pre-drag snapshot stack — feeds Cmd+Z undo. We push the order BEFORE
  // each drop so undo restores the exact pre-drag arrangement, including
  // chained undos through several moves.
  const undoStack = useRef<Item[][]>([]);
  // Server-confirmed baseline. On save failure we roll the optimistic UI
  // back to this so the screen never lies about what's actually persisted.
  const lastConfirmed = useRef<Item[]>([]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const subs = allMode || parent === "hidden" ? [] : PARENT_SUBS[parent as ParentId];

  // ALL mode: split the flat list into category sections, PARENT_ORDER first,
  // anything unassigned last so it can't hide.
  const allSections = useMemo(() => {
    if (!allMode) return [] as { id: string; label: string; items: Item[] }[];
    const byId = new Map((allProducts ?? []).map((p) => [p.id, p]));
    const buckets = new Map<string, Item[]>();
    for (const item of visibleItems) {
      const p = byId.get(item.id);
      const pid = p ? productParent(p) : null;
      const key = pid ?? "__unassigned";
      const arr = buckets.get(key);
      if (arr) arr.push(item);
      else buckets.set(key, [item]);
    }
    const out: { id: string; label: string; items: Item[] }[] = [];
    for (const pid of PARENT_ORDER) {
      const arr = buckets.get(pid);
      if (arr?.length) out.push({ id: pid, label: PARENT_LABELS[pid], items: arr });
    }
    const rest = buckets.get("__unassigned");
    if (rest?.length) out.push({ id: "__unassigned", label: "Unassigned", items: rest });
    return out;
  }, [allMode, allProducts, visibleItems]);

  const subList = useMemo(() => [{ id: "all", label: "All" }, ...subs], [subs]);

  // Seed the confirmed baseline whenever the source data refreshes.
  useEffect(() => {
    lastConfirmed.current = baseItems;
    lastSaved.current = baseItems
      .map((i) => i.rms_id)
      .filter(Boolean)
      .join("|");
    undoStack.current = [];
    setUndoCount(0);
  }, [baseItems]);

  // The public site reads a published snapshot, so a saved order is invisible
  // (and looks reverted here on reload) until one is written. Same behaviour
  // as photo edits: publish shortly after the last save.
  const publishFn = useServerFn(publishCatalogOverlay);
  const publishTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const schedulePublish = useCallback(() => {
    markPublishPending();
    if (publishTimer.current) clearTimeout(publishTimer.current);
    publishTimer.current = setTimeout(() => {
      publishTimer.current = null;
      void publishFn()
        .then(() => {
          invalidateCollectionCatalog();
          clearPublishPending();
        })
        .catch(() => {
          // Non-fatal: the order is saved. The header Publish button stays lit.
        });
    }, 1500);
  }, [publishFn]);

  const scheduleSave = useCallback(
    (next: Item[]) => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
      const ids = next.map((i) => i.rms_id).filter(Boolean);
      const sig = ids.join("|");
      if (sig === lastSaved.current) {
        // User dragged back to the last-saved order — nothing to persist.
        // Clear any leftover "pending" from the prior drag so the badge
        // doesn't stick on orange forever.
        setSaveState((s) =>
          s === "pending" || s === "syncing" ? (savedAt ? "synced" : "idle") : s,
        );
        return;
      }
      setSaveState("pending");
      // 1500ms debounce — gives the merchandiser room for 3-4 follow-up
      // drags before the storefront sees an intermediate state.
      saveTimer.current = setTimeout(async () => {
        setSaveState("syncing");
        try {
          await reorderFn({ data: { category: parent, ids } });
          lastSaved.current = sig;
          lastConfirmed.current = next;
          setSavedAt(Date.now());
          setSaveState("synced");
          // Bust the in-memory catalog cache so /collection picks up the
          // new order on its next load (no rebake required).
          invalidateCollectionCatalog();
          schedulePublish();
        } catch (e) {
          setErr((e as Error).message);
          setSaveState("error");
          // Optimistic rollback — the screen now matches the DB again.
          setItems(lastConfirmed.current);
        }
      }, 1500);
    },
    [parent, reorderFn, savedAt, schedulePublish],
  );

  // Retry the latest pending order after a failure.
  const retrySave = useCallback(() => {
    setErr(null);
    scheduleSave(items);
  }, [items, scheduleSave]);

  useEffect(
    () => () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
    },
    [],
  );

  const gridRef = useRef<HTMLDivElement>(null);
  const [ghostWidth, setGhostWidth] = useState<number | null>(null);
  const handleDragStart = (e: DragStartEvent) => {
    setActiveId(String(e.active.id));
    const first = gridRef.current?.firstElementChild as HTMLElement | null;
    if (first) setGhostWidth(first.getBoundingClientRect().width);
  };
  const handleDragEnd = (e: DragEndEvent) => {
    setActiveId(null);
    if (reorderDisabled) return;
    const { active, over } = e;
    if (!over || active.id === over.id) return;
    const oldIdx = visibleItems.findIndex((i) => i.id === active.id);
    const newIdx = visibleItems.findIndex((i) => i.id === over.id);
    if (oldIdx === -1 || newIdx === -1) return;
    // Push pre-drag snapshot onto the undo stack before mutating.
    undoStack.current.push(items);
    if (undoStack.current.length > 30) undoStack.current.shift();
    setUndoCount(undoStack.current.length);
    const next = mergeSubsetOrder(items, arrayMove(visibleItems, oldIdx, newIdx));
    setItems(next);
    scheduleSave(next);
  };

  const [undoCount, setUndoCount] = useState(0);

  const doUndo = useCallback(() => {
    if (reorderDisabled) return;
    const prev = undoStack.current.pop();
    if (!prev) return;
    setUndoCount(undoStack.current.length);
    setItems(prev);
    scheduleSave(prev);
  }, [reorderDisabled, scheduleSave]);

  // Cmd+Z / Ctrl+Z — pop a snapshot, restore it, schedule a save.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const mod = e.metaKey || e.ctrlKey;
      if (!mod || e.key.toLowerCase() !== "z" || e.shiftKey) return;
      // Don't steal undo from text inputs (image editor, etc.).
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      e.preventDefault();
      doUndo();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [doUndo]);

  const activeItem = useMemo(
    () => (items ?? []).find((i) => i.id === activeId) ?? null,
    [items, activeId],
  );

  const loading = allProducts === null;

  return (
    <div className="px-6 lg:px-10 py-8 max-w-[1500px]">
      {/* Header */}
      <header className="mb-4 flex items-end justify-between gap-6 border-b border-charcoal/10 pb-4">
        <div>
          <p className="text-[10px] uppercase tracking-[0.3em] text-charcoal/45">
            Admin · Collection
          </p>
          <h1 className="mt-2 font-display text-3xl uppercase tracking-[0.02em]">
            {selLabel(parent)}
          </h1>
          <p className="mt-1 text-[11px] uppercase tracking-[0.18em] text-charcoal/55">
            {reorderDisabled
              ? `${visibleItems.length} of ${items.length} shown · ${
                  missingOnly
                    ? "Missing-images filter active — reorder disabled"
                    : sortMode !== "editorial"
                      ? `Mirroring public ${SORT_MODES.find((s) => s.id === sortMode)?.label} sort — switch to Editorial to reorder`
                      : allMode
                        ? "Every piece, grouped by category — pick a category to reorder"
                        : "Reorder disabled while filtered"
                }`
              : `${subActive ? `${visibleItems.length} of ${items.length}` : items.length} items · Drag to reorder · Click to edit`}
          </p>
          {missingOnly && <MissingFilterChip />}
        </div>
        <div className="flex items-center gap-3">
          <SaveBadge state={saveState} savedAt={savedAt} onRetry={retrySave} />
          <button
            type="button"
            onClick={doUndo}
            disabled={undoCount === 0 || reorderDisabled}
            title={reorderDisabled ? "Switch to Editorial sort to undo" : "Undo last reorder (⌘Z)"}
            className="inline-flex items-center gap-1.5 border border-charcoal/15 px-2.5 py-1.5 text-[10px] uppercase tracking-[0.18em] text-charcoal/70 hover:bg-charcoal/5 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            ↶ Undo{undoCount > 0 ? ` (${undoCount})` : ""}
          </button>
          <div
            className="flex items-center border border-charcoal/15"
            role="group"
            aria-label="View"
          >
            <button
              onClick={() => onView("grid")}
              className={`h-9 w-9 inline-flex items-center justify-center transition-colors ${
                view === "grid"
                  ? "text-charcoal bg-charcoal/[0.05]"
                  : "text-charcoal/40 hover:text-charcoal/80"
              }`}
              aria-label="Grid view"
              aria-pressed={view === "grid"}
              title="Grid — rows of 3"
            >
              <Grid2x2 className="h-4 w-4" />
            </button>
            <button
              onClick={() => onView("icons")}
              className={`h-9 w-9 inline-flex items-center justify-center transition-colors border-l border-charcoal/15 ${
                view === "icons"
                  ? "text-charcoal bg-charcoal/[0.05]"
                  : "text-charcoal/40 hover:text-charcoal/80"
              }`}
              aria-label="Small icons"
              aria-pressed={view === "icons"}
              title="Small icons — audit a whole category at once"
            >
              <LayoutList className="h-4 w-4" />
            </button>
            <button
              onClick={() => onView("wall")}
              className={`h-9 w-9 inline-flex items-center justify-center transition-colors border-l border-charcoal/15 ${
                view === "wall"
                  ? "text-charcoal bg-charcoal/[0.05]"
                  : "text-charcoal/40 hover:text-charcoal/80"
              }`}
              aria-label="Wall view"
              aria-pressed={view === "wall"}
              title="Wall — every piece at once"
            >
              <LayoutGrid className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Sort selector — mirrors /collection's sort tabs so the admin grid
          matches exactly what the public sees in each mode. Editorial is the
          only editable mode (drag → writes editorialOrder). */}
      <div className="mb-4 flex flex-wrap items-center gap-1 border-b border-charcoal/10 pb-3">
        <span className="mr-3 text-[10px] uppercase tracking-[0.22em] text-charcoal/40">Sort</span>
        {SORT_MODES.map((opt) => {
          const active = sortMode === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              onClick={() => onSortMode(opt.id)}
              className={`px-3 py-1.5 text-[10px] uppercase tracking-[0.22em] border-b transition-colors ${
                active
                  ? "text-charcoal border-charcoal"
                  : "text-charcoal/55 hover:text-charcoal border-transparent"
              }`}
              title={
                opt.id === "editorial"
                  ? "Your drag-reorder (writes editorialOrder)"
                  : `Public ${opt.label} sort — read-only mirror`
              }
            >
              {opt.label}
              {opt.id === "editorial" && <span className="ml-1.5 text-charcoal/35">●</span>}
            </button>
          );
        })}
        <span className="ml-auto text-[10px] uppercase tracking-[0.22em] text-charcoal/40">
          {sortMode === "editorial"
            ? allMode
              ? "Read-only in All — open a category to reorder"
              : "Editable · drag to reorder"
            : "Read-only mirror of public sort"}
        </span>
      </div>

      {/* Subcategory rail — mirrors /collection's SubcategoryRail. */}
      {subs.length > 0 && (
        <div className="mb-6 flex flex-wrap gap-2">
          {subList.map((s) => (
            <button
              key={s.id}
              onClick={() => onSub(s.id)}
              className={`px-3 py-1.5 text-[10px] uppercase tracking-[0.22em] border transition-colors ${
                sub === s.id
                  ? "border-charcoal bg-charcoal text-white"
                  : "border-charcoal/15 text-charcoal/65 hover:border-charcoal/40 hover:text-charcoal"
              }`}
            >
              {s.label}
            </button>
          ))}
          <span className="ml-auto text-[10px] uppercase tracking-[0.22em] text-charcoal/40 self-center">
            {sortMode !== "editorial"
              ? "Switch to Editorial sort to reorder"
              : subActive
                ? `Drag to reorder · only ${subs.find((s) => s.id === sub)?.label ?? "these pieces"} move`
                : "Drag to reorder"}
          </span>
        </div>
      )}

      {err && (
        <div className="mb-4 flex items-center gap-2 border border-red-300 bg-red-50 px-4 py-2 text-xs uppercase tracking-widest text-red-700">
          <AlertCircle className="h-3.5 w-3.5" /> {err}
        </div>
      )}

      {loading ? (
        <div className="flex items-center gap-2 text-xs uppercase tracking-widest text-charcoal/50 py-16 justify-center">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading
        </div>
      ) : items.length === 0 ? (
        <div className="py-16 text-center text-xs uppercase tracking-widest text-charcoal/50">
          No items in this category.
        </div>
      ) : allMode ? (
        /* ALL — every piece once, grouped by category under sticky headings.
           Read-only: reorder lives inside a single category. */
        <div>
          {allSections.map((sec) => (
            <section key={sec.id} className="mb-10">
              <h2 className="sticky top-12 z-10 -mx-6 lg:-mx-10 px-6 lg:px-10 py-2 bg-cream/95 backdrop-blur border-b border-charcoal/10 text-[11px] uppercase tracking-[0.24em] text-charcoal/70">
                {sec.label}
                <span className="ml-2 text-charcoal/35 tabular-nums">{sec.items.length}</span>
              </h2>
              <div
                className={`mt-4 ${view === "grid" ? "collection-product-grid w-full" : "grid gap-1"}`}
                style={
                  view === "grid"
                    ? undefined
                    : {
                        gridTemplateColumns: `repeat(${
                          view === "icons" ? 12 : wallCols(sec.items.length)
                        }, minmax(0, 1fr))`,
                      }
                }
              >
                <LazySection count={sec.items.length} dense={view !== "grid"}>
                  {sec.items.map((item, idx) => (
                    <Tile
                      key={item.id}
                      item={item}
                      index={idx}
                      dense={view !== "grid"}
                      draggable={false}
                      onOpen={() => void openEditor(item)}
                    />
                  ))}
                </LazySection>
              </div>
            </section>
          ))}
        </div>
      ) : (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragStart={handleDragStart}
          onDragEnd={handleDragEnd}
          modifiers={[restrictToParentElement]}
        >
          <SortableContext items={visibleItems.map((i) => i.id)} strategy={rectSortingStrategy}>
            <div
              ref={gridRef}
              className={view === "grid" ? "collection-product-grid w-full" : "grid gap-1"}
              style={
                view === "grid"
                  ? undefined
                  : {
                      gridTemplateColumns: `repeat(${
                        view === "icons" ? 12 : wallCols(visibleItems.length)
                      }, minmax(0, 1fr))`,
                    }
              }
            >
              {visibleItems.map((item, idx) => (
                <Tile
                  key={item.id}
                  item={item}
                  index={idx}
                  dense={view !== "grid"}
                  draggable={!reorderDisabled}
                  onOpen={() => void openEditor(item)}
                />
              ))}
            </div>
          </SortableContext>

          <DragOverlay>
            {activeItem && (
              <div
                className="bg-white border-2 border-charcoal shadow-xl overflow-hidden"
                style={{ aspectRatio: tileAspectFor(activeItem), width: ghostWidth ?? undefined }}
              >
                <TileMedia item={activeItem} dense={view !== "grid"} />
              </div>
            )}
          </DragOverlay>
        </DndContext>
      )}

      <p className="mt-12 pt-6 border-t border-charcoal/10 text-[10px] uppercase tracking-[0.22em] text-charcoal/40">
        Order saves and publishes by itself. The site shows it on the next page load.
      </p>

      {/* Same editor as /admin/products — opened over the grid, so a photo
          audit and a details fix are one motion. */}
      {editId && (
        <InventoryEditDrawer
          id={editId}
          seed={seed?.id === editId ? seed : null}
          focus="photos"
          onClose={() => setEditId(null)}
          onOpenItem={(id) => setEditId(id)}
          onSaved={onCatalogChanged}
        />
      )}
    </div>
  );
}

// ─── Helpers ────────────────────────────────────────────────────────────────

function MissingFilterChip() {
  const navigate = useNavigate({ from: Route.fullPath });
  return (
    <div className="mt-2 inline-flex items-center gap-2 border border-amber-500/60 bg-amber-50 px-2 py-1 text-[10px] uppercase tracking-[0.18em] text-amber-900">
      <span>Showing products missing images</span>
      <button
        type="button"
        onClick={() => navigate({ search: (s: any) => ({ ...s, filter: undefined }) })}
        className="text-amber-900/70 hover:text-amber-900"
        aria-label="Clear missing filter"
      >
        ×
      </button>
    </div>
  );
}

/** ALL is 670 pieces. Mounting every tile at once means 670 image fetches and
 *  670 silhouette measurements competing for one main thread — on a slower
 *  laptop that reads as a frozen page. A section only mounts its tiles once
 *  it comes near the viewport; until then it holds its own height so the
 *  scrollbar never jumps. */
function LazySection({
  count,
  dense,
  children,
}: {
  count: number;
  dense: boolean;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(() => typeof IntersectionObserver === "undefined");
  useEffect(() => {
    if (shown) return;
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setShown(true);
          io.disconnect();
        }
      },
      { rootMargin: "800px 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [shown]);

  if (shown) return <>{children}</>;
  // Placeholder keeps the section roughly its final height.
  const perRow = dense ? 12 : 3;
  const rows = Math.max(1, Math.ceil(count / perRow));
  return (
    <div
      ref={ref}
      className="col-span-full"
      style={{ minHeight: rows * (dense ? 90 : 300) }}
      aria-hidden
    />
  );
}

function wallCols(n: number): number {
  if (n <= 0) return 1;
  return Math.max(3, Math.min(10, Math.ceil(Math.sqrt(n * 1.4))));
}

function tileAspectFor(_item: Item): string {
  return PRODUCT_TILE_ASPECT;
}

function frameAspectFor(_item: Item): number {
  return PRODUCT_TILE_FRAME_ASPECT;
}

type TileProps = {
  item: Item;
  index: number;
  dense: boolean;
  draggable?: boolean;
  onOpen: () => void;
};

/** Draggable tiles pay for a dnd-kit sortable node; static ones must not.
 *  In a read-only view (ALL, a sub filter, a non-editorial sort) there is no
 *  DndContext at all, and 600+ idle useSortable() instances is pure cost. */
function Tile(props: TileProps) {
  return props.draggable ? <SortableTile {...props} /> : <TileFrame {...props} />;
}

function SortableTile(props: TileProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: props.item.id,
  });
  return (
    <TileFrame
      {...props}
      dndRef={setNodeRef}
      dndProps={{ ...attributes, ...listeners }}
      dndStyle={{
        transform: CSS.Translate.toString(transform),
        transition,
        opacity: isDragging ? 0.4 : 1,
      }}
    />
  );
}

function TileFrame({
  item,
  index,
  dense,
  draggable = false,
  onOpen,
  dndRef,
  dndProps,
  dndStyle,
}: TileProps & {
  dndRef?: (node: HTMLElement | null) => void;
  dndProps?: Record<string, unknown>;
  dndStyle?: React.CSSProperties;
}) {
  const style = dndStyle ?? {};

  const imageCount = item.images.length;
  const needsAttention = imageCount === 0;

  return (
    <div
      ref={dndRef}
      {...(dndProps ?? {})}
      onClick={(e) => {
        e.stopPropagation();
        onOpen();
      }}
      className={`group relative bg-white overflow-hidden transition-shadow ${
        draggable ? "cursor-grab active:cursor-grabbing" : "cursor-pointer"
      } ${
        needsAttention
          ? "ring-1 ring-amber-400"
          : "ring-0 hover:shadow-[0_8px_30px_-12px_rgba(26,26,26,0.18)]"
      }`}
      style={{ ...style, aspectRatio: tileAspectFor(item) }}
      title={`${item.title}${item.hidden ? " · HIDDEN from the live site" : ""} · click to edit${draggable ? " · drag to reorder" : ""}`}
    >
      {/* Hidden pieces stay legible — she still has to recognise the photo.
          A wash + diagonal hatch reads as "off the site" without hiding it. */}
      <div className={item.hidden ? "h-full w-full opacity-60 saturate-50" : "h-full w-full"}>
        <TileMedia item={item} dense={dense} />
      </div>

      {item.hidden && (
        <>
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0"
            style={{
              background:
                "linear-gradient(180deg, rgba(255,255,255,0.62) 0%, rgba(255,255,255,0.30) 45%, rgba(26,26,26,0.30) 100%)",
            }}
          />
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 opacity-[0.14]"
            style={{
              backgroundImage:
                "repeating-linear-gradient(135deg, #1a1a1a 0 1px, transparent 1px 9px)",
            }}
          />
          {dense ? (
            /* Icon/wall density: a full-width label would cover the photo. */
            <span className="absolute bottom-1 right-1 inline-flex items-center justify-center bg-charcoal/80 text-cream p-0.5">
              <EyeOff className="h-2.5 w-2.5" />
            </span>
          ) : (
            <span className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-1 bg-charcoal/80 text-cream text-[9px] uppercase tracking-[0.22em] py-1">
              <EyeOff className="h-2.5 w-2.5" /> Hidden
            </span>
          )}
        </>
      )}

      {/* Position index — small, editorial */}
      <span className="absolute top-2 left-2 text-[10px] uppercase tracking-[0.18em] tabular-nums text-charcoal/70 bg-white/85 backdrop-blur px-1.5 py-0.5">
        {String(index + 1).padStart(2, "0")}
      </span>

      {item.variantCount > 0 && (
        <span
          className="absolute top-2 right-2 inline-flex items-center gap-1 bg-white/85 backdrop-blur text-charcoal/75 text-[9px] uppercase tracking-[0.18em] px-1.5 py-0.5"
          title={`${item.variantCount + 1} variants — open one, then use Edit this piece to switch`}
        >
          <Layers className="h-2.5 w-2.5" /> {item.variantCount + 1}
        </span>
      )}

      {needsAttention && (
        <span className="absolute bottom-2 right-2 bg-amber-500 text-white p-1" title="No images">
          <ImageOff className="h-3 w-3" />
        </span>
      )}

      {/* Glass nameplate — same treatment as public Collection tile */}
      <div
        aria-hidden
        className="hidden md:block pointer-events-none absolute left-3 right-3 bottom-3 opacity-0 translate-y-1.5 transition-all duration-200 ease-out group-hover:opacity-100 group-hover:translate-y-0"
      >
        <div className={`${glassNamePlate} rounded-[6px] px-3 py-2`} style={webkitGlassBlur}>
          <p className="text-[12px] leading-[1.3] text-charcoal line-clamp-2 uppercase tracking-[0.06em]">
            {item.title}
          </p>
          <p className="mt-0.5 text-[9px] uppercase tracking-[0.18em] text-charcoal/55 tabular-nums">
            {imageCount} {imageCount === 1 ? "image" : "images"}
            {item.variantCount > 0 ? ` across ${item.variantCount + 1} items` : ""}
          </p>
        </div>
      </div>
    </div>
  );
}

function TileMedia({ item }: { item: Item; dense?: boolean }) {
  const hero = item.images[0];
  const overrides = PRODUCT_TILE_OVERRIDES[item.rms_id];
  if (!hero) {
    return (
      <div className="h-full w-full bg-charcoal/5 flex items-center justify-center">
        <ImageOff className="h-6 w-6 text-charcoal/30" />
      </div>
    );
  }
  return (
    <div className="h-full w-full">
      <NormalizedProductImage
        src={hero}
        frameAspect={frameAspectFor(item)}
        fit={resolveProductFit(item)}
        visualOffsetY={overrides?.visualOffsetY ?? 0}
        alt=""
        loading="lazy"
        draggable={false}
        className={`h-full w-full ${PRODUCT_TILE_IMAGE_CLASS} select-none`}
      />
    </div>
  );
}

function SaveBadge({
  state,
  savedAt,
  onRetry,
}: {
  state: "idle" | "pending" | "syncing" | "synced" | "error";
  savedAt: number | null;
  onRetry: () => void;
}) {
  // Re-render the "saved Xs ago" label every 10s without forcing a global tick.
  const [, force] = useState(0);
  useEffect(() => {
    if (state !== "synced" || !savedAt) return;
    const t = setInterval(() => force((n) => n + 1), 10_000);
    return () => clearInterval(t);
  }, [state, savedAt]);

  if (state === "idle" && !savedAt) return null;

  if (state === "error") {
    return (
      <button
        type="button"
        onClick={onRetry}
        className="inline-flex items-center gap-1.5 border border-red-500 px-2 py-1 text-[10px] uppercase tracking-[0.22em] tabular-nums text-red-600 hover:bg-red-500/5"
        title="Save failed — click to retry"
      >
        <AlertCircle className="h-3 w-3" />
        Save failed · Retry
      </button>
    );
  }

  if (state === "pending") {
    return (
      <span className="inline-flex items-center gap-1.5 border border-charcoal/20 px-2 py-1 text-[10px] uppercase tracking-[0.22em] tabular-nums text-charcoal/55">
        <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
        Pending
      </span>
    );
  }

  if (state === "syncing") {
    return (
      <span className="inline-flex items-center gap-1.5 border border-charcoal/30 px-2 py-1 text-[10px] uppercase tracking-[0.22em] tabular-nums text-charcoal/70">
        <Loader2 className="h-3 w-3 animate-spin" />
        Saving
      </span>
    );
  }

  // synced (or idle with prior savedAt)
  const ago = savedAt ? relativeTime(savedAt) : "now";
  return (
    <span className="inline-flex items-center gap-1.5 border border-emerald-600/70 px-2 py-1 text-[10px] uppercase tracking-[0.22em] tabular-nums text-emerald-700">
      <span className="h-1.5 w-1.5 rounded-full bg-emerald-600" />
      Saved {ago}
    </span>
  );
}

function relativeTime(ts: number): string {
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (s < 5) return "just now";
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  return `${h}h ago`;
}

// Publish button — snapshots the live overlay so /collection reads a single
// CDN-cacheable JSON blob instead of paginating inventory_items on every
// visit. Adrienne clicks this after a batch of photo/order edits is ready.
function PublishButton() {
  const publishFn = useServerFn(publishCatalogOverlay);
  const [state, setState] = useState<"idle" | "publishing" | "done" | "error">("idle");
  const [msg, setMsg] = useState<string | null>(null);
  const [lastAt, setLastAt] = useState<number | null>(null);

  const onClick = useCallback(async () => {
    setState("publishing");
    setMsg(null);
    try {
      const res = await publishFn();
      setState("done");
      setLastAt(Date.now());
      setMsg(`${res.count} products published`);
      invalidateCollectionCatalog();
    } catch (e) {
      setState("error");
      setMsg((e as Error).message);
    }
  }, [publishFn]);

  return (
    <div>
      <p className="text-[10px] uppercase tracking-[0.26em] text-charcoal/45 mb-2">Publish</p>
      <button
        type="button"
        onClick={onClick}
        disabled={state === "publishing"}
        className="w-full border border-charcoal bg-charcoal text-cream px-3 py-2 text-[11px] uppercase tracking-[0.18em] hover:bg-charcoal/90 disabled:opacity-50 disabled:cursor-not-allowed transition-all"
      >
        {state === "publishing" ? "Publishing…" : "Publish to live site"}
      </button>
      <p className="mt-2 text-[10px] leading-snug text-charcoal/55">
        Snapshots current edits so the live site serves them from cache.
      </p>
      {state === "done" && msg && (
        <p className="mt-2 text-[10px] uppercase tracking-[0.14em] text-emerald-700">
          ✓ {msg}
          {lastAt && ` · ${relativeTime(lastAt)}`}
        </p>
      )}
      {state === "error" && msg && (
        <p className="mt-2 text-[10px] leading-snug text-red-700 break-words">Failed: {msg}</p>
      )}
    </div>
  );
}
