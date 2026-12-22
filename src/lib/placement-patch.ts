/**
 * Split "where it lives" out of an editor patch, as a complete pair.
 *
 * The editor sends only the fields that changed. Moving a piece from Bars to
 * Storage changes the category but not the collection, so half a pair arrived,
 * was skipped, and the screen still said "Saved". The other half comes from the
 * row. A pair that is still incomplete is an error, never a silent skip.
 */
export function splitPlacement(patch: Record<string, unknown>, row: Record<string, unknown>) {
  const { collection_slug, category_slug, ...rest } = patch;
  if (collection_slug === undefined && category_slug === undefined) {
    return { placement: null, rest };
  }
  const collection = collection_slug === undefined ? row.collection_slug : collection_slug;
  const category = category_slug === undefined ? row.category_slug : category_slug;
  if (typeof collection !== "string" || !collection || typeof category !== "string" || !category) {
    throw new Error("Choose both a collection and a category, then save again.");
  }
  return { placement: { collection_slug: collection, category_slug: category }, rest };
}
