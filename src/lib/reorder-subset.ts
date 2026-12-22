/**
 * Fold a reordered SUBSET back into the full list.
 *
 * Display order is stored per parent category, so dragging inside a filtered
 * view (just Benches) has to save the whole parent (all of Seating). The
 * subset's pieces trade places only among the slots they already held; every
 * piece outside the subset keeps its exact position.
 */
export function mergeSubsetOrder<T extends { id: string }>(full: T[], orderedSubset: T[]): T[] {
  const inSubset = new Set(orderedSubset.map((i) => i.id));
  const slots = full.reduce((n, i) => (inSubset.has(i.id) ? n + 1 : n), 0);
  // A subset that doesn't line up with the list would drop or duplicate pieces.
  if (slots !== orderedSubset.length || inSubset.size !== orderedSubset.length) return full;
  let next = 0;
  return full.map((i) => (inSubset.has(i.id) ? orderedSubset[next++]! : i));
}
