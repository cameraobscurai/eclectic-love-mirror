/**
 * Frame Studio derivative URL helpers.
 *
 * `cover_framed_url` always stores the 1200w derivative. The 600w sibling is
 * derived by suffix swap (`-1200.webp` → `-600.webp`); both sizes share the
 * same hash, so only one URL is ever stored.
 *
 * The swap falls back to the stored URL unchanged when the suffix isn't
 * present. That keeps the render path resilient to any future path-shape
 * change (and to hand-set test rows) instead of silently 404ing the src.
 */

import { withCdnWidth } from "./image-url";

const SUFFIX_1200 = /-1200\.webp(\?.*)?$/i;

/** 600w URL for a stored 1200w framed cover. Passes through when the URL
 *  doesn't match the `-1200.webp` shape. */
export function framedCoverSrc600(url: string): string {
  if (!SUFFIX_1200.test(url)) return withCdnWidth(url, 600);
  return withCdnWidth(url.replace(/-1200\.webp/i, "-600.webp"), 600);
}

/** srcSet pairing the (possibly derived) 600w src with the stored 1200w URL. */
export function framedCoverSrcSet(url: string): string | undefined {
  const small = framedCoverSrc600(url);
  if (small === url) return undefined;
  return `${small} 600w, ${withCdnWidth(url, 1200)} 1200w`;
}

/**
 * Categories whose tiles always render the live cover photo, never the Frame
 * Studio derivative.
 *
 * The bake solves with NO CLAMPS (see frame-engine.ts) while the live tile
 * floors small objects at `clampMin`. For tight-cropped plate, flatware and
 * glass sets those two answers are ~2x apart, so the page painted a full-size
 * set and then swapped in a tiny one. The live size is the approved one.
 * Rugs mixed both on one page: 37% of the tile beside 56% (22 Dec 2026).
 */
const LIVE_COVER_CATEGORIES = new Set(["tableware", "serveware", "rugs"]);

export function usesFramedCover(categorySlug: string | null | undefined): boolean {
  return !LIVE_COVER_CATEGORIES.has(categorySlug ?? "");
}

/**
 * True when a derivative was composed from one of the row's OWN photos and that
 * photo has since been taken off the row: the tile would keep showing a picture
 * staff already replaced. Derivatives built from a baked group shot
 * (`srcOrigin: "baked-group"`) never lived on the row, so they are not stale.
 */
export function isFramedCoverStale(
  meta: unknown,
  images: readonly string[] | null | undefined,
): boolean {
  const m = (meta ?? {}) as { srcUrl?: unknown; srcOrigin?: unknown };
  if (typeof m.srcUrl !== "string" || typeof m.srcOrigin !== "string") return false;
  if (!m.srcOrigin.startsWith("live")) return false;
  const bare = (u: string) => u.split("?")[0];
  const src = bare(m.srcUrl);
  return !(images ?? []).some((u) => bare(u) === src);
}

/**
 * For categories that skip the derivative, the photo it was composed from. The
 * composition record is still the approved PICTURE for the tile (a set shot,
 * where the row's own first photo may be a single goblet); only its baked size
 * was wrong. Null once stale, so a new cover photo always wins.
 */
export function approvedCoverSource(
  categorySlug: string | null | undefined,
  meta: unknown,
  images: readonly string[] | null | undefined,
): string | null {
  if (usesFramedCover(categorySlug)) return null;
  const src = (meta as { srcUrl?: unknown } | null)?.srcUrl;
  if (typeof src !== "string" || isFramedCoverStale(meta, images)) return null;
  return src;
}

/** The framed cover a row's public tile really uses, or null when it renders
 *  its own first photo. Admin previews must ask this, not read the column. */
export function activeFramedCover(row: {
  category?: string | null;
  images?: string[] | null;
  cover_framed_url?: string | null;
  cover_framed_meta?: unknown;
}): string | null {
  if (!row.cover_framed_url || !usesFramedCover(row.category)) return null;
  return isFramedCoverStale(row.cover_framed_meta, row.images) ? null : row.cover_framed_url;
}
